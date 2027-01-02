const S = '/tmp/claude-0/s/728445215933/scratchpad', d = process.env.VERS[0] === 'o' ? 'rdold' : 'rdnew'
await import(`${S}/rdnew/scripts/lib/own-people.ts`)
const { SyncSession } = await import(`${S}/${d}/spaces/src/sync/session.ts`)
const P = Object.getPrototypeOf(SyncSession.prototype), pb = P.putBack
P.putBack = function () { const a = JSON.stringify(this.state.limbo); pb.call(this); const b = JSON.stringify(this.state.limbo); if (a !== b) console.log(`      putBack wrote into a node in limbo (its page is deleted), and sent nothing`) }
await import('./run.mjs')
