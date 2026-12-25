// random lives: open, close, edit offline and live, lose the line. argv: seeds, unsaved share, old share, first seed
import * as z from './lib/zz-common.ts'
const [N, UNSAVED, OLD, S0, SECS] = [Number(process.argv[2] ?? 20), Number(process.argv[3] ?? 0), Number(process.argv[4] ?? 0), Number(process.argv[5] ?? 1), Number(process.argv[6] ?? 14)]
console.warn = () => {}; console.info = () => {}
const DEL = !!process.env.DEL, UP = Number(process.env.UP ?? 0), KB = Number(process.env.KB ?? 0)
if (process.env.AUTO) z.lat.autopong = true
const old = OLD ? { Session: (await import('./zz-main/slides/src/sync/session.ts') as any).SyncSession, Transport: (await import('./zz-main/kernel/src/sync/online.ts') as any).OnlineTransport } : null
const rng = (s: number) => () => { s |= 0; s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const stats: any = { files: 0, waitFiles: 0, seenW: 0, gapW: 0, standin: 0, diverged: 0, lostLive: 0, lostRoom: 0, gapped: 0, frames: 0 }
const F = z.Client.prototype.file; (z.Client.prototype as any).file = function () { const d = F.call(this), y = d.collab?.sync; stats.files++; if (y?.wait) { stats.waitFiles++; for (const o of y.wait) { if (o.id?.startsWith('undelivered')) stats.standin++; else if (o.s <= (y.vv[o.a] ?? 0)) stats.seenW++; else stats.gapW++ } } return d }
async function life(seed: number) {
  const r = rng(seed), pick = (n: number) => Math.floor(r() * n)
  const { doc, ann } = await z.files()
  const P = Array.from({ length: 4 }, () => ({ file: KB ? z.heavy(z.copy(ann), KB) : z.copy(ann), c: null as any, old: !!old && r() < OLD }))
  let t = 0; const log: string[] = []
  const change = (who: number) => (d: any) => {
    const tok = `<${who}.${t++}>`, k = pick(DEL ? 12 : 10), els = d.slides[0].elements
    if (k >= 10) { const j = 2 + pick(Math.max(1, els.length - 2)); if (els[j]) { log.push(`${who} del ${els[j].id}`); els.splice(j, 1) } return }
    if (k < 6 || !els.length) { const e = els[pick(Math.min(els.length, 4))]; if (e) e.html += tok }
    else if (k < 8) els.push(z.textEl(`n${seed}-${t}`, tok))
    else els[pick(els.length)].x = t
    log.push(`${who}:${tok}${k < 6 ? '' : k < 8 ? 'n' : 'x'}`)
  }
  const mk = (p: any, f: any) => new z.Client(f, p.old ? old! : {} as any)
  const end = Date.now() + SECS * 1000
  while (Date.now() < end) {
    const i = pick(4), p = P[i], k = r()
    if (!p.c) {
      if (k < 0.5) { const c = mk(p, p.file); c.edit(change(i)); p.file = c.file(); log.push(`${i} off`) }
      else { p.c = mk(p, p.file).join(); if (UP && r() < 0.5) { const c = p.c, conn = c.tr.connect; c.tr.connect = function () { conn.call(this); if (this.ws) this.ws.up = UP } } log.push(`${i} open`) }
    } else if (k < 0.55) p.c.edit(change(i))
    else if (k < 0.7) { p.c.cut(); log.push(`${i} cut`) }
    else { const save = r() >= UNSAVED; if (save) p.file = p.c.file(); p.c.leave(); p.c = null; log.push(`${i} close${save ? '' : ' UNSAVED'}`) }
    await z.settle(r() < 0.5 ? pick(150) : pick(1500))
  }
  for (const p of P) if (p.c) { p.file = p.c.file(); p.c.leave() }
  await z.settle(400)
  const gone = new Set<string>(); for (const p of P) for (const id of Object.keys(p.file.collab.sync?.tombs ?? {})) gone.add(id.split(/[^\w-]/).pop()!)
  const want = new Set<string>(); for (const p of P) for (const e of p.file.slides[0].elements) if (!gone.has(e.id)) for (const m of e.html.match(/<\d+\.\d+>/g) ?? []) want.add(m)
  // everybody opens what they have, and they stay for a while
  const cs = P.map((p) => mk(p, p.file).join()); await z.settle(20000)
  const text = (c: any) => JSON.stringify(c.doc.slides)
  const same = cs.every((c) => text(c) === text(cs[0]))
  const back = [...gone].filter((id) => cs.some((c) => c.doc.slides[0].elements.some((e: any) => e.id === id))); if (back.length) console.log(`seed ${seed} BACK ${back}`)
  const lacks = [...want].filter((m) => !cs.every((c) => text(c).includes(m)))
  const gapped = cs.some((c) => c.session.gapped)
  const fr = z.relayOf(doc).frames.filter((f: any) => f.kind !== 'other').length
  await z.settle(4000); const idle = z.relayOf(doc).frames.filter((f: any) => f.kind !== 'other').length - fr
  for (const c of cs) c.leave(); await z.settle(300)
  const late = new z.Client(ann).join(); await z.settle(1500)
  const room = [...want].filter((m) => !text(late).includes(m)); const lateSame = text(late) === text(cs[0]); const lateGap = late.session.gapped
  late.leave()
  stats.frames += fr
  if (gapped) stats.gapped++
  if (!same) stats.diverged++; if (lacks.length) stats.lostLive++; if (room.length || !lateSame) stats.lostRoom++
  if (!same || lacks.length || room.length || !lateSame || idle) console.log(`seed ${seed}: ${same ? '' : 'DIVERGED '}${lacks.length ? 'live lacks ' + lacks : ''} ${room.length ? 'room lacks ' + room : ''} ${lateSame ? '' : 'late differs'} gapped=${gapped}/${lateGap} idle=${idle} old=${P.map((p) => +p.old).join('')}${process.env.V ? '\n   ' + log.join(' ') : ''}`)
}
await Promise.all(Array.from({ length: N }, (_, i) => z.settle(i * 30).then(() => life(S0 + i))))
console.log(`${N} lives, unsaved ${UNSAVED}, old ${OLD}:`, JSON.stringify(stats))
process.exit()
