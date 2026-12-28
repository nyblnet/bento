// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/draw on the sync engine: what a whiteboard needs from the merge.
//
//   node scripts/test-draw-sync.ts            (DRAW_SYNC_SEEDS=n for more seeds)
//
// The engine's own convergence is scripts/test-sync.ts. This rig asks the
// questions that are a DRAWING's, through the binding (draw/src/sync/,
// draw/src/docclass.ts) and the store's remote path (draw/src/store.ts):
//
//   1. FROZEN NAMES. The shape is `pages` / `shapes` / `text`, with the
//      kernel's per-key maps and draw's class map. Every relay frame and every
//      saved sync state is minted under them; a change forks a drawing from
//      its own copies. Golden rows.
//   2. CONVERGENCE. N replicas make random concurrent edits (move, recolour,
//      typing in the SAME label, add and delete items, connect edges to shapes
//      another replica deletes, waypoints, z-order, pages added, deleted and
//      renamed) and receive each other's changes in random orders, some twice.
//      They end with identical drawings that parse with no repair, and every
//      edge end glued to a deleted shape draws at its own free point. Seeded,
//      fixed seeds.
//   3. WHAT A WHITEBOARD PROMISES, row by row: a move and a recolour of one box
//      both land; two people typing in one label both keep their words; a
//      connector to a shape somebody deletes falls back to its free point; two
//      replicas emptied at once heal to ONE first page.
//   4. THE REMOTE PATH IN THE STORE. Somebody else's change never becomes an
//      undo step here, is never announced as 'doc', and names exactly what
//      moved; a commit after it records only this person's change; undo
//      reverts only the fields it left, and never brings back what somebody
//      else deleted; a gesture running when a change lands keeps its own
//      edits and loses none of theirs; a page deleted underneath moves the
//      reader to its neighbour; deleted items leave the selection.
//   5. THE SESSION. Two real sessions over a real BroadcastChannel (two tabs of
//      one file): a change crosses, raises 'remote', and enters no undo stack.
//   6. THE COPIES SHARING HANDS OUT, and the strict decoding of presence.
//   7. THE LABEL EDITOR'S MERGE (draw/src/textmerge.ts). A label typed into
//      while somebody else types into it keeps both people's words, and what
//      it sends merges with theirs through the engine. Also in 4: a remote
//      change to an item ends the joining of nudges on it, so undo never takes
//      a colleague's change back with them.
//   8. YOUR OWN OTHER TAB (draw/src/tabs.ts). A peer is this same browser when
//      its actor id is in this browser's own list (localStorage), which a peer
//      elsewhere cannot write; the list is read strictly and kept bounded.

const listeners: Record<string, Array<() => void>> = {}
;(globalThis as unknown as { window: unknown }).window = {
  setTimeout: (fn: () => void, ms: number) => setTimeout(fn, ms),
  clearTimeout: (h: number) => clearTimeout(h),
  setInterval: (fn: () => void, ms: number) => setInterval(fn, ms),
  clearInterval: (h: number) => clearInterval(h),
  addEventListener: (ev: string, fn: () => void) => { (listeners[ev] ??= []).push(fn) },
}

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const { DRAW_SHAPE, SyncState, elKey } = await import('../draw/src/sync/crdt.ts')
const { SyncSession, drawHost, carriesMedia } = await import('../draw/src/sync/session.ts')
const { DRAW_FIELDS, DOC_MAPS } = await import('../draw/src/docclass.ts')
const { Store, mergeOrder } = await import('../draw/src/store.ts')
const M = await import('../draw/src/model.ts')
const { routeEdge } = await import('../draw/src/router.ts')
const { rebaseText } = await import('../draw/src/textmerge.ts')
type DrawDoc = import('../draw/src/model.ts').DrawDoc
type Item = import('../draw/src/model.ts').Item
type Shape = import('../draw/src/model.ts').Shape
type Edge = import('../draw/src/model.ts').Edge
type Page = import('../draw/src/model.ts').Page
type Op = import('../draw/src/sync/crdt.ts').Op
type Engine = InstanceType<typeof SyncState>
type AStore = InstanceType<typeof Store>

