#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/dash comment THREADS rig — the model, the @mentions, and the races.
//
//   node scripts/test-dash-comment-threads.ts     (Node ≥ 23.6 strips types)
//   SEEDS=300 node scripts/test-dash-comment-threads.ts
//
// scripts/test-dash-comments.ts holds the ANCHOR rules (a comment points at the
// same cell through a sort, a filter, an insert and a delete). This rig holds
// what a thread DOES, against Sheets'/Excel 365's threaded comments:
//
//   1. THE OPERATIONS — reply, edit (stamped "edited"), delete a reply,
//      resolve (recording who and when), reopen byte-identically — each one a
//      single-thread `setComment`, and each one carrying a field this build
//      has never heard of straight through.
//   2. @MENTIONS OF HOSTILE NAMES. Authors come from the file and presence
//      names come off the wire, so every name is attacker-controlled. The
//      parser must return plain strings, never match a name it was not given,
//      and never let a name reorder or break out of the text around it.
//   3. THE RACES. A reply and a Resolve made at the same instant must BOTH
//      survive on every replica, whatever order the ops arrive in. The
//      whole-array register this replaced kept one — the negative control in
//      test-dash-comment-oldbuild.ts runs that path and proves it does.
//   4. UNDO, which reverts what the person changed and nothing a collaborator
//      did since.

import { registerHooks } from 'node:module'

registerHooks({
  load(url, context, next) {
    if (url.endsWith('.css')) return { format: 'module', source: 'export {}', shortCircuit: true }
    return next(url, context)
  },
})

const C = await import('../dash/src/comments.ts')
const { Store, applyPatch } = await import('../dash/src/store.ts')
type Patch = import('../dash/src/store.ts').Patch
const { parseDoc } = await import('../dash/src/model.ts')
type DashDoc = import('../dash/src/model.ts').DashDoc
type TableSheet = import('../dash/src/model.ts').TableSheet
type Comment = import('../dash/src/model.ts').Comment
const { DashSync, committable } = await import('../dash/src/sync/crdt.ts')
type Op = import('../dash/src/sync/crdt.ts').Op
const { isCmNode } = await import('../dash/src/sync/commentsync.ts')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string): void {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else if (!process.env.QUIET) console.log(`  ok    ${msg}`)
}

const clone = <T>(v: T): T => JSON.parse(JSON.stringify(v)) as T

function fresh(): DashDoc {
  return {
    format: 'bento/dash', version: 1, docId: 'doc-cmt', title: 'Threads',
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'x' },
    sheets: [
      {
        id: 'sh1', name: 'Sales', kind: 'table', rids: [[1, 4]], nextRid: 5,
        columns: [
          { id: 'region', name: 'Region', type: 'text' },
          { id: 'amount', name: 'Amount', type: 'number' },
        ],
        data: {
          region: { enc: 'raw', v: ['EMEA', 'AMER', 'APAC', 'EMEA'] },
          amount: { enc: 'raw', v: [10, 21, 33, 4] },
        },
        steps: [],
      },
      {
        id: 'sh2', name: 'Costs', kind: 'table', rids: [[1, 2]], nextRid: 3,
        columns: [{ id: 'k', name: 'K', type: 'text' }],
        data: { k: { enc: 'raw', v: ['a', 'b'] } },
        steps: [],
      },
    ],
  } as unknown as DashDoc
}

const sheetOf = (doc: DashDoc, id = 'sh1'): TableSheet => doc.sheets.find((s) => s.id === id) as TableSheet
const thread = (doc: DashDoc, id: string, sh = 'sh1'): Comment =>
  C.sheetComments(sheetOf(doc, sh)).find((c) => c.id === id)!

const seeded = (): { store: InstanceType<typeof Store>; id: string } => {
  const store = new Store(fresh())
  const c = C.newComment(sheetOf(store.doc), { kind: 'cell', col: 'amount', rid: 2 }, 'Andy', 'Is this net?')
  store.commit(C.addCommentPatch(sheetOf(store.doc), c))
  return { store, id: c.id }
}

// ------------------------------------------------------------ 1. operations

