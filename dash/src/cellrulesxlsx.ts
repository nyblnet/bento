// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The conditional formats of a spreadsheet, to and from .xlsx. Excel's rules are about ranges as dash's are here (cellrules.ts), so they go
// across as they are: none is split, widened or left out because of where it lies, which a dataset's columns make necessary
// (condfmtxlsx.ts, whose reading and writing of a single rule this uses). The order flips: Excel's strongest rule is number 1, dash's is
// the last one.
//
// WHAT HAS NO SPELLING HERE IS COUNTED AND SAID: averages with standard deviations, sets of icons that dash does not draw, colours of the
// workbook's theme, formulas that name another sheet or a function dash lacks, and the rules that only newer Excels know (`x14`).

import type { CellStyle, ColorScaleRule, Rule } from './condfmt.ts'
import { esc, hexOf, ruleXml, sqrefBox, tags, toRule, unesc } from './condfmtxlsx.ts'
import { COMPARED, boxText, formulaFits, moved, type Box, type CellRule } from './cellrules.ts'
import { colToLetters } from './a1.ts'
import { stopsIfTrue } from './condfmt.ts'
import { readTemporal } from './datetime.ts'
import { t } from './i18n.ts'
import { serialOf } from './xlrules.ts'

export interface CellRulesIn { fields: Record<string, { n: number; ref: string; rule: Rule }>; skipped: number; reasons: string[]
  /** …and those that came in without all of their look */
  partly: number; lacks: string[] }

const OPS: Record<string, string> = { greaterThan: '>', greaterThanOrEqual: '>=', lessThan: '<', lessThanOrEqual: '<=', equal: '=', notEqual: '<>', between: 'between', notBetween: 'not between' }
/** Areas in the order in which the first one has the upper left corner of all of them: where a formula is written for is read as that. */
const cornered = (l: readonly Box[]): { boxes: Box[]; corner: boolean } => { const boxes = [...l].sort((a, b) => a.top - b.top || a.left - b.left); return { boxes, corner: boxes[0].left === Math.min(...l.map((b) => b.left)) } }

/** `plain`: a formula of the file as dash spells it, or null when dash cannot work it out. */
export function readCellRules(xml: string, dxfs: readonly CellStyle[], plain: (f: string) => string | null, lost: readonly (readonly string[])[] = []): CellRulesIn {
  const found: Array<{ pri: number; ref: string; rule: Rule }> = [], reasons = new Set<string>(), lacks = new Set<string>()
  let skipped = 0, partly = 0
  const no = (why: string, n = 1): void => { skipped += n; reasons.add(why) }
  for (const cf of tags(xml, 'conditionalFormatting')) {
    const rules = [...tags(cf.body, 'cfRule')], parts = (cf.a.get('sqref') ?? '').trim().split(/\s+/).filter(Boolean), boxes = parts.map(sqrefBox)
    if (!rules.length) continue
    if (!parts.length || parts.length > 500 || boxes.some((b) => !b)) { no(t('ranges dash cannot read'), rules.length); continue }
    const order = cornered(boxes as Box[]).boxes, first = { top: order[0].top, left: Math.min(...order.map((b) => b.left)) }, ref = (boxes as Box[]).map(boxText).join(','), here = `${colToLetters(first.left)}${first.top + 1}`
    for (const r of rules) {
      const type = r.a.get('type') ?? '', fs = [...tags(r.body, 'formula')].map((f) => unesc(f.body)), di = Number(r.a.get('dxfId')), style: CellStyle = Number.isInteger(di) && dxfs[di] ? { ...dxfs[di] } : {}
      let rule: Rule | null = null
      const asFormula = (f: string | undefined): void => { const said = f === undefined ? null : plain(f); if (said !== null && formulaFits(`=${said}`)) rule = (moved({ rule: { kind: 'formula', f: `=${said}`, style }, boxes: [{ ...first, bottom: first.top, right: first.left }] } as unknown as CellRule, {}, boxes as Box[]) as { rule: Rule }).rule }
      if (type === 'expression') asFormula(fs[0])
      else {
        const got = toRule(r.a, r.body, dxfs)
        if (!('why' in got)) rule = got
        else if (type === 'cellIs' && OPS[r.a.get('operator') ?? ''] && fs[0]) asFormula(COMPARED[OPS[r.a.get('operator')!]](here, `(${fs[0]})`, `(${fs[1] ?? fs[0]})`))
        else if (['containsText', 'beginsWith', 'endsWith', 'notContainsText', 'containsErrors', 'notContainsErrors'].includes(type)) asFormula(fs[0])
        else if (type === 'colorScale') rule = scaleOf(r.body)
      }
      if (!rule) { no(type === 'expression' || type === 'cellIs' ? t('formula rules') : t('kinds dash does not have')); continue }
      const less = [...(Number.isInteger(di) && 'style' in (rule as object) ? lost[di] ?? [] : []), ...(type === 'dataBar' && (/showValue="(?:0|false)"/.test(r.body) || [...tags(r.body, 'cfvo')].some((c) => ['percent', 'percentile', 'formula'].includes(c.a.get('type') ?? ''))) ? [t('how long its bars are')] : [])]
      if (less.length) { partly++; for (const x of less) lacks.add(x) }
      const pri = Number(r.a.get('priority')), stop = ['1', 'true'].includes(r.a.get('stopIfTrue') ?? '')
      found.push({ pri: Number.isFinite(pri) ? pri : 1e9, ref, rule: stop ? { ...(rule as Rule), stopIfTrue: true } as unknown as Rule : rule })
    }
  }
  // (of a newer Excel: some only say more about a rule that is above, and name it)
  const more = [...xml.matchAll(/<x14:cfRule\b([^>]*)>/g)].filter((m) => { const id = /\bid="([^"]*)"/.exec(m[1])?.[1]; return !id || !xml.includes(`<x14:id>${id}</x14:id>`) }).length
  if (more) no(t('rules that only newer versions of Excel have'), more)
  // the strongest last
  found.sort((a, b) => b.pri - a.pri)
  if (found.length > 2000) no(t('more rules than dash keeps on a sheet'), found.length - 2000)
  return { fields: Object.fromEntries(found.slice(-2000).map((f, i) => [`cfRule:x${i + 1}`, { n: i + 1, ref: f.ref, rule: f.rule }])), skipped, reasons: [...reasons], partly, lacks: [...lacks] }
}