let failures = 0, checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`)
}
const H = (s: string): void => console.log(`\n=== ${s} ===`)
const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T
const J = (v: unknown): string => JSON.stringify(v)
/** the drawing as a peer sees it: the save stamp and this copy's capability aside */
/** The order keys were first set in is not part of a drawing: two replicas
 *  that received the same edits in different orders may list an item's keys
 *  differently, and that is not a divergence. Everything else is compared. */
function sortKeys(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sortKeys)
  if (!v || typeof v !== 'object') return v
  return Object.fromEntries(Object.keys(v).sort().map((k) => [k, sortKeys((v as Record<string, unknown>)[k])]))
}
const view = (d: DrawDoc): string => { const c = clone(d) as Record<string, unknown>; delete c.modified; delete c.collab; return J(sortKeys(c)) }

// ───────────────────────────────────────────────────────────── a seeded PRNG

function prng(seed: number): () => number {
  let s = seed >>> 0
  return () => {
    s = (s + 0x6d2b79f5) >>> 0
    let t = s
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// ─────────────────────────────────────────────────────────────── replicas

const rect = (id: string, x: number, y: number, over: Record<string, unknown> = {}): Shape => ({ id, kind: 'rect', x, y, w: 100, h: 60, ...over })

function seedDoc(): DrawDoc {
  return {
    format: M.FORMAT, version: M.VERSION, docId: 'doc-sync', title: 'Shared', router: M.NEW_ROUTER,
    pages: [
      { id: M.FIRST_PAGE, name: 'Page 1', shapes: [
        rect('s0', 0, 0, { text: 'label' }), rect('s1', 200, 0), rect('s2', 400, 0, { fill: '#ffeeaa' }),
        { id: 'e0', kind: 'edge', from: { el: 's0', x: 100, y: 30 }, to: { el: 's1', x: 200, y: 30 } } as Edge,
      ] },
      { id: 'p-2', name: 'Page 2', shapes: [rect('t0', 0, 0, { text: 'two' })] },
    ],
  }
}

interface Replica { name: string; doc: DrawDoc; eng: Engine; shadow: string }

function replicas(n: number, seed = seedDoc()): Replica[] {
  return Array.from({ length: n }, (_, i) => {
    const doc = clone(seed)
    const eng = new SyncState(`r${i}`)
    eng.adopt(doc as never)
    return { name: `r${i}`, doc, eng, shadow: J(doc) }
  })
}

/** a local change, as the session does it: diff against the shadow, send */
function local(r: Replica, fn: (d: DrawDoc) => void): Op[] {
  fn(r.doc)
  const ops = r.eng.diff(JSON.parse(r.shadow), r.doc as never, { text: true, places: true })
  r.shadow = J(r.doc)
  return ops
}

/** somebody else's ops arrive: apply, then heal exactly as the session does
 *  (the host's heal, minted as an ordinary local op) */
function receive(r: Replica, ops: Op[]): Op[] {
  r.eng.apply(r.doc as never, clone(ops))
  r.shadow = J(r.doc)
  const st = { doc: r.doc } as unknown as AStore
  const healed = drawHost(st).heal()
  return healed ? local(r, () => {}) : []
}

// ───────────────────────────────────────────────────────────── 1. frozen

H('1. the frozen names')
{
  ok(DRAW_SHAPE.parents === 'pages', 'parents are `pages`')
  ok(DRAW_SHAPE.children === 'shapes', 'children are `shapes` (every item, connectors included)')
  ok(DRAW_SHAPE.text === 'text', 'merged text is `text`')
  // (integration) draw-comments' `comments` merges per comment id, so two
  // people commenting at once both land (docs/DECISIONS.md, integration entry)
  ok(J([...DRAW_SHAPE.maps].sort()) === J(['assets', 'blobs', 'comments']), `per-key maps are the kernel's two and comments (got ${J([...DRAW_SHAPE.maps])})`)
  ok(J([...DOC_MAPS]) === J(['comments']), 'draw adds exactly one per-key map of its own: comments')
  ok(DRAW_SHAPE.syncHistory.size === 0, 'no history key syncs')
  ok(DRAW_SHAPE.classes === DRAW_FIELDS, 'the class map is bound: doc keys sync by allowlist')
  const content = Object.entries(DRAW_FIELDS).filter(([, c]) => c === 'content').map(([k]) => k).sort()
  ok(J(content) === J(['assets', 'blobs', 'comments', 'created', 'format', 'library', 'modified', 'pages', 'router', 'title', 'version']), `content keys (got ${J(content)})`)
  ok(DRAW_FIELDS.docId === 'identity' && DRAW_FIELDS.collab === 'capability' && DRAW_FIELDS.readonly === 'mode' && DRAW_FIELDS.template === 'mode', 'identity, capability and modes are classed as such')
  for (const k of ['docId', 'collab', 'readonly', 'template', 'format', 'version', 'modified', 'pages']) ok(DRAW_SHAPE.skipDoc.has(k), `"${k}" never syncs as a doc value`)
  // the wire: one golden op for each kind of edit, by its frozen keys
  const [a] = replicas(1)
  const mv = local(a, (d) => { (d.pages[0].shapes[1] as Shape).x = 210 })
  const at = (o: Op): unknown => (o as { el?: string }).el
  ok(mv.length === 1 && mv[0].op === 'set' && at(mv[0]) === elKey('p-1', 's1') && (mv[0] as { k?: string }).k === 'x',
    `a move is ONE set of \`x\` on node p-1␟s1 (got ${J(mv.map((o) => [o.op, at(o), (o as { k?: string }).k]))})`)
  const end = local(a, (d) => { (d.pages[0].shapes[3] as Edge).to = { el: 's2', x: 400, y: 30 } })
  ok(end.length === 1 && (end[0] as { k?: string }).k === 'to' && J((end[0] as { v?: unknown }).v) === J({ el: 's2', x: 400, y: 30 }),
    'a connector end is ONE whole-value register')
  const txt = local(a, (d) => { d.pages[0].shapes[0].text = 'label!' })
  ok(txt.length === 1 && txt[0].op === 'txt', `a label edit is a text op (got ${txt.map((o) => o.op)})`)
  const ttl = local(a, (d) => { d.title = 'Renamed' })
  ok(ttl.length === 1 && ttl[0].op === 'set' && (ttl[0] as { k?: string }).k === 'title', 'the title is a doc register')
  const none = local(a, (d) => { d.docId = 'other'; d.readonly = true; (d as Record<string, unknown>).newerKey = 1 })
  ok(none.length === 0, 'identity, mode and a key this build does not know are never sent')
}

// ────────────────────────────────────────── 3. what a whiteboard promises

/** deliver every op to every other replica, in a fixed order */
function exchange(rs: Replica[], out: Map<Replica, Op[]>): void {
  let more = true
  while (more) {
    more = false
    for (const [from, ops] of [...out]) {
      out.delete(from)
      for (const r of rs) {
        if (r === from || !ops.length) continue
        const healed = receive(r, ops)
        if (healed.length) { out.set(r, [...(out.get(r) ?? []), ...healed]); more = true }
      }
    }
    if (out.size) more = true
  }
}

const shapeIn = (d: DrawDoc, pid: string, id: string): Item | undefined => d.pages.find((p) => p.id === pid)?.shapes.find((s) => s.id === id)
const near = (): Shape[] => []
const routed = (d: DrawDoc, page: Page, e: Edge) => routeEdge(e, (id) => M.shapeOf(page, id), d.router, near)

H('3. a move and a recolour of one box both land')
{
  const [a, b] = replicas(2)
  const oa = local(a, (d) => M.moveItems(d.pages[0], new Set(['s1']), 30, 40))
  const ob = local(b, (d) => { (d.pages[0].shapes[1] as Shape).fill = '#ff0000' })
  exchange([a, b], new Map([[a, oa], [b, ob]]))
  const s = shapeIn(a.doc, 'p-1', 's1') as Shape
  ok(s.x === 230 && s.y === 40 && s.fill === '#ff0000', `both edits landed (x ${s.x}, y ${s.y}, fill ${s.fill})`)
  ok(view(a.doc) === view(b.doc), 'and the two replicas are identical')
}

H('3. two people typing in one label keep both')
{
  const [a, b] = replicas(2)
  const oa = local(a, (d) => { d.pages[0].shapes[0].text = 'Hello label' })
  const ob = local(b, (d) => { d.pages[0].shapes[0].text = 'label world' })
  exchange([a, b], new Map([[a, oa], [b, ob]]))
  const t = shapeIn(a.doc, 'p-1', 's0')!.text ?? ''
  ok(t.includes('Hello ') && t.includes(' world') && t.includes('label'), `both people's words are there (got "${t}")`)
  ok(view(a.doc) === view(b.doc), 'and the two replicas are identical')
  // markup typed into a label is characters on both sides
  const oc = local(a, (d) => { d.pages[0].shapes[0].text = '<b>x</b> & <img src=x onerror=alert(1)>' })
  exchange([a, b], new Map([[a, oc]]))
  ok(shapeIn(b.doc, 'p-1', 's0')!.text === '<b>x</b> & <img src=x onerror=alert(1)>', 'text that looks like markup arrives as the same characters')
}

H('3. a connector to a shape somebody deletes falls back to its free point')
{
  const [a, b] = replicas(2)
  // b deletes s2 while a connects a new edge to it
  const oa = local(a, (d) => { d.pages[0].shapes.push({ id: 'e9', kind: 'edge', from: { el: 's1', x: 300, y: 30 }, to: { el: 's2', x: 400, y: 30 } } as Edge) })
  const ob = local(b, (d) => M.removeItems(d.pages[0], new Set(['s2'])))
  exchange([a, b], new Map([[a, oa], [b, ob]]))
  ok(view(a.doc) === view(b.doc), 'the replicas are identical')
  const page = a.doc.pages[0]
  const e9 = page.shapes.find((s) => s.id === 'e9') as Edge | undefined
  ok(!!e9 && !M.shapeOf(page, 's2'), 'the connector stays and the shape stays deleted')
  if (e9) {
    const r = routed(a.doc, page, e9)
    ok(Math.abs(r.b.x - 400) < 1e-6 && Math.abs(r.b.y - 30) < 1e-6, `its dangling end draws at the free point it kept (got ${r.b.x},${r.b.y})`)
    const rb = routed(b.doc, b.doc.pages[0], b.doc.pages[0].shapes.find((s) => s.id === 'e9') as Edge)
    ok(J(r) === J(rb), 'and draws the same line on both replicas')
  }
  const re = M.parseDoc(J(a.doc))
  ok(re.ok && re.repaired.length === 0, 'the merged drawing opens with no repair')
}

