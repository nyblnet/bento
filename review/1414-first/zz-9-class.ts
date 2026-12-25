// a class of N opens copies of one file (made while sharing, so each brings its state) within a few seconds; one edit each
import * as z from './lib/zz-common.ts'
console.warn = () => {}
const N = Number(process.argv[2] ?? 25), KB = Number(process.argv[3] ?? 30), SPREAD = Number(process.argv[4] ?? 4000), OFF = process.argv[5] !== 'live'
const { doc, ann } = await z.files(), f = z.heavy(ann, KB)
const R = z.relayOf(doc).room as any; let dropped = 0, droppedKinds: any = {}
const on = R.onMessage; R.onMessage = function (ws: any, data: any) { const m = ws.deserializeAttachment(); if (data !== 'ping' && m && Date.now() - m.windowStart <= 10000 && m.count >= 200) { dropped++; const k = /"snap":1/.test(data.slice(0, 80)) ? 'stored snapshot' : /"p":1/.test(data.slice(0, 80)) ? 'edits' : /^\{"k"/.test(data) ? 'live snapshot' : 'other'; droppedKinds[k] = (droppedKinds[k] ?? 0) + 1 } return on.call(this, ws, data) }
const mine = Array.from({ length: N }, (_, i) => OFF ? z.edited(f, z.app(i % 2, `<${i}>`)) : f)
const cs: any[] = []; for (const m of mine) { cs.push(new z.Client(m).join()); await z.settle(SPREAD / N) }
cs.forEach((c, i) => z.write(c, i % 2, `[${i}]`))
const all = (c: any) => mine.every((_, k) => (!OFF || z.read(c).includes(`<${k}>`)) && z.read(c).includes(`[${k}]`))
for (let i = 0; i < 8; i++) { await z.settle(5000); console.log(`${(i + 1) * 5} s: ${cs.filter(all).length}/${N} have everything | ${JSON.stringify(z.count(doc))} | dropped by the relay without a word: ${dropped} ${JSON.stringify(droppedKinds)}`); if (cs.every(all) && i > 2) break }
process.exit()
