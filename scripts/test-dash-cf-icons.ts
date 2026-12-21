#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash conditional formatting, Excel parity: icon sets, top/bottom N%,
// above/below average, unique values, dates occurring, Stop If True — and the
// .xlsx round trip of all of it.
//
//   node scripts/test-dash-cf-icons.ts
//
// WHAT THIS PROVES. Every one of these rules is a THRESHOLD, and a threshold
// that is off by one rank, or measured on the wrong axis, colours a plausible
// set of cells that is not the one Excel colours. Nothing looks broken. So
// each threshold is pinned with data where the plausible wrong reading gives
// a different answer, and the wrong answer is refused by name:
//
//   1. PERCENT IS NOT PERCENTILE. On 1,2,3,4,100 a 33/67 percent split puts
//      four values under the first icon (the span is dominated by 100); the
//      percentile split puts two. Confusing the two is the classic icon bug.
//   2. TOP 10% COUNTS LIKE EXCEL: INT(count × 10%), never fewer than one —
//      15 values give ONE cell, not two (rounding) and not 1.5.
//   3. WEEKS RUN SUNDAY TO SATURDAY, and "next month" in December is January
//      of the NEXT year.
//   4. STOP IF TRUE outranks the rules before it, only where it matches.
//   5. THE XLSX ORDER FLIPS: Excel's priority 1 is dash's LAST rule.
//   6. A RANKING RULE OVER TWO COLUMNS ranks them together, so it is not
//      split into two rules that would rank each alone — it is reported.

import {
  dateOccurs, evaluateRules, iconIndexes, type IconSetRule, type Rule,
} from '../dash/src/condfmt.ts'
import { readCondFmt, readDxfs } from '../dash/src/condfmtxlsx.ts'
import { exportXlsx, importXlsx } from '../dash/src/xlsx.ts'
import { readZip, writeZip } from '../dash/src/zip.ts'
import { validateDoc } from '../dash/src/validate.ts'
import type { DashDoc, TableSheet } from '../dash/src/model.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
// key order is not meaning: a style read back from a dxf lists bold before bg
const canon = (v: unknown): unknown => Array.isArray(v) ? v.map(canon)
  : v && typeof v === 'object'
    ? Object.fromEntries(Object.keys(v).sort().map((k) => [k, canon((v as Record<string, unknown>)[k])]))
    : v
const same = (a: unknown, b: unknown): boolean => JSON.stringify(canon(a)) === JSON.stringify(canon(b))
const hits = (styles: unknown[]): number[] => styles.flatMap((s, i) => (s ? [i] : []))

console.log('1 · icon sets: Excel\'s thresholds')
{
  const arrows: IconSetRule = { kind: 'iconSet', set: '3Arrows' }
  // a 0…100 span makes percent and value the same thing: the cut-offs are 33 and 67
  const v = [0, 10, 32, 33, 34, 66, 67, 100]
  ok(same(iconIndexes(v, arrows), [0, 0, 0, 1, 1, 1, 2, 2]),
    `3 arrows on 0…100 cut at 33 and 67, each cut-off INCLUSIVE (${iconIndexes(v, arrows)})`)

  // percent vs percentile — the same rule, two axes, two different answers
  const skew = [1, 2, 3, 4, 100]
  const pct = iconIndexes(skew, arrows)
  ok(same(pct, [0, 0, 0, 0, 2]),
    `percent is of the SPAN: 1+99×33% = 33.67, so only 100 clears either cut-off (${pct})`)
  const pctile = iconIndexes(skew, {
    ...arrows, thresholds: [{ type: 'percentile', value: 33 }, { type: 'percentile', value: 67 }],
  })
  ok(same(pctile, [0, 0, 1, 2, 2]),
    `percentile is PERCENTILE.INC of the ranked values: 2.32 and 3.68 (${pctile})`)
  ok(!same(pct, pctile), '  …and the two readings are told apart, not merged')

  const num = iconIndexes([5, 10, 11, 20], {
    ...arrows, thresholds: [{ type: 'num', value: 10 }, { type: 'num', value: 20, gt: true }],
  })
  ok(same(num, [0, 1, 1, 1]),
    `a number cut-off is literal, and gte="0" makes it strictly greater — 20 stays in the middle (${num})`)

  ok(same(iconIndexes(v, { ...arrows, reverse: true }), [2, 2, 2, 1, 1, 1, 0, 0]),
    'Reverse Icon Order flips the icons, not the thresholds')
  const quarters = iconIndexes([0, 19, 20, 40, 60, 79, 80, 100], { kind: 'iconSet', set: '5Quarters' })
  ok(same(quarters, [0, 0, 1, 2, 3, 3, 4, 4]), `5 quarters cut at 20/40/60/80 (${quarters})`)
  const rating = iconIndexes([0, 25, 50, 75, 100], { kind: 'iconSet', set: '4Rating' })
  ok(same(rating, [0, 1, 2, 3, 3]), `4 ratings cut at 25/50/75 (${rating})`)

  ok(same(iconIndexes(['x', null, 5, '', 7], arrows), [null, null, 0, null, 2]),
    'a cell with no number gets no icon — not the lowest one')
  ok(same(iconIndexes([3, 3, 3], arrows), [2, 2, 2]),
    'all-equal data: every cut-off is the value itself, so every cell reaches the top icon (Excel does the same)')
  ok(iconIndexes([1, 2], { kind: 'iconSet', set: 'evil"><img' as never }).every((x) => x === null),
    'a set name that is not one of ours draws nothing')

  const st = evaluateRules([{ kind: 'iconSet', set: '3TrafficLights1', iconOnly: true }], [0, 50, 100])
  ok(same(st.map((s) => s?.icon), [
    { set: '3TrafficLights1', i: 0, only: true },
    { set: '3TrafficLights1', i: 1, only: true },
    { set: '3TrafficLights1', i: 2, only: true },
  ]), 'the style carries set, icon and Show Icon Only')
}