H('3. a page deleted while somebody draws on it')
{
  const [a, b] = replicas(2)
  const oa = local(a, (d) => { M.removePage(d, 'p-2') })
  const ob = local(b, (d) => { d.pages[1].shapes.push(rect('late', 50, 50, { text: 'drawn late' })) })
  exchange([a, b], new Map([[a, oa], [b, ob]]))
  ok(view(a.doc) === view(b.doc), `the replicas are identical (${a.doc.pages.map((p) => p.id)} / ${b.doc.pages.map((p) => p.id)})`)
}

H('3. two replicas emptied at once heal to ONE first page')
{
  const [a, b] = replicas(2)
  const oa = local(a, (d) => { d.pages = d.pages.filter((p) => p.id !== 'p-2') })
  const ob = local(b, (d) => { d.pages = d.pages.filter((p) => p.id !== M.FIRST_PAGE) })
  exchange([a, b], new Map([[a, oa], [b, ob]]))
  ok(a.doc.pages.length === 1 && b.doc.pages.length === 1, `each has one page (${a.doc.pages.length}, ${b.doc.pages.length})`)
  ok(a.doc.pages[0]?.id === M.FIRST_PAGE && b.doc.pages[0]?.id === M.FIRST_PAGE, `and it is ${M.FIRST_PAGE} on both, not one per healer`)
  ok(view(a.doc) === view(b.doc), 'the replicas are identical')
  const st = { doc: a.doc } as unknown as AStore
  ok(drawHost(st).heal() === false, 'a drawing with a page is not repaired again')
}

// ───────────────────────────────────────────────────────── 2. convergence

function randomEdit(r: Replica, rnd: () => number, tag: () => string): Op[] {
  const pick = <T>(xs: readonly T[]): T | undefined => (xs.length ? xs[Math.floor(rnd() * xs.length)] : undefined)
  return local(r, (d) => {
    const page = pick(d.pages)!
    const shapes = page.shapes.filter(M.isShape)
    const edges = page.shapes.filter(M.isEdge)
    const s = pick(shapes)
    const roll = rnd()
    if (roll < 0.14 && s) M.moveItems(page, new Set([s.id]), Math.round(rnd() * 80 - 40), Math.round(rnd() * 80 - 40))
    else if (roll < 0.24 && s) s.fill = pick(['#ff0000', '#00aa00', '#0000ff', '#ffeeaa'])
    else if (roll < 0.38) {
      // type into the SAME label as everybody else, most of the time, and
      // otherwise into any item: a first label, on a shape that had none
      const t = (rnd() < 0.6 ? page.shapes.find((x) => x.id === 's0') : undefined) ?? pick(page.shapes)
      if (t) {
        const cur = t.text ?? ''
        const at = Math.floor(rnd() * (cur.length + 1))
        t.text = rnd() < 0.7 ? cur.slice(0, at) + pick(['a', 'b', 'é', '字', '<', '&', ' '])! + cur.slice(at) : cur.slice(0, at) + cur.slice(at + 1 + Math.floor(rnd() * 3))
        if (!t.text) delete t.text
      }
    } else if (roll < 0.48) page.shapes.push(rect(tag(), Math.round(rnd() * 600), Math.round(rnd() * 400), rnd() < 0.5 ? { text: 'n' } : {}))
    else if (roll < 0.56 && page.shapes.length) {
      const victim = pick(page.shapes)!
      M.removeItems(page, new Set([victim.id]))
    } else if (roll < 0.66 && shapes.length) {
      const a = pick(shapes)!, b = pick(shapes)!
      page.shapes.push({ id: tag(), kind: 'edge', from: { el: a.id, x: a.x, y: a.y }, to: { el: b.id, x: b.x, y: b.y } } as Edge)
    } else if (roll < 0.72 && edges.length) {
      const e = pick(edges)!
      const to = pick(shapes)
      e.to = to ? { el: to.id, x: to.x + to.w, y: to.y } : { x: Math.round(rnd() * 500), y: Math.round(rnd() * 500) }
    } else if (roll < 0.76 && edges.length) pick(edges)!.pts = [Math.round(rnd() * 300), Math.round(rnd() * 300)]
    else if (roll < 0.83 && page.shapes.length) M.restack(page, new Set([pick(page.shapes)!.id]), rnd() < 0.5 ? 'front' : 'back')
    else if (roll < 0.87) d.pages.push({ id: tag(), name: 'P', shapes: [] })
    else if (roll < 0.91) M.removePage(d, page.id)
    else if (roll < 0.95) page.name = pick(['Alpha', 'Beta', 'Gamma'])!
    else if (roll < 0.98 && s) { s.w = 40 + Math.round(rnd() * 200); s.h = 30 + Math.round(rnd() * 100) }
    else d.title = pick(['T1', 'T2', 'T3'])!
  })
}

function runSeed(seed: number, n: number, rounds: number): { same: boolean; detail: string; rs: Replica[] } {
  const rnd = prng(seed)
  const rs = replicas(n)
  let k = 0
  const tag = (): string => `x${seed}-${k++}`
  /** per receiver: batches not yet delivered */
  const inbox = new Map<Replica, Op[][]>(rs.map((r) => [r, []]))
  const send = (from: Replica, ops: Op[]): void => { if (ops.length) for (const r of rs) if (r !== from) inbox.get(r)!.push(ops) }
  const deliverSome = (r: Replica, all: boolean): void => {
    const box = inbox.get(r)!
    while (box.length && (all || rnd() < 0.6)) {
      // any batch, not the oldest: delivery order is random
      const i = Math.floor(rnd() * box.length)
      const [ops] = box.splice(i, 1)
      send(r, receive(r, ops))
      // the network may hand the same batch over twice
      if (rnd() < 0.1) send(r, receive(r, ops))
    }
  }
  for (let round = 0; round < rounds; round++) {
    for (const r of rs) {
      const edits = 1 + Math.floor(rnd() * 3)
      for (let i = 0; i < edits; i++) send(r, randomEdit(r, rnd, tag))
    }
    for (const r of rs) if (rnd() < 0.5) deliverSome(r, false)
  }
  for (let pass = 0; pass < 6; pass++) for (const r of rs) deliverSome(r, true)
  const views = rs.map((r) => view(r.doc))
  const same = views.every((v) => v === views[0])
  let detail = ''
  if (!same) {
    const i = views.findIndex((v) => v !== views[0])
    let at = 0
    while (at < views[0].length && views[0][at] === views[i][at]) at++
    detail = `r0 vs r${i} differ at ${at}: …${views[0].slice(Math.max(0, at - 60), at + 60)}… vs …${views[i].slice(Math.max(0, at - 60), at + 60)}…`
  }
  return { same, detail, rs }
}

