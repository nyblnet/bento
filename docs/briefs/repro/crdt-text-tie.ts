// Repro: does a txt op seeded from a whole-value SET register get dropped on the setter?
import { SyncState } from '../../../slides/src/sync/crdt.ts'
import { baseDoc } from '../../../scripts/lib/sync-fixtures.ts'
type Doc = any
class Peer {
  doc: Doc; state: SyncState; shadow: string
  actor: string
  constructor(actor: string) { this.actor = actor; this.doc = baseDoc(); this.state = new SyncState(actor); this.state.adopt(this.doc); this.shadow = JSON.stringify(this.doc) }
  mutate(fn: (d: Doc) => void, text = true) { fn(this.doc); const ops = this.state.diff(JSON.parse(this.shadow), this.doc, { text }); this.shadow = JSON.stringify(this.doc); return ops }
  receive(ops: any[]) { this.state.apply(this.doc, ops); this.shadow = JSON.stringify(this.doc) }
  html() { return this.doc.slides[0].elements[0].html }
}
const el = (d: Doc) => d.slides[0].elements[0]
function run(aActor: string, bActor: string, label: string) {
  const A = new Peer(aActor), B = new Peer(bActor)
  // A replaces the text as a whole value (a SET of the html key: text diffing off, as the fallback path does)
  const set = A.mutate((d) => { el(d).html = 'x' }, false)
  B.receive(set)
  // B types one character with text ops on
  const typed = B.mutate((d) => { el(d).html = el(d).html + 'y' }, true)
  A.receive(typed)
  const kinds = [...new Set(set.map((o: any) => o.t ?? o.k ?? o.op ?? Object.keys(o).join('/')))]
  console.log(`${label.padEnd(34)} setter=${aActor} | A="${A.html()}" B="${B.html()}" ${A.html() === B.html() ? 'CONVERGED' : 'DIVERGED'}  (set op kinds: ${kinds}; typed ops: ${typed.length})`)
}
run('zzzzzzzz', 'aaaaaaaa', 'setter id sorts above "h…"')
run('aaaaaaaa', 'zzzzzzzz', 'setter id sorts below "h…"')
run('k3j9a8b1', 'b2c4d6e8', 'random-looking setter (k…)')
run('4f8a2c1e', 'b2c4d6e8', 'random-looking setter (4…)')