console.log('\nthread operations')
{
  const { store, id } = seeded()
  const p = C.replyPatch(sheetOf(store.doc), id, 'Sam', 'Yes, net.')!
  ok(p.op === 'setComment' && (p as { id?: string }).id === id,
    'a reply is ONE thread\'s `setComment`, not a rewrite of the whole array')
  store.commit(p)
  const rep = thread(store.doc, id).replies![0]
  ok(rep.author === 'Sam' && typeof rep.id === 'string' && rep.id.startsWith('cmt-'),
    'the reply lands with its own id — the key a concurrent reply is merged by')

  // edit the root comment
  const beforeEdit = JSON.stringify(store.doc.sheets)
  ok(C.editCommentPatch(sheetOf(store.doc), id, 'Is this net?') === null,
    'editing to the same text is NOTHING (no empty undo entry)')
  store.commit(C.editCommentPatch(sheetOf(store.doc), id, 'Is this net of intercompany?')!)
  const ed = thread(store.doc, id)
  ok(ed.text === 'Is this net of intercompany?' && typeof ed.edited === 'string',
    'editing the first comment rewrites its text and stamps `edited`')
  ok(store.undo() && JSON.stringify(store.doc.sheets) === beforeEdit, 'undo of an edit is byte-identical')
  store.commit(C.editCommentPatch(sheetOf(store.doc), id, 'Sam is right', rep.id)!)
  const ed2 = thread(store.doc, id).replies![0]
  ok(ed2.text === 'Sam is right' && typeof ed2.edited === 'string' && thread(store.doc, id).edited === undefined,
    'editing a REPLY stamps that reply, not the thread')
  ok(C.editCommentPatch(sheetOf(store.doc), id, '   ') === null, 'an edit to blank is refused')

  // resolve / reopen
  const beforeResolve = JSON.stringify(store.doc.sheets) // not `modified`, which is a clock
  store.commit(C.setResolvedPatch(sheetOf(store.doc), id, true, 'Priya')!)
  const r = thread(store.doc, id)
  ok(r.resolved === true && r.resolvedBy === 'Priya' && typeof r.resolvedAt === 'string',
    'resolving records who resolved it and when')
  store.commit(C.setResolvedPatch(sheetOf(store.doc), id, false)!)
  ok(JSON.stringify(store.doc.sheets) === beforeResolve,
    'reopening removes all three keys — resolve → reopen is byte-identical')

  // delete a reply
  const rid = thread(store.doc, id).replies![0].id
  store.commit(C.deleteReplyPatch(sheetOf(store.doc), id, rid)!)
  ok(!('replies' in thread(store.doc, id)),
    'deleting the last reply drops the `replies` key, not leaves `[]`')
  ok(C.deleteReplyPatch(sheetOf(store.doc), id, 'cmt-nope') === null, 'deleting a reply that is not there is nothing')

  // delete the thread, undo the add
  const s2 = new Store(fresh())
  const before = JSON.stringify(s2.doc.sheets)
  s2.commit(C.addCommentPatch(sheetOf(s2.doc), C.newComment(sheetOf(s2.doc), { kind: 'sheet' }, 'A', 'x')))
  ok(s2.undo() && JSON.stringify(s2.doc.sheets) === before,
    'UNDO of the first add leaves no `comments: []` — the store drops an emptied array')
}

console.log('\nfields this build does not know ride through every operation')
{
  const { store, id } = seeded()
  ;(thread(store.doc, id) as Record<string, unknown>).mood = 'urgent'
  store.commit(C.replyPatch(sheetOf(store.doc), id, 'Sam', 'ok')!)
  ;(thread(store.doc, id).replies![0] as Record<string, unknown>).tone = 'dry'
  store.commit(C.setResolvedPatch(sheetOf(store.doc), id, true, 'Sam')!)
  store.commit(C.editCommentPatch(sheetOf(store.doc), id, 'edited text')!)
  store.commit(C.editCommentPatch(sheetOf(store.doc), id, 'edited reply', thread(store.doc, id).replies![0].id)!)
  const t = thread(store.doc, id) as Record<string, unknown>
  ok(t.mood === 'urgent' && (thread(store.doc, id).replies![0] as Record<string, unknown>).tone === 'dry',
    'a newer build\'s fields on the thread AND on a reply survive reply, resolve and both edits')

  // an alien entry (no id) in the array is never touched
  ;(sheetOf(store.doc) as unknown as { comments: unknown[] }).comments.push({ shape: 'alien' })
  store.commit(C.deleteCommentPatch(sheetOf(store.doc), id)!)
  const left = (sheetOf(store.doc) as unknown as { comments?: unknown[] }).comments
  ok(Array.isArray(left) && left.length === 1 && (left[0] as { shape?: string }).shape === 'alien',
    'deleting a thread leaves an entry this build cannot read exactly where it was')

  // OLDER BUILD: the new fields round-trip through parse/serialise, and the old
  // whole-array factories spread the thread, so they keep them too.
  const { store: s3, id: id3 } = seeded()
  s3.commit(C.setResolvedPatch(sheetOf(s3.doc), id3, true, 'Sam')!)
  s3.commit(C.editCommentPatch(sheetOf(s3.doc), id3, 'changed')!)
  const parsed = parseDoc(JSON.stringify(s3.doc))
  const back = parsed.ok ? thread(parsed.doc, id3) : undefined
  ok(!!back && back.resolvedBy === 'Sam' && typeof back.edited === 'string' && back.resolved === true,
    'resolvedBy / resolvedAt / edited survive a save and a reopen')
  const oldReply = (s: TableSheet, tid: string): Patch => ({
    op: 'setSheetProps', sheet: s.id,
    props: { comments: (s.comments ?? []).map((c) => c.id === tid ? { ...c, replies: [...(c.replies ?? []), { id: 'r-old', author: 'Old', at: '2026-01-01T00:00:00Z', text: 'from an older build' }] } : c) },
  } as Patch)
  s3.commit(oldReply(sheetOf(s3.doc), id3))
  const afterOld = thread(s3.doc, id3)
  ok(afterOld.resolvedBy === 'Sam' && typeof afterOld.edited === 'string' && afterOld.replies?.length === 1,
    'an OLDER build\'s whole-array reply (it spreads the thread) keeps resolved / edited fields')
}

