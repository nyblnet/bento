#!/usr/bin/env node
// One way in for a value of a dataset: with the edit that wrote it and the type its column had then, or not at all.
//
//   node scripts/test-dash-one-value.ts
//
// docs/dash-collab.md §6.9d, dash/src/sync/value.ts. This rig reads the source, as the fault it is about is not one that a
// case finds: five places read a value each by its own rule, every one of them right on its own, and three had left a part
// behind. It fails when sync reads a value outside value.ts, writes one into the document unread, parks one without its
// record, or makes a record in a new place without saying where its note comes from. Each rule is first shown a source that
// breaks it, so that a rule which has stopped seeing anything fails too.

import { readFileSync, readdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const DIR = join(dirname(fileURLToPath(import.meta.url)), '../dash/src/sync')
let checks = 0, failures = 0
const ok = (cond: boolean, msg: string, more?: unknown): void => { checks++; if (!cond) failures++; console.log(`  ${cond ? 'ok   ' : 'FAIL '} ${msg}${cond || more === undefined ? '' : `\n        ${JSON.stringify(more)}`}`) }

/** the source without its comments, line by line (a `//` inside a string is not one: it has no blank or bracket before it here) */
const bare = (src: string): string[] => src.replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, '')).split('\n').map((l) => l.replace(/(^|[\s;{}()])\/\/ .*$/, '$1'))
/** the method or function that a line is in */
const inside = (lines: readonly string[], at: number): string => { for (let i = at; i >= 0; i--) { const m = /^(?: {2}(?:private |static |get |async )*|(?:export )?function )([\w$]+)\s*(?:<[^>]*>)?\(/.exec(lines[i]); if (m) return m[1] } return '' }
interface Hit { where: string; text: string }
const find = (src: string, re: RegExp): Hit[] => { const l = bare(src); return l.flatMap((text, i) => (re.test(text) && !/^import /.test(text) ? [{ where: inside(l, i), text: text.trim().slice(0, 160) }] : [])) }

/** reads a value by its text */
const reads = (src: string): Hit[] => find(src, /\b(?:readBack|readValue|readNumber|inferColumn|coerceCell)\s*\(/)
/** reads a record: only `readsAs`, which knows whose records were deleted */
const readsVal = (src: string): Hit[] => find(src, /\breadVal\s*\(/).filter((h) => h.where !== 'readsAs')
/** Writes values into the document that nobody has read. Each place has them from `valShown` or `readsAs`, in the call or in the lines before it. */
const writes = (src: string): Hit[] => {
  const l = bare(src)
  return l.flatMap((text, i) => {
    if (!/applyPatch\(/.test(text) || !(/op: 'setCells'/.test(text) || (/op: 'insertRows'/.test(text) && /\bvalues\b/.test(text)))) return []
    let from = i; while (from > 0 && i - from < 22 && inside(l, from - 1) === inside(l, i)) from--
    return l.slice(from, i + 1).some((x) => /\b(?:valShown|readsAs)\(/.test(x)) ? [] : [{ where: inside(l, i), text: text.trim().slice(0, 160) }]
  })
}
/** parks a value of a dataset by hand */
const parks = (src: string): Hit[] => find(src, /stash\[[^\]]*\](?: \?\?= \{\}\))?\[vKey\([^)]*\)\] (?:\?\?)?= /).filter((h) => h.where !== 'parkVal')
/** Where records are made, and where each has its note from. */
const MADE: Record<string, string> = {
  saysInto: 'the author’s own edit, as it goes out: this is where a note begins',
  inOp: 'the note that the edit has', standing: 'the note kept here, or the type of the column it stands in', theirs_: 'the same, in somebody else’s document',
  stoodThere: 'the note kept here; without one it is of the column’s type before', mine_: 'the note kept here, just written',
  readOnly_: 'the same value once more, as the type of now writes it: only to see whether it comes back from that by itself',
  applyRins: 'a blank: there is nothing to read', mergeCellReg: 'nothing is known of it but its age', asTypedNow: 'a value of a step that is undone, whose column had another type then',
}
const makes = (src: string): Hit[] => find(src, /\bvalOf\s*\(/).filter((h) => !(h.where in MADE))
/** …or takes something for a record that is none */
const casts = (src: string): Hit[] => find(src, /\bas (?:unknown as )?Val\b(?!ue)/).filter((h) => !/\b(?:e|ent|kept|x|st\[k\]|key\]|vKey\(\w+\)\]) as Val\b/.test(h.text) && !/\bas Val \| undefined/.test(h.text))

const RULES: Array<[string, (src: string) => Hit[], string]> = [
  ['a value is read by its text only in value.ts', reads, `  private applyCell(): void {\n    const v = readBack(op.v[i], col.type)\n  }`],
  ['…and a record only by `readsAs`', readsVal, `  private other(): void {\n    const v = readVal(x, col, () => false)\n  }`],
  ['what is written into the document has been read', writes, `  private applyCell(): void {\n    applyPatch(doc, { op: 'setCells', sheet: op.sh, col: op.col, rids, v: op.v })\n  }`],
  ['a value is parked only with its record', parks, `  private applyCell(): void {\n    ;(this.stash[node] ??= {})[vKey(op.col)] = { v: clone(op.v[i]), r: [op.l, op.a] }\n  }`],
  ['a record is made only where its note is known', makes, `  private other(): void {\n    const x = valOf(readCell(d, i), r, {})\n  }`],
  ['nothing is called a record that was not made one', casts, `  private other(): void {\n    this.parkVal(node, col, { v: 1, r } as unknown as Val)\n  }`],
]
const files = readdirSync(DIR).filter((f) => f.endsWith('.ts') && f !== 'value.ts').map((f) => [f, readFileSync(join(DIR, f), 'utf8')] as const)
for (const [name, rule, broken] of RULES) {
  ok(rule(broken).length === 1, `${name}: a source that breaks it is seen`, rule(broken))
  const all = files.flatMap(([f, src]) => rule(src).map((h) => ({ file: f, ...h })))
  ok(!all.length, name, all)
}
const crdt = files.find(([f]) => f === 'crdt.ts')![1]
const used = new Set(find(crdt, /\bvalOf\s*\(/).map((h) => h.where))
ok(Object.keys(MADE).every((m) => used.has(m)), 'every place that is listed here is there', Object.keys(MADE).filter((m) => !used.has(m)))
ok(/export type Val = [^\n]*unique symbol|declare const made: unique symbol/.test(readFileSync(join(DIR, 'value.ts'), 'utf8')), 'a plain object is no record: the type check says so')
console.log(`\n${failures ? `FAILED ${failures} of` : 'ALL PASS'} ${checks}`)
process.exit(failures ? 1 : 0)