H('2. random concurrent edits in random delivery orders converge')
{
  const SEEDS = Number(process.env.DRAW_SYNC_SEEDS ?? 40)
  let converged = 0, edgesChecked = 0, dangling = 0, repaired = 0, emptyText = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    const { same, detail, rs } = runSeed(seed * 7919, 2 + (seed % 3), 14)
    if (!same) { ok(false, `seed ${seed} converges: ${detail}`); continue }
    converged++
    const d = rs[0].doc
    const re = M.parseDoc(J(d))
    if (!re.ok || re.repaired.length) repaired++
    for (const page of d.pages) {
      const ids = page.shapes.map((s) => s.id)
      if (new Set(ids).size !== ids.length) repaired++
      for (const it of page.shapes) {
        if (it.text === '') emptyText++
        if (!M.isEdge(it)) continue
        edgesChecked++
        const r = routed(d, page, it)
        for (const [end, pt] of [[it.from, r.a], [it.to, r.b]] as const) {
          if (!end.el || M.shapeOf(page, end.el)) continue
          dangling++
          if (Math.abs(pt.x - (end.x ?? 0)) > 1e-6 || Math.abs(pt.y - (end.y ?? 0)) > 1e-6) repaired++
        }
      }
    }
  }
  ok(converged === SEEDS, `${converged}/${SEEDS} seeds converge to identical drawings (2 to 4 replicas, 14 rounds each)`)
  ok(repaired === 0, 'every converged drawing opens with no repair, ids unique per page, dangling ends at their free point')
  ok(edgesChecked > 50 && dangling > 0, `the runs did reach connectors, and ends whose shape was deleted (${edgesChecked} edges, ${dangling} dangling ends)`)
  ok(emptyText === 0, `no item is left holding an empty label (${emptyText})`)
}

// ───────────────────────────────────────────────── 4. the store's remote path

/** a store on the seed drawing, with what it announces */
function store(seed = seedDoc()): { s: AStore; events: string[] } {
  const s = new Store(clone(seed))
  const events: string[] = []
  for (const ev of ['doc', 'view', 'remote', 'dirty']) s.on(ev, () => events.push(ev))
  return { s, events }
}
/** somebody else's change, the way the session lands it: mark, write, settle, raise */
function remote(s: AStore, fn: (d: DrawDoc) => void): boolean {
  const mark = s.markRemote()
  fn(s.doc)
  const sel = s.settleRemote(mark)
  s.setDirty(true)
  s.emit('remote')
  return sel
}
const itemAt = (s: AStore, id: string): Shape => s.page.shapes.find((x) => x.id === id) as Shape

H('4. a remote change is not an undo step, and is not "doc"')
{
  const { s, events } = store()
  remote(s, (d) => { (d.pages[0].shapes[1] as Shape).x = 999; (d.pages[0].shapes[2] as Shape).fill = '#000000' })
  ok(s.undoDepth === 0 && !s.canUndo, 'nothing to undo')
  ok(!events.includes('doc') && events.includes('remote'), `raises 'remote', never 'doc' (got ${events})`)
  ok(J([...s.lastChange.ids].sort()) === J(['s1', 's2']) && !s.lastChange.full && !s.lastChange.order, `lastChange names exactly s1 and s2 (got ${J([...s.lastChange.ids])})`)
  ok(J([...(s.lastChange.keys?.get('s1') ?? [])]) === J(['x']), 'and the keys it changed on each')
  ok(s.dirty, 'the drawing is unsaved here')
  // the next local change records only itself
  const changed = s.change(() => { itemAt(s, 's0').y = 5 })
  ok(changed && s.undoDepth === 1, 'a local change after it is one step')
  ok(J([...s.lastChange.ids]) === J(['s0']), `and names only what this person changed (got ${J([...s.lastChange.ids])})`)
  s.undo()
  ok(itemAt(s, 's0').y === 0 && itemAt(s, 's1').x === 999 && itemAt(s, 's2').fill === '#000000', 'undo takes back only that: the colleague\'s move and colour stay')
  ok(!s.canUndo, 'and there is nothing more to undo')
}

H('4. undo reverts only the fields the step left')
{
  const { s } = store()
  s.change(() => { M.moveItems(s.page, new Set(['s1']), 50, 0) })
  remote(s, (d) => { (d.pages[0].shapes[1] as Shape).fill = '#ff0000' })
  s.undo()
  ok(itemAt(s, 's1').x === 200 && itemAt(s, 's1').fill === '#ff0000', `my move is undone, their colour stays (x ${itemAt(s, 's1').x}, fill ${itemAt(s, 's1').fill})`)
  s.redo()
  ok(itemAt(s, 's1').x === 250 && itemAt(s, 's1').fill === '#ff0000', 'redo moves it again, colour still theirs')
  // a field both changed: the later writer (them) keeps it through my undo
  s.change(() => { itemAt(s, 's2').fill = '#00ff00' })
  remote(s, (d) => { (d.pages[0].shapes[2] as Shape).fill = '#123456' })
  s.undo()
  ok(itemAt(s, 's2').fill === '#123456', 'undo does not overwrite a field somebody else changed since')
}

H('4. undo never brings back what somebody else deleted')
{
  const { s } = store()
  s.change(() => { itemAt(s, 's2').text = 'mine' })
  remote(s, (d) => { M.removeItems(d.pages[0], new Set(['s2'])) })
  ok(!M.itemOf(s.page, 's2'), 'deleted by the colleague')
  s.undo()
  ok(!M.itemOf(s.page, 's2'), 'undoing my label edit does not resurrect it')
  // but undoing MY delete does bring mine back, among their additions
  const { s: t } = store()
  t.change(() => { M.removeItems(t.page, new Set(['s1'])) })
  remote(t, (d) => { d.pages[0].shapes.push(rect('theirs', 9, 9)) })
  t.undo()
  ok(!!M.itemOf(t.page, 's1') && !!M.itemOf(t.page, 'theirs'), 'undoing my delete restores mine and keeps theirs')
  const ord = t.page.shapes.map((x) => x.id)
  ok(ord.indexOf('s1') < ord.indexOf('s2') && ord[ord.length - 1] === 'theirs', `in my order, theirs where it was (${ord})`)
  t.redo()
  ok(!M.itemOf(t.page, 's1') && !!M.itemOf(t.page, 'theirs'), 'redo deletes mine again and only mine')
}

H('4. a gesture running when a change lands')
{
  // a drag edits the model in place and commits on release (canvas.ts)
  const { s } = store()
  itemAt(s, 's1').x = 260 // the drag, mid-way
  remote(s, (d) => { (d.pages[0].shapes[1] as Shape).fill = '#ff0000'; (d.pages[0].shapes[0] as Shape).y = 77 })
  ok(itemAt(s, 's1').x === 260, 'the drag keeps its place')
  s.change(() => {}) // release
  ok(s.undoDepth === 1 && J([...s.lastChange.ids]) === J(['s1']), `the release records the drag alone (got ${J([...s.lastChange.ids])})`)
  s.undo()
  ok(itemAt(s, 's1').x === 200 && itemAt(s, 's1').fill === '#ff0000' && itemAt(s, 's0').y === 77, 'and undo puts back the drag only')
  // a shape added in place by a gesture and not yet committed stays this person's
  const { s: g } = store()
  g.page.shapes.push(rect('placing', 1, 1))
  remote(g, (d) => { d.pages[0].shapes.push(rect('arrived', 2, 2)) })
  g.change(() => {})
  g.undo()
  ok(!M.itemOf(g.page, 'placing') && !!M.itemOf(g.page, 'arrived'), 'an uncommitted add is mine; what arrived meanwhile is theirs')
  // and one removed in place
  const { s: h } = store()
  h.page.shapes = h.page.shapes.filter((x) => x.id !== 's0')
  remote(h, (d) => { (d.pages[0].shapes[0] as Shape).fill = '#00ff00' })
  h.change(() => {})
  ok(h.undoDepth === 1, 'an uncommitted delete is recorded on release')
  h.undo()
  ok(!!M.itemOf(h.page, 's0') && h.page.shapes[0].id === 's0', 'and undone back to its place')
}