// --------------------------------------------------------------- 2. mentions

console.log('\n@mentions')
{
  const names = ['Ann', 'Ann Lee', 'Sam', 'Zoë']
  const seg = C.parseMentions('Ping @Ann Lee and @sam, not @Samantha or email@Ann.', names)
  const ms = seg.filter((s) => s.mention).map((s) => (s as { name: string }).name)
  ok(JSON.stringify(ms) === JSON.stringify(['Ann Lee', 'Sam']),
    'longest name wins, case-insensitively; "@Samantha" is not "@Sam"; an @ inside a word is an e-mail, not a mention')
  ok(seg.map((s) => s.text).join('') === 'Ping @Ann Lee and @sam, not @Samantha or email@Ann.',
    'the segments always join back to exactly the text')
  ok(C.parseMentions('@Nobody here', names).every((s) => !s.mention), 'an @ naming nobody known stays plain text')
  ok(C.parseMentions('@Zoë!', names).some((s) => s.mention && s.name === 'Zoë'), 'a non-ASCII name is matched to its boundary')

  const hostile = [
    '<img src=x onerror=alert(1)>',
    '"><script>alert(1)</script>',
    'Eve\u202Eevil\u202C',
    'Mal\nlory',
    'a@b',
    'x'.repeat(5000),
    '__proto__',
  ]
  for (const h of hostile) {
    const clean = C.cleanName(h)
    ok(!/[\u0000-\u001f\u202a-\u202e\u2066-\u2069]/.test(clean) && clean.length <= 64,
      `a hostile name is cleaned to one bounded line with no control or bidi marks (${JSON.stringify(h.slice(0, 24))})`)
    const text = `hey @${clean} look`
    const out = C.parseMentions(text, [h])
    ok(out.map((s) => s.text).join('') === text, '…and text mentioning it still round-trips segment-for-segment')
    ok(out.every((s) => typeof s.text === 'string' && Object.keys(s).every((k) => ['text', 'mention', 'name'].includes(k))),
      '…as plain {text, mention, name} strings — nothing that could be markup')
  }
  ok(C.parseMentions('<b>@Sam</b>', names).filter((s) => !s.mention).map((s) => s.text).join('|') === '<b>|</b>',
    'angle brackets in the TEXT stay text either side of a chip (the renderer uses textContent)')

  const doc = fresh()
  const s = sheetOf(doc)
  ;(s as unknown as { comments: unknown[] }).comments = [
    { id: 'c1', anchor: { kind: 'sheet' }, author: '  Ann  ', at: '2026-01-01T00:00:00Z', text: 'x',
      replies: [{ id: 'r1', author: 'ann', at: '2026-01-02T00:00:00Z', text: 'dup' },
        { id: 'r2', author: '<b>Bob</b>', at: '2026-01-03T00:00:00Z', text: 'y' }] },
  ]
  const known = C.knownNames(doc, ['Carol', 'ANN', '', '\u0007'])
  ok(JSON.stringify(known) === JSON.stringify(['Ann', '<b>Bob</b>', 'Carol']),
    'known names: authors, reply authors, then presence — trimmed, de-duplicated case-insensitively, blanks dropped')

  const q = C.mentionQuery('hello @an', 9)
  ok(!!q && q.query === 'an' && q.start === 6, 'the picker query is what follows the @ before the caret')
  ok(C.mentionQuery('mail@an', 7) === null, 'an @ inside a word opens no picker')
  ok(C.mentionQuery('@a\nb', 4) === null, 'a line break ends a mention query')
  ok(JSON.stringify(C.mentionMatches(['Ann Lee', 'Bob Ann', 'Sam'], 'an')) === JSON.stringify(['Ann Lee', 'Bob Ann']),
    'matches: prefix first, then a later word')

  const cm = { id: 'c', anchor: { kind: 'sheet' }, author: 'A', at: '', text: 'cc @Sam',
    replies: [] } as unknown as Comment
  ok(C.mentionsName(cm, 'sam') && !C.mentionsName(cm, 'Ann'), '"mentions me" matches the local name, case-insensitively')
  const withList = C.newComment(sheetOf(fresh()), { kind: 'sheet' }, 'A', 'for @Ann Lee', undefined, names)
  ok(JSON.stringify(withList.mentions) === JSON.stringify(['Ann Lee']), 'a new comment records whom it mentions')
}

