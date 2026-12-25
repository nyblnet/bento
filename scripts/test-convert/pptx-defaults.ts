#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A deck written by hand exports. The schema requires only a few fields of each
// element (text: type, id, html); the app opens such a deck, and the export
// used to crash on the first field a writer missed.
//
//   node scripts/test-convert/pptx-defaults.ts
//
//   1. every element type with ONLY its required fields, through docToPptx (the
//      door of the command line and of bento.page/convert);
//   2. the same with a frame, plus EVERY optional field on its own, at the
//      smallest value the schema allows: read out of schema/slides.json, so a
//      field added there is tried here without a word;
//   3. what is filled in is what the app draws.
// Each package is wiring-checked and holds no NaN, "undefined" or "null".
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { docToPptx } from '../../convert/src/export.ts'
import { readZip } from '../../kernel/src/convert/zip.ts'
import { packageProblems, partText } from './_export-harness.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) failures++; if (!c || !m.startsWith('·')) console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`) }
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
type S = { type?: string; const?: unknown; enum?: unknown[]; minimum?: number; maximum?: number; minItems?: number; items?: S; properties?: Record<string, S>; required?: string[]; anyOf?: S[]; oneOf?: S[]; $ref?: string }
const defs = JSON.parse(fs.readFileSync(path.join(root, 'schema/slides.json'), 'utf8')).$defs as Record<string, S>

const PNG = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg=='
const KNOWN: Record<string, unknown> = { html: 'Words', src: PNG, poster: PNG, content: 'x = 1', markup: '<svg xmlns="http://www.w3.org/2000/svg"/>', view: '<svg xmlns="http://www.w3.org/2000/svg"/>', d: 'M 0 0 L 9 9', link: 's1' }
/** The smallest value a schema allows. */
function least(s: S, key = ''): unknown {
  if (key in KNOWN) return KNOWN[key]
  if (s.$ref) return s.$ref.endsWith('/element') ? least(defs.shape) : least(defs[s.$ref.split('/').pop()!], key)
  if (s.const !== undefined) return s.const
  if (s.enum) return s.enum[0]
  const alt = s.anyOf ?? s.oneOf
  if (alt) return least(alt[0], key)
  if (s.type === 'array') return Array.from({ length: Math.max(1, s.minItems ?? 0) }, () => least(s.items ?? {}, ''))
  if (s.type === 'object' || s.properties) return Object.fromEntries((s.required ?? []).map((k) => [k, least(s.properties?.[k] ?? {}, k)]))
  if (s.type === 'number') return Math.max(s.minimum ?? 1, 0)
  if (s.type === 'boolean') return true
  if (/color|fill|stroke/i.test(key)) return '#123456'
  return 'x'
}
const TYPES = Object.keys(defs).filter((k) => defs[k].properties?.type?.const === k)
const bare = (t: string) => Object.fromEntries((defs[t].required ?? []).map((k) => [k, k === 'id' ? `the-${t}` : least(defs[t].properties![k], k)]))

async function run(el: unknown): Promise<{ xml: string; bad: string }> {
  try {
    const { bytes } = await docToPptx(JSON.stringify({ format: 'bento/slides', slides: [{ id: 's1', elements: [el] }] }))
    const parts = await readZip(bytes)
    const xml = partText(parts, 'ppt/slides/slide1.xml')
    const all = [...parts.keys()].filter((n) => n.endsWith('.xml')).map((n) => partText(parts, n)).join('\n')
    const odd = /NaN|undefined|Infinity|"null"/.exec(all)
    return { xml, bad: [...packageProblems(parts), ...(odd ? [`holds ${odd[0]}: …${all.slice(Math.max(0, odd.index - 40), odd.index + 20)}…`] : [])].join('; ') }
  } catch (e) { return { xml: '', bad: `crashed: ${(e as Error).message || (e as Error).name}` } }
}

console.log('\nonly the required fields\n')
ok(TYPES.length >= 9, `the schema names ${TYPES.length} element types`)
for (const t of TYPES) { const r = await run(bare(t)); ok(!r.bad, `${t}: ${JSON.stringify(bare(t)).slice(0, 90)} ${r.bad}`) }
for (const s of ['rect', 'ellipse', 'triangle', 'arrow', 'line', 'path']) {
  const r = await run({ ...bare('shape'), shape: s, x: 10, y: 10, w: 100, h: 50 })
  ok(!r.bad && r.xml.includes('123456'), `a ${s} with a frame and a fill is drawn ${r.bad}`)
}

console.log('\nand each optional field on its own\n')
for (const t of TYPES) {
  const keys = Object.keys(defs[t].properties!).filter((k) => !(k in bare(t)))
  const bad: string[] = []
  for (const k of keys) {
    const r = await run({ ...bare(t), x: 10, y: 10, w: 100, h: 50, [k]: least(defs[t].properties![k], k) })
    if (r.bad) bad.push(`${k}: ${r.bad}`)
  }
  ok(!bad.length, `${t}: ${keys.length} fields ${bad.join(' | ')}`)
}

console.log('\nfilled in as the app draws it\n')
{
  const { xml } = await run({ id: 't', type: 'text', html: 'One<br>Two', x: 100 })
  ok(/sz="1200"/.test(xml) && /srgbClr val="1E2A3A"/.test(xml) && /anchor="t"/.test(xml) && /algn="l"/.test(xml), 'text: 16 px, the default ink, top left')
  ok(xml.includes(`cx="${1180 * 9525}"`) && xml.includes(`cy="${39 * 9525}"`), 'no size: the rest of the slide wide, two lines high')
  ok(/<a:noFill/.test(xml) && !/<a:ln\b/.test(xml), 'and no box')
  const kept = await run({ id: 't', type: 'text', html: 'x', x: 5, y: 6, w: 70, h: 80, align: 'right', valign: 'bottom', fontSize: 40, opacity: 0 })
  ok(/anchor="b"/.test(kept.xml) && /algn="r"/.test(kept.xml) && /sz="3000"/.test(kept.xml) && /a:alpha val="0"/.test(kept.xml), 'NEGATIVE: a value that is there is kept, 0 included')
}
console.log(`\n${checks} checks, ${failures} failing`)
process.exit(failures ? 1 : 0)