H('4. the page and the selection follow the drawing')
{
  const { s, events } = store()
  s.openPage('p-2')
  s.select(['t0'])
  events.length = 0
  const sel = remote(s, (d) => { d.pages = d.pages.filter((p) => p.id !== 'p-2') })
  ok(s.pageId === M.FIRST_PAGE, `the reader moves to the page now in its place (got ${s.pageId})`)
  ok(sel && s.selection.size === 0, 'with nothing selected')
  ok(events.includes('view') && s.lastChange.full, "'view' is raised and the canvas starts again")
  const { s: t, events: te } = store()
  t.select(['s1', 's2'])
  te.length = 0
  const changed = remote(t, (d) => { M.removeItems(d.pages[0], new Set(['s2'])) })
  ok(changed && J([...t.selection]) === J(['s1']), 'items deleted underneath leave the selection; the rest stay')
  ok(te.includes('view'), "and 'view' says so (it ends a text edit on what is gone)")
  const { s: u, events: ue } = store()
  ue.length = 0
  remote(u, (d) => { d.pages.push({ id: 'p-3', name: 'Theirs', shapes: [] }); d.title = 'Retitled' })
  ok(u.pageId === M.FIRST_PAGE && !!u.lastChange.pages && !u.lastChange.full, 'a page added elsewhere changes the page list, not the canvas')
  // undo of a page rename after a colleague added a page keeps their page
  u.changeDoc(() => { u.doc.pages[0].name = 'Mine' })
  remote(u, (d) => { d.pages.push({ id: 'p-4', name: 'Theirs too', shapes: [rect('q', 0, 0)] }) })
  u.undo()
  ok(u.doc.pages[0].name === 'Page 1' && J(u.doc.pages.map((p) => p.id)) === J(['p-1', 'p-2', 'p-3', 'p-4']), `undoing my rename keeps their pages (${u.doc.pages.map((p) => p.id)})`)
  ok(u.doc.title === 'Retitled', 'and their title')
  u.redo()
  ok(u.doc.pages[0].name === 'Mine' && u.doc.pages.length === 4, 'redo renames again')
  // a locked live reader receives
  const ro = new Store({ ...seedDoc(), readonly: true })
  remote(ro, (d) => { (d.pages[0].shapes[0] as Shape).x = 5 })
  ok(ro.readOnly && itemAt(ro, 's0').x === 5 && J([...ro.lastChange.ids]) === J(['s0']), 'a locked copy receives a remote change')
}

H('4. a remote change ends the joining of nudges')
{
  // forty arrow presses are one step; a colleague's recolour landing between
  // two of them must not end up inside that step, or undo takes it back
  const { s } = store()
  s.change(() => { itemAt(s, 's1').x += 1 }, 'nudge')
  remote(s, (d) => { (d.pages[0].shapes[1] as Shape).fill = '#ff0000' })
  s.change(() => { itemAt(s, 's1').x += 1 }, 'nudge')
  s.undo()
  ok(itemAt(s, 's1').fill === '#ff0000', `undoing the nudge after their recolour keeps their colour (fill ${itemAt(s, 's1').fill}, x ${itemAt(s, 's1').x})`)
  s.undo()
  ok(itemAt(s, 's1').x === 200 && itemAt(s, 's1').fill === '#ff0000' && !s.canUndo, `and the nudges before it undo to the start, still in their colour (x ${itemAt(s, 's1').x})`)
  // a remote change to something else leaves the joining alone
  const { s: t } = store()
  t.change(() => { itemAt(t, 's1').x += 1 }, 'nudge')
  remote(t, (d) => { (d.pages[0].shapes[2] as Shape).fill = '#ff0000' })
  t.change(() => { itemAt(t, 's1').x += 1 }, 'nudge')
  ok(t.undoDepth === 1, `nudges around a change to another item are still one step (${t.undoDepth})`)
}

H('4. mergeOrder: a recorded order, with what it does not name kept in place')
{
  ok(J(mergeOrder(['a', 'b', 'c'], ['a', 'b', 'c'], new Set(['a', 'b', 'c']))) === J(['a', 'b', 'c']), 'nobody else involved: the recorded order')
  ok(J(mergeOrder(['c', 'a', 'b'], ['a', 'x', 'b', 'c'], new Set(['a', 'b', 'c', 'x']))) === J(['c', 'a', 'x', 'b']), 'an item added by somebody else stays after the one it followed')
  ok(J(mergeOrder(['a', 'b'], ['x', 'a', 'b'], new Set(['a', 'b', 'x']))) === J(['x', 'a', 'b']), 'and at the start when it led')
}

// ─────────────────────────────────────────────────── 5. the session itself