// ----------------------------------------------------------------- panel filter

console.log('\nthe panel filter')
{
  const store = new Store(fresh())
  const add = (sh: string, author: string, text: string, at: string): string => {
    const c = { ...C.newComment(sheetOf(store.doc, sh), { kind: 'sheet' }, author, text, undefined, ['Me']), at }
    store.commit(C.addCommentPatch(sheetOf(store.doc, sh), c))
    return c.id
  }
  const a = add('sh1', 'X', 'open on sales', '2026-01-01T00:00:00Z')
  const b = add('sh1', 'X', 'to resolve', '2026-01-02T00:00:00Z')
  const c = add('sh2', 'Y', 'hey @Me', '2026-01-03T00:00:00Z')
  store.commit(C.setResolvedPatch(sheetOf(store.doc), b, true, 'X')!)
  const flat = C.flatComments(store.doc)
  const ids = (f: Parameters<typeof C.filterThreads>[1]): string =>
    C.filterThreads(flat, f, store.doc).map((x) => x.id).join(',')
  ok(ids({ status: 'open', sheet: '', mentioning: '' }) === [c, a].join(','),
    'open-only hides the resolved thread; newest activity first')
  ok(ids({ status: 'resolved', sheet: '', mentioning: '' }) === b, 'resolved-only shows only it')
  ok(ids({ status: 'all', sheet: '', mentioning: '' }) === [c, a, b].join(','), 'all lists open before resolved')
  ok(ids({ status: 'all', sheet: 'sh2', mentioning: '' }) === c, 'by sheet')
  ok(ids({ status: 'all', sheet: '', mentioning: 'me' }) === c, '"mentions me"')
  const f = flat.find((x) => x.id === b)!
  ok(f.resolvedBy === 'X' && typeof f.resolvedAt === 'string', 'the agent surface reports who resolved a thread')
}

// ------------------------------------------------------------- 3. the races

class Replica {
  doc = fresh()
  state: InstanceType<typeof DashSync>
  undoStack: Patch[][] = []
  redoStack: Patch[][] = []
  out: Op[] = []
  actor: string
  constructor(actor: string) {
    this.actor = actor
    this.state = new DashSync(actor)
    this.state.adopt(this.doc)
  }
  commit(p: Patch | null): void {
    if (!p) return
    const list = [p].filter((x) => committable(this.doc, x))
    if (!list.length) return
    const ops = this.state.local(this.doc, list)
    const inv: Patch[] = []
    for (const x of list) inv.unshift(applyPatch(this.doc, x).inverse)
    this.state.settle(this.doc)
    this.undoStack.push(inv)
    this.out.push(...clone(ops))
  }
  undo(): void {
    const e = this.undoStack.pop()
    if (!e) return
    const list = e.filter((x) => committable(this.doc, x))
    const ops = this.state.local(this.doc, list)
    const inv: Patch[] = []
    for (const x of list) inv.unshift(applyPatch(this.doc, x).inverse)
    this.state.settle(this.doc)
    this.redoStack.push(inv)
    this.out.push(...clone(ops))
  }
  /** Undo of the undo, from the inverse the store would have kept. */
  redo(): void {
    const e = this.redoStack.pop()
    if (!e) return
    this.undoStack.push(e)
    this.undo()
    this.undoStack.push(this.redoStack.pop()!)
  }
  take(): Op[] { const o = this.out; this.out = []; return o }
  receive(ops: Op[]): void { this.state.apply(this.doc, clone(ops)) }
  sheet(id = 'sh1'): TableSheet { return sheetOf(this.doc, id) }
}

