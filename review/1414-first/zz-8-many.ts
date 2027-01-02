// N copies of one file with offline edits come back within a second; frames and refusals; then idle
import * as z from './lib/zz-common.ts'
console.warn = () => {}
const N = Number(process.argv[2] ?? 12), KB = Number(process.argv[3] ?? 200)
const { doc, ann } = await z.files(), f = z.heavy(ann, KB)
const mine = Array.from({ length: N }, (_, i) => z.edited(f, z.app(i % 2, `<${i}>`)))
const t0 = JSON.stringify(z.count(doc))
const cs: any[] = []; for (const m of mine) { cs.push(new z.Client(m).join()); await z.settle(1000 / N) }
let last = ''
for (let i = 0; i < 6; i++) { await z.settle(7000); const n = JSON.stringify(z.count(doc)); const ok = cs.every((c) => mine.every((_, k) => z.read(c).includes(`<${k}>`))); console.log(`${(i + 1) * 7} s all have all: ${ok} | ${n} | refusals ${z.relayOf(doc).refusals.length} ${[...new Set(z.relayOf(doc).refusals.map((r: any) => r.code))]}`); last = n }
const D = new z.Client(ann); for (const c of cs) c.leave(); await z.settle(300); D.join(); await z.settle(2500)
console.log('next in the room lacks', mine.map((_, k) => k).filter((k) => !z.read(D).includes(`<${k}>`)).join())
process.exit()