H('4. undo and redo never take or return somebody else\'s work')
{
  const T = (s: AStore): string => s.page.shapes.map((x) => x.id).join()
  // drawn by me, coloured by them
  const { s } = store()
  s.change(() => { s.page.shapes.push(rect('mine', 5, 5)) })
  remote(s, (d) => { (d.pages[0].shapes.find((x) => x.id === 'mine') as Shape).fill = '#ff0000'; (d.pages[0].shapes[0] as Shape).fill = '#00ff00' })
  s.undo()
  ok(itemAt(s, 'mine')?.fill === '#ff0000' && s.lastChange.kept === true, 'a shape I drew and they coloured stays through my undo, and it says so')
  s.redo()
  ok(itemAt(s, 'mine')?.fill === '#ff0000' && itemAt(s, 's0').fill === '#00ff00', 'and redo changes nothing of theirs')
  // drawn by me, deleted by them: neither way brings it back
  const { s: t } = store()
  t.change(() => { t.page.shapes.push(rect('mine', 5, 5)) })
  remote(t, (d) => { M.removeItems(d.pages[0], new Set(['mine'])) })
  t.undo(); t.redo()
  ok(!itemAt(t, 'mine'), 'a shape they deleted does not come back by undo and redo')
  // nobody touched it: gone and back, exactly
  const { s: u } = store()
  u.change(() => { u.page.shapes.push(rect('mine', 5, 5)) })
  const whole = J(u.doc.pages)
  u.undo(); const without = T(u); u.redo()
  ok(!without.includes('mine') && J(u.doc.pages) === whole && !u.lastChange.kept, 'one nobody else touched goes and comes back as it was')
  // the stacking order: only what I moved goes back
  const { s: o } = store()
  const o0 = T(o)
  o.change(() => { const p = o.page; p.shapes.push(p.shapes.shift()!) }) // mine: s0 to the front
  remote(o, (d) => { const p = d.pages[0]; p.shapes.unshift(p.shapes.splice(p.shapes.findIndex((x) => x.id === 's2'), 1)[0]) }) // theirs: s2 to the back
  const both = T(o)
  o.undo()
  const back = T(o).split(',')
  ok(back.indexOf('s2') < back.indexOf('s1') && back.indexOf('s0') < back.indexOf('s1') && back.indexOf('e0') === 3, `my re-stacking is undone, theirs stays (${o0} / ${both} / ${back})`)
  o.redo()
  ok(T(o) === both, `and redo does mine again (${T(o)})`)

  // pages: one I added and they drew on, one they deleted, the order they gave
  const { s: p } = store()
  p.changeDoc(() => { p.doc.pages.push({ id: 'new', name: 'New', shapes: [] }) })
  remote(p, (d) => { d.pages.find((g) => g.id === 'new')!.shapes.push(rect('theirs', 1, 1)) })
  p.undo()
  ok(p.doc.pages.some((g) => g.id === 'new' && g.shapes.length === 1) && p.lastChange.kept === true, 'a page I added and they drew on stays through my undo')
  p.redo()
  remote(p, (d) => { d.pages = d.pages.filter((g) => g.id !== 'new') })
  p.undo(); p.redo()
  ok(!p.doc.pages.some((g) => g.id === 'new'), 'deleted by them, undo and redo do not return it')
  const { s: q } = store()
  q.changeDoc(() => { q.doc.pages.push({ id: 'new', name: 'New', shapes: [] }) })
  remote(q, (d) => { d.pages.reverse() })
  const rev = q.doc.pages.map((g) => g.id).join()
  q.changeDoc(() => { q.doc.title = 'Mine' })
  remote(q, (d) => { d.pages.reverse(); d.pages.reverse(); d.pages.unshift(d.pages.pop()!) })
  const theirs = q.doc.pages.map((g) => g.id).join()
  q.undo()
  ok(q.doc.pages.map((g) => g.id).join() === theirs && theirs !== rev && q.doc.title !== 'Mine', 'undoing my title leaves the page order they made')

  // a page I added and they only commented on
  const { s: k } = store()
  k.changeDoc(() => { k.doc.pages.push({ id: 'new', name: 'New', shapes: [] }) })
  remote(k, (d) => { d.comments = { c9: { id: 'c9', page: 'new', x: 1, y: 1, author: 'They', at: '2026-01-01T00:00:00.000Z', text: 'nice' } } })
  k.undo()
  ok(k.doc.pages.some((g) => g.id === 'new') && k.lastChange.kept === true, 'a page I added and they commented on stays through my undo')
  // comments: answered or resolved by them
  const { s: c } = store()
  c.changeComments(() => { c.doc.comments = { c1: { id: 'c1', page: 'p-1', x: 1, y: 1, author: 'Me', at: '2026-01-01T00:00:00.000Z', text: 'hm' } } })
  remote(c, (d) => { d.comments!.r1 = { id: 'r1', parent: 'c1', author: 'They', at: '2026-01-01T00:00:01.000Z', text: 'yes' } })
  c.undo()
  ok(!!c.doc.comments?.c1 && !!c.doc.comments.r1, 'a comment they answered stays, with the answer')
}

H('4. undo with two people, 400 random mixtures')
{
  // Who wrote each field last. An undo or a redo may touch only what is this
  // person's: it changes no field somebody else wrote last, takes away no item
  // they have worked on, and returns none they deleted.
  let seed = 7
  const rnd = (n: number): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed >> 8) % n }
  const KEYS = ['x', 'y', 'fill', 'stroke', 'size'] as const
  let bad = ''
  let walks = 0
  for (let run = 0; run < 400 && !bad; run++) {
    const { s } = store()
    const theirs = new Map<string, unknown>() // item.key they wrote last -> value
    const goneBy = new Set<string>()
    let n = 0
    const value = (k: string): unknown => (k === 'fill' || k === 'stroke' ? `#${(100000 + ++n).toString()}` : ++n)
    const act = (d: DrawDoc, them: boolean): void => {
      const g = d.pages[0]
      const r = rnd(10)
      if (r < 2) { const id = `${them ? 't' : 'm'}${run}-${++n}`; g.shapes.push(rect(id, n, n)); if (them) theirs.set(`${id}.w`, 100); return }
      const it = g.shapes[rnd(g.shapes.length)] as unknown as Record<string, unknown> | undefined
      if (!it) return
      const id = it.id as string
      if (r < 3) { M.removeItems(g, new Set([id])); for (const k of [...theirs.keys()]) if (k.startsWith(`${id}.`)) theirs.delete(k); if (them) goneBy.add(id); return }
      const k = KEYS[rnd(KEYS.length)]
      it[k] = value(k)
      if (them) theirs.set(`${id}.${k}`, it[k]); else theirs.delete(`${id}.${k}`)
    }
    for (let i = 0; i < 24 && !bad; i++) {
      const r = rnd(10)
      if (r < 3) s.change(() => act(s.doc, false))
      else if (r < 6) remote(s, (d) => act(d, true))
      else {
        walks++
        const what = r < 8 ? 'undo' : 'redo'
        s[what]()
        for (const id of goneBy) if (itemAt(s, id)) bad = `run ${run}: ${what} returned ${id}, which they deleted`
        for (const [at, v] of theirs) {
          const [id, k] = at.split('.')
          const it = itemAt(s, id) as unknown as Record<string, unknown> | undefined
          if (!it) bad = `run ${run}: ${what} took ${id}, which they had worked on`
          else if (k !== 'w' && it[k] !== v) bad = `run ${run}: ${what} changed ${at} from ${String(v)} to ${String(it[k])}`
        }
      }
    }
  }
  ok(!bad, `${walks} undos and redos among their edits, none of which moves their work ${bad}`)
}

H('5. the host answers')
{
  const { s } = store()
  const h = drawHost(s)
  ok(J(h.changeEvents) === J(['remote']) && h.structureEvents.length === 0, "a remote change raises 'remote' only")
  ok(J(h.presenceEvents) === J(['view', 'presence']), "presence follows 'view' (page and selection) and 'presence' (pointer and view)")
  s.select(['s1'])
  ok(J(h.presence()) === J({ at: M.FIRST_PAGE, sel: ['s1'] }), 'presence is the page and the selection')
  const hw = drawHost(s, () => ['\u0000c:1,2'])
  ok(J(hw.presence()) === J({ at: M.FIRST_PAGE, sel: ['s1', '\u0000c:1,2'] }), 'and what the tab adds after the ids (its pointer and view)')
  ok(carriesMedia([{ a: 'x', s: 1, l: 1, op: 'set', k: 'assets.k', v: 'data:image/png;base64,AAAA' } as unknown as Op]), 'an asset in a batch is media')
  ok(carriesMedia([{ a: 'x', s: 1, l: 1, op: 'ins', kind: 'element', id: 'p␟i', sl: 'p', ord: 'a', node: { id: 'i', kind: 'image', src: 'data:image/png;base64,AA' } } as unknown as Op]), 'an item carrying data is media')
  ok(!carriesMedia([{ a: 'x', s: 1, l: 1, op: 'set', id: 'p␟i', k: 'fill', v: '#fff' } as unknown as Op]), 'a colour is not')
}

