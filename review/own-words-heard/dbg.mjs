const S = '/tmp/claude-0/s/728445215933/scratchpad', d = process.env.VERS[0] === 'o' ? 'rdold' : 'rdnew'
await import(`${S}/rdnew/scripts/lib/own-people.ts`)
const { SyncSession } = await import(`${S}/${d}/spaces/src/sync/session.ts`)
const P = Object.getPrototypeOf(SyncSession.prototype).putBack ? Object.getPrototypeOf(SyncSession.prototype) : SyncSession.prototype
const tb = (doc) => JSON.stringify(doc.pages.find((x) => x.id === 'p0')?.blocks.find((x) => x.id === 'tb')?.rows)
const pb = P.putBack, fl = P.flush
const af = P.afterRemoteChange, ar = P.applyRemote
P.afterRemoteChange = function (...x) { console.log(`      [after ${this.state.actor.slice(0, 3)} ${tb(this.store.doc)}`); const r = af.apply(this, x); console.log(`       done ${tb(this.store.doc)}]`); return r }
P.applyRemote = function (ops) { const st = this.state; if (!st.w) { st.w = 1; const ap = st.apply; st.apply = function (d, o) { const r = ap.call(this, d, o); console.log(`      [apply ${this.actor.slice(0, 3)} ${o.map((o) => `${o.op}@${o.l},${o.a.slice(0, 3)} ${o.k ?? ''}`)} -> ${tb(d)}]`); return r } } return ar.call(this, ops) }
P.putBack = function () { const a = tb(this.store.doc); pb.call(this); const b = tb(this.store.doc); console.log(`      [putBack ${this.state.actor.slice(0, 3)} ${a === b ? 'nothing' : `${a} -> ${b}`}]`) }
P.flush = function () { const x = JSON.stringify(this.store.doc) !== this.shadow, n = this.log.length; fl.call(this); if (x) console.log(`      [flush ${this.state.actor.slice(0, 3)} applying ${this.applying} ops ${this.log.slice(n).map((o) => `${o.op}@${o.l} ${o.k ?? ''}`)}]`) }
await import('./trace.mjs')