console.log('\n2 · top / bottom N percent')
{
  const fifteen = Array.from({ length: 15 }, (_, i) => i + 1)
  const top = (vals: unknown[], n: number, bottom = false): number[] =>
    hits(evaluateRules([{ kind: 'topPercent', n, bottom, style: { bold: true } }], vals))
  ok(same(top(fifteen, 10), [14]), `top 10% of 15 values is ONE cell: INT(1.5) (${top(fifteen, 10)})`)
  ok(same(top(Array.from({ length: 20 }, (_, i) => i), 10), [18, 19]), 'top 10% of 20 values is two')
  ok(same(top([5, 1, 9, 3, 7], 10), [2]), 'top 10% of five is never NONE — at least one, as Excel does')
  ok(same(top([5, 1, 9, 3, 7], 40, true), [1, 3]), 'bottom 40% of five is the two smallest')
  ok(same(top([9, 9, 1, 2, 3, 4, 5, 6, 7, 8], 10), [0, 1]), 'a tie at the cut is in, as for top N')
  ok(same(top(['a', 10, null, 20], 50), [3]), 'text and blanks neither count nor match')
  ok(same(top(fifteen, 0), []), 'zero percent matches nothing')
}

console.log('\n3 · above / below average, unique')
{
  const v = [10, 20, 30, 'n/a', null, 20]
  const avg = (r: Partial<Rule>): number[] =>
    hits(evaluateRules([{ kind: 'average', style: { bold: true }, ...r } as Rule], v))
  // mean of 10,20,30,20 = 20 — text and blank are not zeros
  ok(same(avg({}), [2]), `above average (mean 20 over the numbers only) is just 30 (${avg({})})`)
  ok(same(avg({ equal: true }), [1, 2, 5]), 'equal-or-above adds the two 20s')
  ok(same(avg({ below: true }), [0]), 'below is 10')
  ok(same(avg({ below: true, equal: true }), [0, 1, 5]), 'equal-or-below is 10 and both 20s')
  const u = ['A', 'b', 'a', 'c', '', null, 'C ', 'd']
  ok(same(hits(evaluateRules([{ kind: 'unique', style: { bold: true } }], u)), [1, 7]),
    'unique is exactly-once under the duplicates comparison (case, trailing space); blanks never')
}