H('5. two tabs of one file, through the real session')
{
  const seed = { ...seedDoc(), docId: 'doc-two-tabs', collab: { room: 'r', key: 'k', on: false } } as DrawDoc
  const a = store(seed), b = store(seed)
  new SyncSession(a.s)
  new SyncSession(b.s)
  const settle = (ms = 400): Promise<void> => new Promise((r) => setTimeout(r, ms))
  await settle()
  b.events.length = 0
  a.s.change(() => { M.moveItems(a.s.page, new Set(['s1']), 10, 20) })
  await settle()
  ok((itemAt(b.s, 's1').x === 210 && itemAt(b.s, 's1').y === 20), `the move crossed (${itemAt(b.s, 's1').x},${itemAt(b.s, 's1').y})`)
  ok(b.events.includes('remote') && !b.events.includes('doc'), `as 'remote', not 'doc' (got ${b.events})`)
  ok(b.s.undoDepth === 0, 'and entered no undo stack there')
  b.s.change(() => { itemAt(b.s, 's1').fill = '#abcdef' })
  await settle()
  ok(itemAt(a.s, 's1').fill === '#abcdef', 'the reply crossed back')
  a.s.undo()
  await settle()
  ok(itemAt(a.s, 's1').x === 200 && itemAt(a.s, 's1').fill === '#abcdef' && itemAt(b.s, 's1').x === 200 && itemAt(b.s, 's1').fill === '#abcdef',
    "undo of the move reaches the other tab and keeps the other tab's colour")
  ok(view(a.s.doc) === view(b.s.doc), 'the two tabs hold the same drawing')
}

// ───────────────────────────────── 6. copies for other people, and presence

H('6. the copies sharing hands out')
{
  const { inviteCopy, readerCopy, isOwner, copyCanWrite, isReaderCopy } = await import('../draw/src/share.ts')
  const owned = { ...seedDoc(), collab: { room: 'wss://relay/d/wROOM', key: 'READKEY', on: true, v: 2, owner: 'OWNERPUB', ownerPriv: 'OWNERPRIV', role: 'writer' as const, sync: { v: 2 } as never } } as DrawDoc
  const invite = { pub: 'INVPUB', priv: 'INVPRIV', role: 'writer' as const, sig: 'SIG' }
  ok(isOwner(owned) && copyCanWrite(owned) && !isReaderCopy(owned), 'the copy that started sharing is the owner')
  const inv = inviteCopy(owned, invite)!
  ok(!!inv && inv.collab?.invite?.priv === 'INVPRIV' && !inv.collab.ownerPriv && inv.collab.on === true && inv.docId === owned.docId,
    'an invite copy carries the invite and the read key, never the owner\'s private key')
  ok(!isOwner(inv) && copyCanWrite(inv), 'and it can write without owning')
  ok(J(inv.pages) === J(owned.pages), 'with the whole drawing')
  ok(inviteCopy(inv, invite) === null, 'a copy that is not the owner cannot make invites')
  const ro = readerCopy(owned)!
  ok(!!ro && ro.collab?.role === 'reader' && !ro.collab.ownerPriv && !ro.collab.invite && !ro.collab.sync && ro.readonly === true && ro.collab.key === 'READKEY',
    'a view-only copy keeps the read key and no way to sign, and opens locked')
  ok(isReaderCopy(ro) && !copyCanWrite(ro), 'and is known as one')
  ok(!copyCanWrite({ ...seedDoc(), collab: { room: 'r', key: 'k', role: 'audience' } } as DrawDoc), 'a role this build does not know cannot write (an allowlist)')
  ok(inviteCopy(seedDoc(), invite) === null && readerCopy(seedDoc()) === null, 'a drawing that is not shared has no copies to hand out')
  ok(owned.collab?.ownerPriv === 'OWNERPRIV' && owned.collab.sync !== undefined, 'making copies leaves the open drawing alone')
}

H('6. presence: the pointer and the view ride in the selection, strictly')
{
  const P = await import('../draw/src/presence.ts')
  const enc = P.encodeWhere({ x: 10.04, y: -3 }, { x: 0, y: 0, w: 1280.55, h: 800 })
  const dec = P.decodeWhere(['s1', ...enc, 'e0'])
  ok(J(dec.sel) === J(['s1', 'e0']), 'ids stay ids')
  ok(J(dec.pointer) === J({ x: 10, y: -3 }) && J(dec.view) === J({ x: 0, y: 0, w: 1280.6, h: 800 }), `the pointer and the view come back (${J(dec)})`)
  const bad = P.decodeWhere(['\u0000c:1e400,2', '\u0000c:NaN,1', '\u0000c:1,2,3', '\u0000v:0,0,-5,4', '\u0000c:<img>,1', '\u0000z:1,1', 7, null, '\u0000v:0,0,1e9,1e9'])
  ok(!bad.pointer && bad.sel.length === 0, `malformed or infinite numbers are dropped, never guessed at (${J(bad)})`)
  ok(J(bad.view) === J({ x: 0, y: 0, w: M.LIMIT, h: M.LIMIT }), 'and huge ones are clamped')
  ok(J(P.decodeWhere('not a list')) === J({ sel: [] }), 'a sel that is not a list is nothing')
  const ps = P.people([{ actor: 'a1', name: '<b>x</b>'.repeat(20), slide: 'p-1', sel: ['s1', ...enc], away: 'yes' }, { actor: 'a2', name: 5, slide: {} }])
  ok(ps[0].name.length === 60 && ps[0].page === 'p-1' && !ps[0].away && ps[1].name === '' && ps[1].page === '', 'a peer\'s fields are typed and bounded before anything reads them')
  ok(P.peerColor('a1') === P.peerColor('a1') && P.peerColor('a1') !== P.peerColor('a2') && /^hsl\(\d+ 70% 42%\)$/.test(P.peerColor('a1')), 'a colour is the same for one actor everywhere, and made here')
  const cam = P.cameraFor({ x: 100, y: 100, w: 400, h: 200 }, 800, 800)
  ok(cam.z === 2 && cam.x === 100 && cam.y === 0, `following shows all of their view, centred (${J(cam)})`)
  ok(P.initial('😀 Zoë') === '😀' && P.initial('') === '?', 'a face takes a whole first character')
}

H('7. a label typed into while somebody else types into it (textmerge.ts)')
{
  ok(rebaseText('Order', 'Order placed', 'Order') === 'Order placed', 'nobody else: exactly what was typed')
  ok(rebaseText('Order', 'Order', 'New Order') === 'New Order', 'nothing typed here: exactly theirs')
  ok(rebaseText('Validate cart', 'Validate cart twice', 'Now Validate cart') === 'Now Validate cart twice', 'their prefix and my suffix both stay')
  ok(rebaseText('abc', 'abXc', 'abYc') === 'abXYc', 'at the same place: both kept, mine first')
  ok(rebaseText('abcdef', 'aef', 'abcXYf') === 'aXYf', 'my delete reaching into their replacement leaves what they wrote')
  ok(rebaseText('abcdef', 'abcdZ', 'aXbcdef') === 'aXbcdZ', 'my replacement at the end, their insert at the start')
  ok(rebaseText('label', '', 'label!') === '!', 'emptying the label keeps only what they added meanwhile')
  ok(rebaseText('', 'mine', 'theirs') === 'minetheirs', 'a first label from both: both')
  // and through the engine: what the rebased label sends merges with theirs
  const rs = replicas(2)
  const base = (rs[0].doc.pages[0].shapes[0] as Shape).text!
  const theirOps = local(rs[1], (d) => { (d.pages[0].shapes[0] as Shape).text = `their ${base}` })
  receive(rs[0], theirOps)
  const now = (rs[0].doc.pages[0].shapes[0] as Shape).text ?? ''
  const mineOps = local(rs[0], (d) => { (d.pages[0].shapes[0] as Shape).text = rebaseText(base, `${base} mine`, now) })
  receive(rs[1], mineOps)
  const t0 = (rs[0].doc.pages[0].shapes[0] as Shape).text, t1 = (rs[1].doc.pages[0].shapes[0] as Shape).text
  ok(t0 === 'their label mine' && t0 === t1, `through the engine both replicas hold both ("${t0}", "${t1}")`)
}