/** A colour scale whose stops are percentiles, as Excel's own three-coloured ones are. */
function scaleOf(body: string): ColorScaleRule | null {
  const vos = [...tags(body, 'cfvo')].map((c) => c.a), colors = [...tags(body, 'color')].map((c) => hexOf(c.a)), n = vos.length
  if ((n !== 2 && n !== 3) || colors.length !== n || colors.some((c) => !c)) return null
  const out: ColorScaleRule = { kind: 'colorScale', colors: colors as [string, string, string?] }, stops: NonNullable<ColorScaleRule['stops']> = [null, null, null]
  for (const [i, v] of vos.entries()) {
    const type = v.get('type'), x = Number(v.get('val')), at = n === 2 && i ? 2 : i
    if ((type === 'min' && at === 0) || (type === 'max' && at === 2)) continue
    if (!Number.isFinite(x)) return null
    if (type === 'num') out[(['min', 'mid', 'max'] as const)[at]] = x; else if (type === 'percent' || type === 'percentile') stops[at] = { type, value: x }; else return null
  }
  return stops.some((s) => s) ? { ...out, stops } : out
}

/** `spell`: a formula as Excel has it. */
export function writeCellRules(rules: readonly CellRule[], dxf: (s: CellStyle | undefined) => number, spell: (f: string) => string): { xml: string; count: number; skipped: number; reasons: string[] } {
  const out: string[] = [], reasons = new Set<string>()
  let count = 0, skipped = 0
  // (a formula over areas whose first one is not the corner of all is said once for each area: readers do not agree what it is written for)
  const one = [...rules].reverse().flatMap((r): CellRule[] => { if (r.boxes.length < 2) return [r]; const { boxes, corner } = cornered(r.boxes), to = (l: Box[]): CellRule => ({ ...r, boxes: l, rule: (moved(r, {}, l) as CellRule).rule }); return corner || !('f' in r.rule) ? [to(boxes)] : boxes.map((b) => to([b])) })
  for (const r of one) {
    const first = r.boxes[0], here = `${colToLetters(first.left)}${first.top + 1}`, day = (v: unknown): unknown => { const x = typeof v === 'string' ? readTemporal(v) : null; return x ? serialOf(x) : v }
    const rule: Rule = r.rule.kind === 'cellValue' && !['contains', 'startsWith', 'endsWith'].includes(r.rule.op) ? { ...r.rule, value: day(r.rule.value), to: day(r.rule.to) } : r.rule
    let xml: string | null = null
    if (rule.kind === 'formula') { if (r.rule.f && formulaFits(r.rule.f)) xml = `<cfRule type="expression" dxfId="${dxf(rule.style)}" PRI><formula>${esc(spell(r.rule.f.replace(/^=/, '')))}</formula></cfRule>` }
    else {
      xml = ruleXml(rule, here, dxf, { ci: 0, cols: [{ id: '', name: '', type: 'number' }], rows: 1, from: { r: first.top, c: first.left } })
      if (xml && rule.kind === 'colorScale' && Array.isArray(rule.stops)) {
        const vos = [...xml.matchAll(/<cfvo [^>]*\/>/g)].map((m) => m[0]), three = vos.length === 3
        rule.stops.forEach((s, at) => { const i = three ? at : at === 2 ? 1 : at === 0 ? 0 : -1; if (s && i >= 0 && Number.isFinite(s.value) && rule[(['min', 'mid', 'max'] as const)[at]] === undefined) vos[i] = `<cfvo type="${s.type === 'percentile' ? 'percentile' : 'percent'}" val="${Number(s.value)}"/>` })
        let i = 0; xml = xml.replace(/<cfvo [^>]*\/>/g, () => vos[i++])
      }
    }
    if (!xml) { skipped++; reasons.add(rule.kind === 'formula' ? t('formula rules') : t('rules with no Excel spelling')); continue }
    out.push(`<conditionalFormatting sqref="${r.boxes.map((b) => `${colToLetters(b.left)}${b.top + 1}${b.top === b.bottom && b.left === b.right ? '' : `:${colToLetters(b.right)}${b.bottom + 1}`}`).join(' ')}">${xml.replace(' PRI', ` priority="${++count}"${stopsIfTrue(rule) ? ' stopIfTrue="1"' : ''}`)}</conditionalFormatting>`)
  }
  return { xml: out.join(''), count, skipped, reasons: [...reasons] }
}