console.log('\n4 · a date occurring')
{
  // 2026-12-23 is a Wednesday: this week is Sun 20 … Sat 26
  const day = (iso: string): number => Math.round(Date.parse(`${iso}T00:00:00Z`) / 86_400_000)
  const today = day('2026-12-23')
  const which = (p: string, dates: string[]): string[] => dates.filter((d) => dateOccurs(p, d, today))
  const span = ['2026-11-30', '2026-12-01', '2026-12-12', '2026-12-13', '2026-12-16', '2026-12-17',
    '2026-12-19', '2026-12-20', '2026-12-22', '2026-12-23', '2026-12-23 18:45', '2026-12-24',
    '2026-12-26', '2026-12-27', '2027-01-02', '2027-01-03', '2027-01-31', '2027-02-01']
  ok(same(which('today', span), ['2026-12-23', '2026-12-23 18:45']), 'today includes a datetime on that day')
  ok(same(which('yesterday', span), ['2026-12-22']), 'yesterday')
  ok(same(which('tomorrow', span), ['2026-12-24']), 'tomorrow')
  ok(same(which('last7Days', span), ['2026-12-17', '2026-12-19', '2026-12-20', '2026-12-22', '2026-12-23', '2026-12-23 18:45']),
    'last 7 days is today and the six before — the 16th is out')
  ok(same(which('thisWeek', span), ['2026-12-20', '2026-12-22', '2026-12-23', '2026-12-23 18:45', '2026-12-24', '2026-12-26']),
    'this week is Sunday 20 to Saturday 26')
  ok(same(which('lastWeek', span), ['2026-12-13', '2026-12-16', '2026-12-17', '2026-12-19']), 'last week is Sun 13 to Sat 19')
  ok(same(which('nextWeek', span), ['2026-12-27', '2027-01-02']), 'next week crosses the year')
  ok(same(which('lastMonth', span), ['2026-11-30']), 'last month is November')
  ok(same(which('nextMonth', span), ['2027-01-02', '2027-01-03', '2027-01-31']),
    'next month in December is January of the NEXT year, not of this one')
  ok(dateOccurs('lastMonth', '2026-12-31', day('2027-01-05')), 'and last month in January is December of the year before')
  ok(!dateOccurs('today', '14:00', today) && !dateOccurs('today', 46379, today) && !dateOccurs('today', 'today', today),
    'a time of day, a bare number and text are never dates')
  ok(same(hits(evaluateRules([{ kind: 'dateOccurring', period: 'today', style: { bold: true } }],
    ['2026-12-23', '2026-12-24'], undefined, { today })), [0]), 'evaluateRules takes `today` from its caller')
}

console.log('\n5 · Stop If True')
{
  const v = [10, 50, 90]
  const scale: Rule = { kind: 'colorScale', colors: ['#ff0000', '#00ff00'] }
  const hot: Rule = { kind: 'cellValue', op: '>', value: 40, style: { color: '#111111' } }
  const both = evaluateRules([scale, hot], v)
  ok(both.every((s) => s?.bg) && !!both[1]?.color, 'without the flag the rules compose (the scale keeps every background)')
  const stop = evaluateRules([scale, { ...hot, stopIfTrue: true } as Rule], v)
  ok(!!stop[0]?.bg && !stop[1]?.bg && !stop[2]?.bg && stop[1]?.color === '#111111',
    'with it, where the rule matches the earlier scale does not paint; where it does not, the scale still does')
  const later = evaluateRules([{ ...hot, stopIfTrue: true } as Rule, { kind: 'cellValue', op: '>', value: 0, style: { bold: true } }], v)
  ok(later.every((s) => s?.bold), 'it never silences a rule AFTER it — those outrank it')
}

console.log('\n6 · every new kind is a kind validate.ts knows')
{
  const sheet = {
    id: 's1', name: 'S', kind: 'table', rids: [[1, 2]], steps: [],
    columns: [{ id: 'v', name: 'V', type: 'number' }], data: { v: { enc: 'raw', v: [1, 2] } },
    condfmt: { v: [
      { kind: 'iconSet', set: '3Arrows' }, { kind: 'topPercent', n: 10, style: {} },
      { kind: 'average', style: {} }, { kind: 'unique', style: {} },
      { kind: 'dateOccurring', period: 'today', style: {} },
    ] },
  }
  const r = validateDoc({ format: 'bento/dash', version: 1, docId: 'x', title: 'T', sheets: [sheet] } as unknown as DashDoc)
  const unknown = r.findings.filter((f) => f.code === 'unknown-condfmt-rule')
  ok(unknown.length === 0, `no new kind is reported as unknown (${unknown.map((f) => f.path).join(', ')})`)
}

