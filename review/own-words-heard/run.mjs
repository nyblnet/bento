// VERS=nno [PAGES=1] node run.mjs from n [people] [mode]   n: the commit, o: its parent
const S = '/tmp/claude-0/s/728445215933/scratchpad'
const L = await import(`${S}/rdnew/scripts/lib/own-people.ts`)
const mods = {}
for (const [v, d] of [['n', 'rdnew'], ['o', 'rdold']]) mods[v] = { Store: (await import(`${S}/${d}/spaces/src/store.ts`)).Store, SyncSession: (await import(`${S}/${d}/spaces/src/sync/session.ts`)).SyncSession, memory: (await import(`${S}/${d}/kernel/src/gridwords.ts`)).memory }
Object.defineProperty(mods.o.memory, 'stood', { get: () => mods.n.memory.stood, set: (v) => { mods.n.memory.stood = v } })
const { wordsOf } = await import(`${S}/rdnew/spaces/src/lostwords.ts`)
const seen = (text) => [...new Set([...L.find(text), ...(text.match(/\d+/g) ?? []).map((n) => `⟨${n}⟩`)])]
const VERS = process.env.VERS ?? 'nnnn', C = (v) => JSON.parse(JSON.stringify(v))
const idx = { Ada: 0, Ann: 0, Bob: 1, Cem: 2, Dee: 3, Dan: 3 }
L.Person.prototype.open = function (file) {
  let v = VERS[idx[this.name]] ?? 'n'; this.opens = (this.opens ?? 0) + 1
  if (v === 'u') v = this.opens > 1 ? 'n' : 'o'; else if (v === 'd') v = this.opens % 2 ? 'o' : 'n'
  const { Store, SyncSession } = mods[v]
  this.stood = new Map(); this.me()
  this.store = new Store(C(file)); this.session = new SyncSession(this.store)
  this.session.onWordsLost = (l) => { this.told.push(...l.map((x) => ({ ...x, in: this.kept }))) }
  this.session.onLettersLost = (l) => { for (const m of l) this.told.push({ mine: seen(wordsOf(m.letters).join(' ')).filter((w) => !L.find(this.nodes().get(m.node.split('\u001f')[1]) ?? '').includes(w)).join(' ') }) }
  this.session.addTransport((_, on) => { this.send = on; return { kind: 'line', send: (f) => this.net.post(this, f), close() {} } })
}
const T = await import(`${S}/rdwork/lives.ts`)
const [from, n, people = 0, mode = 'life'] = process.argv.slice(2), F = Number(from), out = {}, kinds = {}, sum = { told: 0, idle: 0, needless: 0, back: 0, again: 0, edits: 0 }
const t0 = performance.now()
let i = F
for (; i < F + Number(n) && performance.now() - t0 < 100_000; i++) {
  if (mode === 'few') { const w = T.few(i); if (w) { out[i] = w; const k = w.replace(/".*|told.*/, (x) => x.slice(0, 4)); kinds.few = (kinds.few ?? 0) + 1 } continue }
  let r; try { r = T.life(i, Number(people) || undefined, mode === 'calm') } catch (e) { out[i] = `throws ${e}`; kinds.throws = (kinds.throws ?? 0) + 1; continue }
  for (const k in sum) sum[k] += r[k] ?? 0
  if (mode === 'calm' && r.notes) { r.wrong.push('told') }
  for (const w of r.wrong) { const k = w.replace(/:.*|⟨.*/, '').slice(0, 40); kinds[k] = (kinds[k] ?? 0) + 1 }
  if (process.env.TALE) console.log(r.story.join('\n'))
  if (process.env.PER) console.log('L', i, r.told, r.idle, r.needless, r.back, r.notes, r.story.length)
  if (r.wrong.length) { out[i] = r.wrong.join('; '); if (process.env.LOUD) out[i] += '\n   ' + r.story.join('\n   ') }
}
console.log(VERS, mode, process.env.PAGES ? 'PAGES' : '', `${i - F} lives`, JSON.stringify(sum), JSON.stringify(kinds))
if (process.env.SHOW) for (const k in out) console.log(k, out[k])
