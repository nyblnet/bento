// one unsigned `need` from a view-only copy: {vv:{}, stored: 1e300}
import * as z from './lib/zz-common.ts'
const { doc, ann, ben } = await z.files()
const A = new z.Client(z.edited(z.heavy(ann, 1000), z.app(0, ' OFFLINE'))).join(), B = new z.Client(z.heavy(ben, 1000)).join(), R = new z.Client(z.reader(ben)).join()
await z.settle(9000)
let n = z.relayOf(doc).frames.length
await z.settle(5000)
console.log('5 s idle before:', z.relayOf(doc).frames.length - n, 'frames; so far', JSON.stringify(z.count(doc)))
const before = z.count(doc)
R.session.send({ t: 'need', a: 'evil', vv: {}, stored: 1e300 })
await z.settle(300); R.leave() // and is gone
for (let i = 0; i < 4; i++) { await z.settle(10000); const c = z.count(doc); console.log(`${(i + 1) * 10} s after ONE frame: snapshots stored +${(c.snap ?? 0) - (before.snap ?? 0)} (${(c.snapKB ?? 0) - (before.snapKB ?? 0)} KB), edit frames +${(c.ops ?? 0) - (before.ops ?? 0)}, room seq ${await (z.relayOf(doc).state as any).storage.get('seq')}`) }
process.exit()