console.log('\n7 · xlsx: the rules go out and come home')
{
  const rules: Record<string, Rule[]> = {
    score: [
      { kind: 'colorScale', colors: ['#ff0000', '#ffff00', '#00aa00'] },
      { kind: 'iconSet', set: '3Arrows', reverse: true, iconOnly: true },
      { kind: 'topPercent', n: 20, bottom: true, style: { bg: '#fee2e2', bold: true } },
      { kind: 'average', below: true, equal: true, style: { color: '#991b1b', italic: true } },
      { kind: 'cellValue', op: 'between', value: 2, to: 4, style: { bg: '#dcfce7' }, stopIfTrue: true } as Rule,
      { kind: 'iconSet', set: '5Quarters', thresholds: [{ type: 'percentile', value: 10 }, { type: 'num', value: 3, gt: true }, { type: 'percent', value: 60 }, { type: 'percent', value: 80 }] },
    ],
    name: [
      { kind: 'duplicates', style: { bg: '#fee2e2' } },
      { kind: 'unique', style: { bg: '#dcfce7' } },
      { kind: 'cellValue', op: 'contains', value: 'a"b', style: { bold: true } },
      { kind: 'cellValue', op: 'startsWith', value: 'Ac', style: { bold: true } },
      { kind: 'cellValue', op: 'endsWith', value: 'me', style: { bold: true } },
      { kind: 'cellValue', op: 'blank', style: { bg: '#eeeeee' } },
      { kind: 'formula', expr: 'value <> ""', style: { bold: true } },
    ],
    when: [
      { kind: 'dateOccurring', period: 'nextMonth', style: { bg: '#fef9c3' } },
      { kind: 'topN', n: 2, style: { bold: true } },
      { kind: 'dataBar', color: '#3366cc' },
    ],
  }
  const sheet = {
    id: 'd', name: 'Data', kind: 'table', rids: [[1, 5]], steps: [],
    columns: [
      { id: 'name', name: 'Name', type: 'text' },
      { id: 'score', name: 'Score', type: 'number' },
      { id: 'when', name: 'When', type: 'date' },
    ],
    data: {
      name: { enc: 'raw', v: ['Acme', 'Acme', 'Beta', null, 'Gamma'] },
      score: { enc: 'raw', v: [1, 2, 3, 4, 5] },
      when: { enc: 'raw', v: ['2026-12-01', '2027-01-04', '2026-11-02', '2026-12-24', '2027-01-15'] },
    },
    condfmt: rules,
  }
  const out = await exportXlsx({ format: 'bento/dash', version: 1, docId: 'x', title: 'T', sheets: [sheet] } as unknown as DashDoc, { store: true })
  const parts = await readZip(out.bytes)
  const dec = new TextDecoder()
  const ws = dec.decode(parts.get('xl/worksheets/sheet1.xml'))
  const styles = dec.decode(parts.get('xl/styles.xml'))
  ok(/<conditionalFormatting sqref="B2:B6">/.test(ws) && /<conditionalFormatting sqref="A2:A6">/.test(ws) && /<conditionalFormatting sqref="C2:C6">/.test(ws),
    'each column\'s rules go out over its data rows (A2:A6, B2:B6, C2:C6)')
  ok(ws.indexOf('<conditionalFormatting') > ws.indexOf('</sheetData>') &&
    (ws.indexOf('<dataValidations') < 0 || ws.indexOf('<conditionalFormatting') < ws.indexOf('<dataValidations')),
    'after <sheetData> and before <dataValidations> — the CT_Worksheet order Excel enforces')
  ok(/<iconSet iconSet="3Arrows" showValue="0" reverse="1"><cfvo type="percent" val="0"\/><cfvo type="percent" val="33"\/><cfvo type="percent" val="67"\/><\/iconSet>/.test(ws),
    'an icon set is written with its set, Show Icon Only, Reverse, and Excel\'s default cut-offs spelled out')
  ok(/type="top10"[^>]*percent="1" bottom="1" rank="20"/.test(ws), 'bottom 20% is top10 percent bottom rank 20')
  ok(/type="aboveAverage"[^>]*aboveAverage="0" equalAverage="1"/.test(ws), 'below-or-equal average')
  ok(/type="timePeriod"[^>]*timePeriod="nextMonth"><formula>AND\(MONTH\(C2\)=MONTH\(EDATE\(TODAY\(\),0\+1\)\)/.test(ws),
    'a date rule carries Excel\'s own formula, relative to the range\'s top-left cell')
  ok(ws.includes('text="a&quot;b"') && ws.includes('SEARCH(&quot;a&quot;&quot;b&quot;,A2)'),
    'a contains-text operand is quoted the Excel way ("" for ") and XML-escaped')
  // priorities: last dash rule = priority 1. Column order is name, score, when.
  const pri = [...ws.matchAll(/<cfRule type="(\w+)"[^>]*?priority="(\d+)"/g)].map((m) => `${m[1]}:${m[2]}`)
  ok(pri.slice(0, 6).join(' ') === 'containsBlanks:1 endsWith:2 beginsWith:3 containsText:4 uniqueValues:5 duplicateValues:6',
    `Excel's priority 1 is dash's LAST rule (${pri.slice(0, 6).join(' ')})`)
  ok(/operator="between"[^>]*>|stopIfTrue="1" operator="between"/.test(ws) && /priority="\d+" stopIfTrue="1" operator="between"/.test(ws),
    'Stop If True goes out as stopIfTrue="1"')
  ok(out.findings.some((f) => f.code === 'conditional-format' && /: 1\./.test(f.message)),
    'the formula rule has no Excel spelling here and the export SAYS so')
  const dxfCount = Number(/<dxfs count="(\d+)">/.exec(styles)?.[1] ?? -1)
  ok(dxfCount >= 6 && /<dxf><font><b\/><\/font><fill><patternFill patternType="solid"><bgColor rgb="FFFEE2E2"\/>/.test(styles),
    `the styles go in <dxfs> (${dxfCount}), bold and fill as Excel spells a dxf`)

  const back = await importXlsx(out.bytes, { idPrefix: 'b' })
  const s = back.sheets[0] as TableSheet & { condfmt?: Record<string, Rule[]> }
  const byName = (n: string): Rule[] => s.condfmt?.[s.columns.find((c) => c.name === n)?.id ?? ''] ?? []
  ok(same(byName('Score'), rules.score), 'Score\'s six rules come home identical, in order, flags and thresholds included')
  ok(same(byName('Name'), rules.name.filter((r) => r.kind !== 'formula')),
    'Name\'s come home in order, the formula rule the only one missing')
  ok(same(byName('When'), rules.when), 'When\'s date, top-N and data-bar rules come home')
}

console.log('\n8 · xlsx: an Excel workbook\'s rules, as Excel writes them')
{
  const dxfs = readDxfs('<styleSheet><fonts count="1"><font><b/></font></fonts><dxfs count="3">' +
    '<dxf><font><color rgb="FF9C0006"/></font><fill><patternFill><bgColor rgb="FFFFC7CE"/></patternFill></fill></dxf>' +
    '<dxf><font><b val="0"/><color theme="1"/></font></dxf>' +
    '<dxf><font><i/></font></dxf></dxfs></styleSheet>')
  ok(same(dxfs, [{ color: '#9c0006', bg: '#ffc7ce' }, {}, { italic: true }]),
    'dxfs read only from <dxfs> (not <fonts>), `b val="0"` is off, and a THEME colour is dropped, not guessed')
  const xml = '<worksheet><sheetData/>' +
    // priority 2 then 1: Excel lists them in any order; priority decides
    '<conditionalFormatting sqref="B2:B11">' +
    '<cfRule type="cellIs" dxfId="0" priority="2" operator="greaterThan"><formula>100</formula></cfRule>' +
    '<cfRule type="iconSet" priority="1" stopIfTrue="1"><iconSet><cfvo type="percent" val="0"/><cfvo type="percent" val="33"/><cfvo type="percent" val="67"/></iconSet></cfRule>' +
    '</conditionalFormatting>' +
    // a per-cell rule over two columns: split
    '<conditionalFormatting sqref="B2:C11"><cfRule type="containsText" dxfId="2" priority="3" operator="containsText" text="x"><formula>NOT(ISERROR(SEARCH("x",B2)))</formula></cfRule></conditionalFormatting>' +
    // a ranking rule over two columns: refused
    '<conditionalFormatting sqref="B2:C11"><cfRule type="top10" dxfId="0" priority="4" rank="3"/></conditionalFormatting>' +
    // a ranking rule over part of a column: refused
    '<conditionalFormatting sqref="C2:C5"><cfRule type="duplicateValues" dxfId="0" priority="5"/></conditionalFormatting>' +
    // a per-cell rule over part of a column: widened
    '<conditionalFormatting sqref="C4:C5"><cfRule type="timePeriod" dxfId="0" priority="6" timePeriod="last7Days"><formula>x</formula></cfRule></conditionalFormatting>' +
    // formula rules and a stdDev band: refused
    '<conditionalFormatting sqref="B2:B11"><cfRule type="expression" dxfId="0" priority="7"><formula>$B2&gt;100</formula></cfRule>' +
    '<cfRule type="aboveAverage" dxfId="0" priority="8" stdDev="1"/>' +
    '<cfRule type="cellIs" dxfId="0" priority="9" operator="lessThan"><formula>$D$1</formula></cfRule></conditionalFormatting>' +
    '<extLst><ext><x14:conditionalFormattings><x14:conditionalFormatting><x14:cfRule type="dataBar" id="{1}"/><xm:sqref>B2:B11</xm:sqref></x14:conditionalFormatting></x14:conditionalFormattings></ext></extLst>' +
    '</worksheet>'
  const ids = ['a', 'b', 'c']
  const r = readCondFmt(xml, dxfs, (ci) => ids[ci], 1, 10)
  ok(same(r.condfmt.b, [
    { kind: 'cellValue', op: 'contains', value: 'x', style: { italic: true } },
    { kind: 'cellValue', op: '>', value: 100, style: { color: '#9c0006', bg: '#ffc7ce' } },
    { kind: 'iconSet', set: '3TrafficLights1', stopIfTrue: true },
  ]), `B: weakest first, the schema's default set (3 traffic lights) when none is named, Stop If True kept (${JSON.stringify(r.condfmt.b)})`)
  ok(same(r.condfmt.c, [
    { kind: 'dateOccurring', period: 'last7Days', style: { color: '#9c0006', bg: '#ffc7ce' } },
    { kind: 'cellValue', op: 'contains', value: 'x', style: { italic: true } },
  ]), 'C: the text rule split onto it, and the date rule widened onto it')
  ok(r.skipped === 5 && r.widened === 1,
    `five refused (two ranking, two formula, one stdDev), one widened (${r.skipped}, ${r.widened})`)
  ok(r.reasons.length === 4, `each refusal has its reason: ${r.reasons.join(' / ')}`)
  ok(!JSON.stringify(r.condfmt).includes('dataBar'), 'an x14 extension rule is not mistaken for a plain one')

  // and through importXlsx, with its findings
  const enc = new TextEncoder()
  const M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
  const zip = await writeZip([
    { name: '[Content_Types].xml', data: enc.encode('<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>') },
    { name: '_rels/.rels', data: enc.encode(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/officeDocument" Target="xl/workbook.xml"/></Relationships>`) },
    { name: 'xl/workbook.xml', data: enc.encode(`<?xml version="1.0"?><workbook xmlns="${M}" xmlns:r="${R}"><sheets><sheet name="S" sheetId="1" r:id="rId1"/></sheets></workbook>`) },
    { name: 'xl/_rels/workbook.xml.rels', data: enc.encode(`<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${R}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${R}/styles" Target="styles.xml"/></Relationships>`) },
    { name: 'xl/styles.xml', data: enc.encode(`<?xml version="1.0"?><styleSheet xmlns="${M}"><dxfs count="1"><dxf><font><b/></font></dxf></dxfs></styleSheet>`) },
    { name: 'xl/worksheets/sheet1.xml', data: enc.encode(`<?xml version="1.0"?><worksheet xmlns="${M}"><sheetData>` +
      '<row r="1"><c r="A1" t="inlineStr"><is><t>N</t></is></c></row>' +
      [2, 3, 4].map((r) => `<row r="${r}"><c r="A${r}"><v>${r * 10}</v></c></row>`).join('') +
      '</sheetData><conditionalFormatting sqref="A2:A4"><cfRule type="top10" dxfId="0" priority="1" rank="1"/></conditionalFormatting>' +
      '<conditionalFormatting sqref="A2:B4"><cfRule type="aboveAverage" dxfId="0" priority="2"/></conditionalFormatting></worksheet>') },
  ], { store: true } as never)
  const got = await importXlsx(zip, { idPrefix: 'x' })
  const sh = got.sheets[0] as TableSheet & { condfmt?: Record<string, Rule[]> }
  ok(same(sh.condfmt?.[sh.columns[0].id], [{ kind: 'topN', n: 1, style: { bold: true } }]),
    'importXlsx puts the rule on the column, styled from styles.xml\'s dxf')
  ok(got.findings.some((f) => f.code === 'conditional-format' && /: 1 \(/.test(f.message)),
    'and the import SAYS what it left behind')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