H('7. letters by identity, and undo of a label two people typed in')
{
  const { rebaseText: rb, placeEdit, placeByText, editAt, lettersOf } = await import('../draw/src/textmerge.ts')
  ok(rb('one two six', 'Xone two sixY', 'one twoPQ six') === 'Xone twoPQ sixY', 'typed at both ends around theirs: all three stay')
  ok(rb('one two six', 'two sixY', 'one twoPQ sixR') === 'twoPQ sixYR', 'a word deleted in front and a letter typed behind, around theirs')
  ok(rb('Xone twoPQ sixY', 'one two six', 'Xone twoPQ siRxY') === 'one two siRx', 'and taking that back leaves what they typed since')
  const L = (s: string, from = 0): Array<{ id: string; t: string; d?: 1 }> => [...s].map((t, i) => ({ id: `s1.h.${i + from}`, t }))
  const was = L('aaaa')
  const now = [{ id: '5.x.0', t: 'a' }, ...was]
  ok(placeEdit(was, now, 2, 2, '')?.at === 3, 'a caret among equal letters goes by which letter it stood after')
  ok(J(placeEdit(was, now, 1, 3, 'Z')) === J({ text: 'aaZa', at: 3 }), 'an edit takes the letters it replaced, wherever they are now')
  ok(placeEdit(was, was.map((l, i) => (i === 1 ? { ...l, d: 1 as const } : l)), 2, 2, 'Z')?.text === 'aZaa', 'typed after a letter they deleted: it goes where that was')
  ok(placeEdit(lettersOf(undefined, 'abc', (x) => [...x]), [L('abc')[0], { id: '4.x.0', t: '!' }, ...L('abc').slice(1)], 2, 2, 'Z')?.text === 'a!bZc', 'a label the engine had not numbered yet: by the number it then gives')
  ok(placeEdit(was, L('bbbb', 9), 2, 2, 'Z') === null, 'other letters altogether: no place is made up')
  const group = [{ id: 's1.h.0', t: 'a' }, { id: 's1.h.1', t: '<b c>' }, { id: 's1.h.2', t: 'd' }]
  ok(placeEdit(group, group, 3, 4, 'X') === null && placeEdit(group, group, 3, 3, 'X') === null, 'part of a token of several characters is not taken as the whole of it')
  ok(placeByText('one two', 'XXone two', 3) === 5 && placeByText('one two', 'one', 7) === 3 && placeByText('ab', 'Xab', 0) === 0, 'by the texts, then: after the same character')
  ok(J(editAt('aa', 'aaa', 1)) === J({ start: 0, end: 0, ins: 'a' }) && J(editAt('aa', 'aaa', 3)) === J({ start: 2, end: 2, ins: 'a' }), 'which of three equal letters was typed is where the caret is')

  // typed in place, letter by letter, while they type and recolour
  const { s } = store()
  itemAt(s, 's1').text = 'one two six'; s.change(() => {})
  const d0 = s.undoDepth
  itemAt(s, 's1').text = 'Xone two six'; s.typing('s1')
  ok(s.undoDepth === d0 && s.lastChange.typing === true, 'typing is announced and is no step yet')
  remote(s, (d) => { const t = d.pages[0].shapes[1] as Shape; t.text = 'Xone twoPQ six'; t.fill = '#ff0000' })
  itemAt(s, 's1').text = 'Xone twoPQ sixY'
  ok(s.change(() => {}) && s.undoDepth === d0 + 1, 'its end is one step')
  s.undo()
  ok(itemAt(s, 's1').text === 'one twoPQ six' && itemAt(s, 's1').fill === '#ff0000', `undo takes my letters, not theirs (${itemAt(s, 's1').text})`)
  s.redo()
  remote(s, (d) => { (d.pages[0].shapes[1] as Shape).text = 'Xone twoPQ siRxY' })
  s.undo()
  ok(itemAt(s, 's1').text === 'one twoPQ siRx', `also when they typed on after me (${itemAt(s, 's1').text})`)
  s.redo()
  ok(itemAt(s, 's1').text === 'Xone twoPQ siRxY', `and redo puts back mine alone (${itemAt(s, 's1').text})`)
}

H('8. your own other tab (tabs.ts): known from this browser\'s storage, never from the wire')
{
  const T = await import('../draw/src/tabs.ts')
  const P = await import('../draw/src/presence.ts')
  const mem = new Map<string, string>()
  const st = { get: (k: string) => mem.get(k) ?? null, set: (k: string, v: string) => { mem.set(k, v) } }
  const now = 1_000_000_000
  T.noteTab('tabA', st, now)
  T.noteTab('tabB', st, now + 5)
  ok(J([...T.readTabs(st, now + 10).keys()].sort()) === J(['tabA', 'tabB']), 'each tab writes its actor id into the shared list')
  ok(!T.readTabs(st, now + T.STALE_MS + 6).size, 'an entry nobody refreshes goes stale')
  mem.set(T.TABS_KEY, J({ tabA: now, '<img>': now, tabC: 'yesterday', tabD: Infinity, tabE: null }))
  ok(J([...T.readTabs(st, now).keys()]) === J(['tabA']), 'the list is read strictly: odd ids and non-numbers are no entry')
  mem.set(T.TABS_KEY, '{not json')
  ok(T.readTabs(st, now).size === 0 && T.noteTab('tabA', st, now).size === 1, 'an unreadable list is empty, and the next note rewrites it')
  mem.delete(T.TABS_KEY)
  for (let i = 0; i < T.MAX_TABS + 20; i++) T.noteTab(`t${i}`, st, now + i)
  const kept = T.readTabs(st, now + 200)
  ok(kept.size === T.MAX_TABS && kept.has(`t${T.MAX_TABS + 19}`) && !kept.has('t0'), `the list is bounded, newest kept (${kept.size})`)
  const none = { get: () => { throw new Error('no storage') }, set: () => { throw new Error('no storage') } }
  ok(T.readTabs(none).size === 0 && T.noteTab('tabA', none).size === 1, 'without storage nothing throws and no other tab is recognised')
  const ps = P.people([{ actor: 'tabB', name: 'Guest' }, { actor: 'other', name: 'Ana' }], (a) => a === 'tabB')
  ok(ps[0].self === true && ps[1].self === false, 'people() marks this browser\'s own tab as self, and nobody else')
  ok(P.people([{ actor: 'tabB' }]).every((p) => !p.self), 'with nothing known, everybody is a person')
}

console.log(`\ntest-draw-sync: ${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