function stable(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(stable).join(',')}]`
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>
    return `{${Object.keys(o).sort().filter((k) => o[k] !== undefined).map((k) => `${JSON.stringify(k)}:${stable(o[k])}`).join(',')}}`
  }
  return JSON.stringify(v)
}

/** comments + the comment registers and stash — what must agree at quiescence.
 *  The comment ARRAYS are compared as written (order and key order included);
 *  the engine's maps by content. */
function fingerprint(r: Replica): string {
  const j = r.state.toJSON()
  const regs = Object.fromEntries(Object.entries(j.regs).filter(([n]) => isCmNode(n)))
  const stash = Object.fromEntries(Object.entries(j.stash).filter(([n]) => isCmNode(n)))
  return JSON.stringify(r.doc.sheets.map((s) => (s as { comments?: unknown }).comments ?? null)) + stable({ regs, stash })
}

function link(rs: Replica[], order: number[]): void {
  // every replica's pending ops, delivered to every other replica, senders in `order`
  const batches = rs.map((r) => r.take())
  for (const i of order) {
    for (let j = 0; j < rs.length; j++) if (j !== i && batches[i].length) rs[j].receive(batches[i])
  }
}

function race(name: string, setup: (a: Replica, b: Replica) => string, moves: (a: Replica, b: Replica, id: string) => void,
  expect: (doc: DashDoc, id: string) => boolean): void {
  for (const order of [[0, 1], [1, 0]]) {
    const A = new Replica('A')
    const B = new Replica('B')
    const id = setup(A, B)
    link([A, B], [0, 1])
    moves(A, B, id)
    link([A, B], order)
    ok(fingerprint(A) === fingerprint(B), `${name}: replicas converge (delivery ${order.join('→')})`)
    ok(expect(A.doc, id), `${name}: and the result is the one a person expects (delivery ${order.join('→')})`)
  }
}

console.log('\nconvergence — the races a thread actually has')
{
  const start = (a: Replica): string => {
    const c = C.newComment(a.sheet(), { kind: 'cell', col: 'amount', rid: 2 }, 'Andy', 'Is this net?')
    a.commit(C.addCommentPatch(a.sheet(), c))
    return c.id
  }
  race('reply ∥ resolve', start, (a, b, id) => {
    a.commit(C.replyPatch(a.sheet(), id, 'Sam', 'checked with finance'))
    b.commit(C.setResolvedPatch(b.sheet(), id, true, 'Andy'))
  }, (doc, id) => thread(doc, id).replies?.length === 1 && thread(doc, id).resolved === true)

  race('reply ∥ reply', start, (a, b, id) => {
    a.commit(C.replyPatch(a.sheet(), id, 'Sam', 'one'))
    b.commit(C.replyPatch(b.sheet(), id, 'Ann', 'two'))
  }, (doc, id) => thread(doc, id).replies?.length === 2)

  race('edit ∥ resolve', start, (a, b, id) => {
    a.commit(C.editCommentPatch(a.sheet(), id, 'Is this net of tax?'))
    b.commit(C.setResolvedPatch(b.sheet(), id, true, 'B'))
  }, (doc, id) => thread(doc, id).text === 'Is this net of tax?' && thread(doc, id).resolved === true)

  race('reopen ∥ reply', (a) => {
    const id = start(a)
    a.commit(C.setResolvedPatch(a.sheet(), id, true, 'A'))
    return id
  }, (a, b, id) => {
    a.commit(C.setResolvedPatch(a.sheet(), id, false))
    b.commit(C.replyPatch(b.sheet(), id, 'B', 'late answer'))
  }, (doc, id) => thread(doc, id).resolved === undefined && thread(doc, id).replies?.length === 1)

  race('add ∥ add (two new threads at once)', () => '', (a, b) => {
    a.commit(C.addCommentPatch(a.sheet(), C.newComment(a.sheet(), { kind: 'sheet' }, 'A', 'first')))
    b.commit(C.addCommentPatch(b.sheet(), C.newComment(b.sheet(), { kind: 'sheet' }, 'B', 'second')))
  }, (doc) => C.sheetComments(sheetOf(doc)).length === 2)

  race('delete thread ∥ reply', start, (a, b, id) => {
    a.commit(C.deleteCommentPatch(a.sheet(), id))
    b.commit(C.replyPatch(b.sheet(), id, 'B', 'answer'))
  }, (doc, id) => !thread(doc, id))

  // …and when the delete is UNDONE, the concurrent reply comes back everywhere
  for (const order of [[0, 1], [1, 0]]) {
    const A = new Replica('A')
    const B = new Replica('B')
    const c = C.newComment(A.sheet(), { kind: 'sheet' }, 'A', 'thread')
    A.commit(C.addCommentPatch(A.sheet(), c))
    link([A, B], [0])
    A.commit(C.deleteCommentPatch(A.sheet(), c.id))
    B.commit(C.replyPatch(B.sheet(), c.id, 'B', 'answer'))
    link([A, B], order)
    A.undo()
    link([A, B], [0])
    ok(fingerprint(A) === fingerprint(B), `undo of a delete that raced a reply converges (${order.join('→')})`)
    ok(thread(A.doc, c.id)?.replies?.length === 1, `…and the reply made during the delete comes back with it (${order.join('→')})`)
  }

  // a part that arrives BEFORE its thread (C hears B's reply before A's add)
  {
    const A = new Replica('A'), B = new Replica('B'), Cc = new Replica('C')
    const c = C.newComment(A.sheet(), { kind: 'sheet' }, 'A', 'thread')
    A.commit(C.addCommentPatch(A.sheet(), c))
    const addOps = A.take()
    B.receive(addOps)
    B.commit(C.replyPatch(B.sheet(), c.id, 'B', 'reply'))
    B.commit(C.setResolvedPatch(B.sheet(), c.id, true, 'B'))
    const bOps = B.take()
    Cc.receive(bOps)
    ok(!thread(Cc.doc, c.id), 'a reply for a thread not yet delivered draws nothing…')
    Cc.receive(addOps)
    A.receive(bOps)
    ok(fingerprint(A) === fingerprint(Cc) && fingerprint(A) === fingerprint(B),
      '…and lands, with the resolve, the moment the thread arrives — same bytes as the author')
    ok(thread(Cc.doc, c.id)?.replies?.length === 1 && thread(Cc.doc, c.id).resolved === true, '…both parts present')
  }

  // offline forks, merged by snapshot both ways
  {
    const A = new Replica('A'), B = new Replica('B')
    const c = C.newComment(A.sheet(), { kind: 'sheet' }, 'A', 'thread')
    A.commit(C.addCommentPatch(A.sheet(), c))
    link([A, B], [0])
    A.commit(C.replyPatch(A.sheet(), c.id, 'A', 'offline reply'))
    B.commit(C.setResolvedPatch(B.sheet(), c.id, true, 'B'))
    B.commit(C.addCommentPatch(B.sheet('sh2'), C.newComment(B.sheet('sh2'), { kind: 'sheet' }, 'B', 'b only')))
    A.take(); B.take()
    const aDoc = clone(A.doc), aState = clone(A.state.toJSON())
    const bDoc = clone(B.doc), bState = clone(B.state.toJSON())
    A.state.mergeSnapshot(A.doc, bDoc, bState)
    B.state.mergeSnapshot(B.doc, aDoc, aState)
    ok(fingerprint(A) === fingerprint(B), 'two offline forks merged by snapshot converge')
    ok(thread(A.doc, c.id).replies?.length === 1 && thread(A.doc, c.id).resolved === true
      && C.sheetComments(sheetOf(A.doc, 'sh2')).length === 1,
    '…keeping the offline reply, the offline resolve and the new thread')
  }
}

console.log('\nundo takes back only what the person changed')
{
  // Each case: A does `step`, B does `theirs`, A undoes. In the first order B's
  // work reaches A before the undo; in the second they cross on the wire. Both
  // replicas must agree and `expect` must hold on both.
  const undoCase = (name: string, step: (a: Replica, id: string) => void, theirs: (b: Replica, id: string) => void,
    expect: (t: Comment | undefined, order: string) => boolean, redo?: (t: Comment | undefined, order: string) => boolean): void => {
    for (const order of ['seen first', 'crossing']) {
      const A = new Replica('A'), B = new Replica('B')
      const c = C.newComment(A.sheet(), { kind: 'sheet' }, 'A', 'the text')
      A.commit(C.addCommentPatch(A.sheet(), c))
      A.commit(C.replyPatch(A.sheet(), c.id, 'A', 'first reply'))
      link([A, B], [0, 1])
      step(A, c.id)
      if (order === 'seen first') {
        link([A, B], [0, 1])
        theirs(B, c.id)
        link([A, B], [1, 0])
        A.undo()
      } else {
        theirs(B, c.id)
        A.undo()
      }
      link([A, B], [0, 1])
      const show = (): string => JSON.stringify(thread(A.doc, c.id) ?? null).slice(0, 220)
      ok(fingerprint(A) === fingerprint(B) && expect(thread(A.doc, c.id), order), `${name} (${order})${expect(thread(A.doc, c.id), order) ? '' : `: ${show()}`}`)
      if (!redo) continue
      A.redo()
      link([A, B], [0, 1])
      ok(fingerprint(A) === fingerprint(B) && redo(thread(A.doc, c.id), order), `… and redo (${order})${redo(thread(A.doc, c.id), order) ? '' : `: ${show()}`}`)
    }
  }
  // sorted: two replies in one millisecond have no order to assert
  const texts = (t?: Comment): string => (t?.replies ?? []).map((r) => r.text).sort().join('|')
  const reply = (r: Replica, id: string, text = 'their reply'): void => r.commit(C.replyPatch(r.sheet(), id, r.actor, text))
  const both = 'first reply|their reply'
  undoCase('undo of Resolve keeps a reply made since', (a, id) => a.commit(C.setResolvedPatch(a.sheet(), id, true, 'A')), reply,
    (t) => t?.resolved === undefined && texts(t) === both, (t) => t?.resolved === true && texts(t) === both)
  undoCase('undo of an edit keeps their reply and their Resolve', (a, id) => a.commit(C.editCommentPatch(a.sheet(), id, 'changed')),
    (b, id) => { reply(b, id); b.commit(C.setResolvedPatch(b.sheet(), id, true, 'B')) },
    (t) => t?.text === 'the text' && t.resolvedBy === 'B' && texts(t) === both, (t) => t?.text === 'changed' && texts(t) === both)
  undoCase('undo of a reply removes that reply and no other', (a, id) => reply(a, id, 'mine'), reply,
    (t) => texts(t) === both, (t) => texts(t) === 'first reply|mine|their reply')
  undoCase('undo of deleting a reply puts it back beside theirs', (a, id) => a.commit(C.deleteReplyPatch(a.sheet(), id, thread(a.doc, id).replies![0].id)), reply,
    (t) => texts(t) === both, (t) => texts(t) === 'their reply')
  for (const [what, step] of [
    ['Resolve', (a: Replica, id: string) => a.commit(C.setResolvedPatch(a.sheet(), id, true, 'A'))],
    ['an edit', (a: Replica, id: string) => a.commit(C.editCommentPatch(a.sheet(), id, 'changed'))],
    ['a reply', (a: Replica, id: string) => reply(a, id, 'mine')],
  ] as const) {
    undoCase(`undo of ${what} leaves a thread they deleted deleted`, step, (b, id) => b.commit(C.deleteCommentPatch(b.sheet(), id)),
      (t) => t === undefined, (t) => t === undefined)
  }
  undoCase('undo of Resolve leaves their later Reopen and Resolve alone', (a, id) => a.commit(C.setResolvedPatch(a.sheet(), id, true, 'A')),
    (b, id) => { b.commit(C.setResolvedPatch(b.sheet(), id, !thread(b.doc, id).resolved, 'B')); if (!thread(b.doc, id).resolved) b.commit(C.setResolvedPatch(b.sheet(), id, true, 'B')) },
    (t, order) => order === 'crossing' || t?.resolvedBy === 'B')
  undoCase('undo of Delete brings the thread back with a reply they wrote meanwhile', (a, id) => a.commit(C.deleteCommentPatch(a.sheet(), id)),
    (b, id) => { if (thread(b.doc, id)) reply(b, id) }, (t, order) => texts(t) === (order === 'crossing' ? both : 'first reply'))
  undoCase('…and without one they removed meanwhile', (a, id) => a.commit(C.deleteCommentPatch(a.sheet(), id)),
    (b, id) => { if (thread(b.doc, id)) b.commit(C.deleteReplyPatch(b.sheet(), id, thread(b.doc, id).replies![0].id)) },
    (t, order) => t !== undefined && texts(t) === (order === 'crossing' ? '' : 'first reply'))
  {
    // undoing the ADD of a thread somebody has answered
    const A = new Replica('A'), B = new Replica('B')
    const c = C.newComment(A.sheet(), { kind: 'sheet' }, 'A', 'question')
    A.commit(C.addCommentPatch(A.sheet(), c)); link([A, B], [0, 1])
    reply(B, c.id); link([A, B], [0, 1])
    A.undo(); link([A, B], [0, 1])
    ok(texts(thread(A.doc, c.id)) === 'their reply' && fingerprint(A) === fingerprint(B), 'undo of adding a comment somebody answered keeps the thread and the answer')
  }
  {
    // the real Store, alone: with nobody else about, undo is still byte-exact
    const { store, id } = seeded()
    const st = (): string => JSON.stringify(store.doc.sheets)
    const s0 = st()
    store.commit(C.replyPatch(sheetOf(store.doc), id, 'x', 'r')!)
    store.commit(C.setResolvedPatch(sheetOf(store.doc), id, true, 'x')!)
    store.commit(C.deleteCommentPatch(sheetOf(store.doc), id)!)
    const s1 = st()
    store.undo(); store.undo(); store.undo()
    ok(st() === s0, 'three undos in the store restore the file exactly')
    store.redo(); store.redo(); store.redo()
    ok(st() === s1, 'and three redos')
  }
}

console.log('\nops and files nobody writes')
{
  const good = (id: string, text: string) => ({ id, anchor: { kind: 'sheet' }, author: 'X', text, at: '2026-12-01T00:00:00.000Z' })
  const n = 'm\u001fsh1\u001ft1'
  const ops: Op[] = [
    { a: 'X', s: 1, l: 5, op: 'set', n, k: 'b', v: good('t1', 'fine') } as Op,
    { a: 'Y', s: 1, l: 6, op: 'set', n, k: 'b', v: good('somebody-else', 'renamed') } as Op,
    { a: 'Z', s: 1, l: 9, op: 'set', n, k: 'b', v: 'not a body' } as Op,
  ]
  const ends = [[0, 1, 2], [2, 1, 0], [1, 0, 2], [2, 0, 1]].map((o) => { const r = new Replica('R'); for (const i of o) r.receive([ops[i]]); return fingerprint(r) })
  ok(new Set(ends).size === 1, 'a body naming another thread, and one that is no body, end the same in any order')
  const r = new Replica('R'); for (const o of ops) r.receive([o])
  ok(C.sheetComments(r.sheet()).map((c) => c.id).join() === 't1', '…and the thread keeps its own id')
  for (const bad of [{}, 'x', [null]]) {
    const st = new Store(fresh())
    ;(sheetOf(st.doc) as unknown as Record<string, unknown>).comments = bad
    let said = ''
    try { st.commit(C.addCommentPatch(sheetOf(st.doc), C.newComment(sheetOf(st.doc), { kind: 'sheet' }, 'A', 'hi'))) } catch (e) { said = String(e) }
    ok(!said && C.sheetComments(sheetOf(st.doc)).length === 1, `a file whose comments are ${JSON.stringify(bad)} still takes a comment${said && `: ${said}`}`)
  }
}

console.log('\nconvergence — randomized')
{
  function mulberry32(seed: number) {
    let t = seed >>> 0
    return () => {
      t += 0x6d2b79f5
      let r = Math.imul(t ^ (t >>> 15), 1 | t)
      r = (r + Math.imul(r ^ (r >>> 7), 61 | r)) ^ r
      return ((r ^ (r >>> 14)) >>> 0) / 4294967296
    }
  }
  const SEEDS = Number(process.env.SEEDS ?? 120)
  let bad = 0
  for (let seed = 1; seed <= SEEDS; seed++) {
    const rnd = mulberry32(seed)
    const pick = <T>(xs: T[]): T => xs[Math.floor(rnd() * xs.length)]
    const rs = [new Replica('A'), new Replica('B'), new Replica('C')]
    const queues: Op[][][] = rs.map(() => rs.map(() => []))
    for (let step = 0; step < 60; step++) {
      const r = pick(rs)
      const sh = pick(['sh1', 'sh1', 'sh2'])
      const s = r.sheet(sh)
      const list = C.sheetComments(s)
      const t = list.length ? pick(list) : undefined
      const roll = rnd()
      if (roll < 0.18 || !t) r.commit(C.addCommentPatch(s, C.newComment(s, { kind: 'sheet' }, r.actor, `t${seed}.${step}`)))
      else if (roll < 0.4) r.commit(C.replyPatch(s, t.id, r.actor, `r${step}`))
      else if (roll < 0.52) r.commit(C.setResolvedPatch(s, t.id, !t.resolved, r.actor))
      else if (roll < 0.62) r.commit(C.editCommentPatch(s, t.id, `e${step}`))
      else if (roll < 0.7 && t.replies?.length) r.commit(C.editCommentPatch(s, t.id, `re${step}`, pick(t.replies).id))
      else if (roll < 0.76 && t.replies?.length) r.commit(C.deleteReplyPatch(s, t.id, pick(t.replies).id))
      else if (roll < 0.82) r.commit(C.deleteCommentPatch(s, t.id))
      else if (roll < 0.9) r.undo()
      else if (roll < 0.94) r.redo()
      // ship this replica's ops into the per-(from,to) FIFO queues
      const i = rs.indexOf(r)
      const ops = r.take()
      if (ops.length) for (let j = 0; j < rs.length; j++) if (j !== i) queues[i][j].push(ops)
      // deliver a random queue head (FIFO per pair, random across pairs)
      for (let k = 0; k < 2; k++) {
        const from = Math.floor(rnd() * rs.length), to = Math.floor(rnd() * rs.length)
        const q = queues[from][to]
        if (from !== to && q.length) rs[to].receive(q.shift()!)
      }
    }
    for (let from = 0; from < rs.length; from++) {
      for (let to = 0; to < rs.length; to++) for (const b of queues[from][to]) rs[to].receive(b)
    }
    const f0 = fingerprint(rs[0])
    if (!rs.every((r) => fingerprint(r) === f0)) {
      bad++
      if (bad <= 3) {
        const other = rs.map(fingerprint).find((f) => f !== f0)!
        let d = 0
        while (d < f0.length && f0[d] === other[d]) d++
        console.log(`  seed ${seed} diverged at ${d}\n    ${f0.slice(Math.max(0, d - 300), d + 200)}\n    ${other.slice(Math.max(0, d - 300), d + 200)}`)
      }
    }
  }
  ok(bad === 0, `${SEEDS} random 3-replica histories (add/reply/resolve/reopen/edit/delete/undo) all converge`)
}

// The negative control (the whole list as one register loses one side of
// reply ∥ resolve) runs in test-dash-comment-oldbuild.ts, on the old engine
// itself: here it was this engine being handed the old op, which it now merges.

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
