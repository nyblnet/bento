#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Slide status and assignee: the data rules, the format gate, the audience
// boundary, undo and live collaboration.
//
//   node scripts/test-slides-status.ts
//
// `Slide.status` ('draft' | 'review' | 'done', or a word a newer build wrote)
// and `Slide.owner` (a display name) are author metadata like comments
// (slides/src/slidestatus.ts; the UI is slides/src/editor/slidestatus.ts,
// driven by test-slides-status-browser.mjs). This proves:
//   1. the pure rules: kinds, name normalising, "would it change", deletes
//      rather than blanks, suggestions, the template strip;
//   2. the untrusted gate keeps a status WORD (so a newer build's value
//      survives paste and restore) and drops anything else; the format knows
//      both keys (no unknown-key warning);
//   3. an audience never receives either — not in the handout, not as an op;
//   4. one commit on three slides is ONE undo step; a read-only store ignores it;
//   5. between two copies: status and owner merge, a concurrent status
//      converges, a clear deletes the key everywhere, a copy that knows nothing
//      of the fields carries them, and nothing derives a further op.

const { register } = await import('node:module')
register('./lib/ts-resolve-hooks.mjs', import.meta.url)

const S = await import('../slides/src/slidestatus.ts')
const { sanitizeSlide, CHECKED_KEYS, STATUS_WORD } = await import('../slides/src/untrusted.ts')
const { MODEL_KEYS } = await import('../slides/src/modelkeys.generated.ts')
const { validateDoc } = await import('../slides/src/validate.ts')
const { projectDoc, projectOp, carriesHidden } = await import('../slides/src/audience.ts')
const { Store } = await import('../slides/src/store.ts')
const E = await import('../slides/src/sync/crdt.ts')

type Doc = Record<string, any>
type Op = Record<string, any>
const J = (x: unknown) => JSON.stringify(x)
let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }

const slide = (id: string, extra: Doc = {}) => ({ id, background: '#fff', transition: 'fade', notes: '', elements: [{ id: 't-' + id, type: 'text', x: 100, y: 100, w: 600, h: 80, html: id }], ...extra })
const deck = (extra: Doc = {}) => J({
  format: 'bento/slides', version: 1, docId: 'd-status', title: 'Deck', modified: '2026-12-01T00:00:00.000Z',
  size: { width: 1280, height: 720 },
  theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'sans-serif' },
  slides: [slide('s1'), slide('s2'), slide('s3'), slide('s4')],
  ...extra,
})
/** canonical (sorted keys — a merged key arrives in another order) and without `modified` */
const canon = (x: unknown): unknown => Array.isArray(x) ? x.map(canon)
  : x && typeof x === 'object' ? Object.fromEntries(Object.keys(x).sort().map((k) => [k, canon((x as Doc)[k])])) : x
const noModified = (d: Doc) => { const c = JSON.parse(J(d)); delete c.modified; return J(canon(c)) }

console.log('\n1. the rules')
{
  ok(S.statusKind({}) === 'none' && S.statusKind({ status: '' }) === 'none', 'no status (absent or empty) is none')
  ok(S.statusKind({ status: 'draft' }) === 'draft' && S.statusKind({ status: 'review' }) === 'review' && S.statusKind({ status: 'done' }) === 'done', 'the three known statuses')
  ok(S.statusKind({ status: 'blocked' }) === 'other' && S.statusKind({ status: 42 }) === 'none', "a word a newer build wrote is 'other'; a non-string is none")
  ok(S.normalizeOwner('  Ana \n  María\t ') === 'Ana María', 'a name is trimmed and its whitespace collapsed')
  ok(S.normalizeOwner('Ana\u202Ehcte\u0007\u2066x') === 'Anahctex', 'controls and bidi overrides are stripped')
  ok(S.normalizeOwner('x'.repeat(200)).length === S.OWNER_MAX && S.OWNER_MAX === 80, 'a name is capped at 80')
  ok(S.normalizeOwner('   ') === '', "blank is '' (unassign)")
  ok([...S.normalizeOwner('😀'.repeat(100))].length === 80, 'the cap counts characters, never splitting a surrogate pair')

  ok(S.displayText('abc\u202Eevil.exe\u2066') === 'abcevil.exe', 'display: bidi overrides in a STORED name (file, paste, sync) are stripped when shown')
  ok([...S.displayText('x'.repeat(100000))].length === S.OWNER_MAX && S.displayText('x'.repeat(100000)).endsWith('…'), 'display: a huge stored value is cut to the cap with an ellipsis')
  ok(S.displayText({ a: 1 }) === '' && S.displayText(42) === '' && S.displayText('Bo') === 'Bo', 'display: a non-string shows as nothing; a plain name as itself')
  ok(J(S.commonOwner([{ id: 'h', owner: { a: 1 } }] as never, ['h'])) === '{"mixed":false,"value":""}', 'a non-string owner (crafted file) is no name in the dialog — never "[object Object]"')

  const sl: Doc[] = JSON.parse(deck()).slides
  sl[0].status = 'review'; sl[1].status = 'review'; sl[2].owner = 'Bo'
  ok(J(S.statusChanges(sl as never, ['s1', 's2'], 'review')) === '[]', 'setting the value the slides have changes nothing (no commit, no empty undo step)')
  ok(J(S.statusChanges(sl as never, ['s1', 's3', 'nope'], 'review')) === '["s3"]', 'only the slides that would change are reported; unknown ids are ignored')
  ok(J(S.ownerChanges(sl as never, ['s3'], 'Bo')) === '[]' && J(S.ownerChanges(sl as never, ['s3', 's4'], null)) === '["s3"]', 'owner: the same for names and for unassigning')
  ok(S.commonStatus(sl as never, ['s1', 's2']) === 'review' && S.commonStatus(sl as never, ['s1', 's3']) === 'mixed' && S.commonStatus(sl as never, ['s3', 's4']) === 'none', 'the common status: shared, mixed, none')
  const o = S.commonOwner(sl as never, ['s3', 's4'])
  ok(o.mixed && S.commonOwner(sl as never, ['s3']).value === 'Bo', 'the common owner: mixed, or the shared name')
  S.applyStatus(sl as never, ['s1'], null)
  S.applyOwner(sl as never, ['s3'], null)
  ok(!('status' in sl[0]) && !('owner' in sl[2]), 'clearing DELETES the key — never "" or "none"')
  S.applyStatus(sl as never, ['s1', 's4'], 'done')
  ok(sl[0].status === 'done' && sl[3].status === 'done' && sl[1].status === 'review', 'applying sets exactly the targets')

  const sug = S.ownerSuggestions({ peers: ['Cy', 'Guest', '  ', 'ana', 42 as never], self: 'Ana', author: 'Dee', slides: [{ owner: 'Eve' }, { owner: 'cy' }, {}] as never })
  ok(J(sug) === '["Cy","ana","Dee","Eve"]', `suggestions: peers, me, the author, owners in the deck — deduplicated ignoring case, no Guest, no blanks (${J(sug)})`)
  const many = S.ownerSuggestions({ peers: Array.from({ length: 12 }, (_, i) => `P${i}`), slides: [] })
  ok(many.length === 8 && many[0] === 'P0', 'at most eight, in order')

  const tpl = JSON.parse(deck())
  tpl.slides[0].status = 'review'; tpl.slides[1].owner = 'Bo'
  tpl.layouts = [{ ...slide('lay'), status: 'draft', owner: 'Cy' }]
  S.stripWorkflow(tpl)
  ok(!J(tpl).includes('"status"') && !J(tpl).includes('"owner"'), 'the template strip clears slides and layouts')
}

console.log('\n2. the format gate')
{
  const keep = (v: unknown) => (sanitizeSlide({ ...slide('g'), status: v }) as Doc | null)?.status
  ok(keep('review') === 'review' && keep('blocked') === 'blocked', "a status word survives the gate — a newer build's 'blocked' too")
  ok(keep('<b>') === undefined && keep('Review') === undefined && keep(42) === undefined && keep('a'.repeat(33)) === undefined && keep('x;color:red') === undefined,
    'markup, capitals, numbers, 33 letters and CSS are dropped')
  ok(keep('a'.repeat(32)) === 'a'.repeat(32) && STATUS_WORD.test('needs-art'), 'a word up to 32 characters, with hyphens, is kept')
  const own = (v: unknown) => (sanitizeSlide({ ...slide('g'), owner: v }) as Doc | null)?.owner
  ok(own('Ana <img src=x onerror=alert(1)>') === 'Ana <img src=x onerror=alert(1)>', 'an owner is free text (it only ever reaches the DOM as text)')
  ok(own('x'.repeat(201)) === undefined && own(7) === undefined, 'an owner over 200 characters, or not a string, is dropped')
  ok(sanitizeSlide({ ...slide('g'), status: '<b>' }) !== null, 'a bad status costs the field, never the slide')
  ok(MODEL_KEYS.slide.includes('status') && MODEL_KEYS.slide.includes('owner'), 'the model knows both keys')
  ok(CHECKED_KEYS.slide.includes('status') && CHECKED_KEYS.slide.includes('owner'), 'the gate checks both keys')
  const v = JSON.parse(deck())
  v.slides[0].status = 'review'; v.slides[0].owner = 'Ana'; v.slides[1].status = 'blocked'
  const res = validateDoc(v, { measure: false })
  ok(!res.findings.some((f: Doc) => f.code === 'unknown-key'), `validate(): no unknown-key for status or owner (${res.findings.filter((f: Doc) => f.code === 'unknown-key').map((f: Doc) => f.path).join(',')})`)
}

console.log('\n3. the audience')
{
  const d = JSON.parse(deck())
  d.slides[0].status = 'review'; d.slides[0].owner = 'Ana'; d.slides[2].owner = 'Bo'
  d.layouts = [{ ...slide('lay'), status: 'draft', owner: 'Cy' }]
  d.collab = { room: 'wROOM', key: 'ROOMKEY', on: true, v: 2, owner: 'OWNERPUB' }
  const ticket = { invite: { pub: 'P', priv: 'Q', role: 'audience' as const, sig: 'S' }, key: 'SHOW' }
  const { doc } = projectDoc(d, ticket)
  const all = [...doc.slides, ...(doc.layouts ?? [])] as Doc[]
  ok(all.every((s) => !('status' in s) && !('owner' in s)), 'the audience document has no status or owner, on slides or layouts')
  ok(doc.collab?.owner === 'OWNERPUB', 'collab.owner (the room owner key) is not touched by the projection')
  ok(J(carriesHidden(doc)) === '[]', 'carriesHidden: nothing left')
  ok(carriesHidden({ ...d, collab: { ...doc.collab } }).some((h: string) => h.endsWith('.status')) && carriesHidden({ ...d, collab: { ...doc.collab } }).some((h: string) => h.endsWith('.owner')),
    'carriesHidden reports both on the presenter deck (the assertion has teeth)')
  ok(projectOp({ a: 'x', s: 1, l: 1, op: 'set', sl: 's1', k: 'status', v: 'review' } as never) === null, 'a status set mid-show never reaches the audience')
  ok(projectOp({ a: 'x', s: 2, l: 2, op: 'set', sl: 's1', k: 'owner', v: 'Ana' } as never) === null, 'nor an assignment')
  ok(projectOp({ a: 'x', s: 3, l: 3, op: 'set', sl: 's1', k: 'status', v: undefined } as never) === null, 'nor a clear')
  const ins = projectOp({ a: 'x', s: 4, l: 4, op: 'ins', kind: 'slide', id: 's9', p: 'a0', node: { ...slide('s9'), status: 'done', owner: 'Dee' } } as never) as Doc
  ok(!!ins && !('status' in ins.node) && !('owner' in ins.node) && ins.node.id === 's9', 'an inserted slide arrives without them')
  ok(projectOp({ a: 'x', s: 5, l: 5, op: 'set', sl: 's1', k: 'background', v: '#000' } as never) !== null, 'other slide properties still go through')
}

/** The local copy: the app's Store, with the live session's flush and receive (as test-slides-undo.ts). */
class Local {
  store: InstanceType<typeof Store>
  st: any
  shadow: string
  constructor(actor: string, json: string) {
    this.store = new Store(JSON.parse(json))
    this.st = new E.SyncState(actor)
    this.st.adopt(this.store.doc)
    this.shadow = J(this.store.doc)
  }
  flush(): Op[] {
    const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.store.doc, { text: true })))
    this.shadow = J(this.store.doc); return ops
  }
  recv(ops: Op[]) {
    this.flush()
    const r = this.st.apply(this.store.doc, JSON.parse(J(ops)))
    if (r.changed) { this.shadow = J(this.store.doc); this.store.emit('doc'); this.store.emit('slides') }
  }
  /** one user action, as the editor commits it */
  status(ids: string[], v: 'draft' | 'review' | 'done' | null) {
    const ch = S.statusChanges(this.store.doc.slides, ids, v)
    if (ch.length) this.store.commit(() => S.applyStatus(this.store.doc.slides, ch, v))
    return this.flush()
  }
  owner(ids: string[], raw: string) {
    const v = S.normalizeOwner(raw) || null
    const ch = S.ownerChanges(this.store.doc.slides, ids, v)
    if (ch.length) this.store.commit(() => S.applyOwner(this.store.doc.slides, ch, v))
    return this.flush()
  }
  get doc() { return this.store.doc as Doc }
}
const sl = (d: Doc, id: string) => d.slides.find((s: Doc) => s.id === id) as Doc

console.log('\n4. undo and read-only')
{
  const A = new Local('zq7k2m9x', deck())
  const before = noModified(A.doc)
  const ops = A.status(['s1', 's2', 's3'], 'review')
  ok(['s1', 's2', 's3'].every((id) => sl(A.doc, id).status === 'review') && !sl(A.doc, 's4').status, 'one commit marks three slides')
  ok(ops.length === 3 && ops.every((o) => o.op === 'set' && o.k === 'status' && o.el === undefined), `as three plain slide-property sets (${ops.map((o) => `${o.op}:${o.sl}.${o.k}`).join(' ')})`)
  A.store.undo()
  ok(noModified(A.doc) === before, 'ONE undo takes all three back (modified aside)')
  ok(['s1', 's2', 's3'].every((id) => !('status' in sl(A.doc, id))), 'and the keys are gone, not blanked')
  A.store.redo()
  A.flush()
  const again = A.status(['s1', 's2'], 'review')
  ok(again.length === 0, 're-applying the same value makes no ops')
  A.store.undo()
  ok(!('status' in sl(A.doc, 's1')), 'and no undo step: the next undo is the earlier one')
  A.store.redo(); A.flush()
  A.owner(['s4'], '  Ana  ')
  ok(sl(A.doc, 's4').owner === 'Ana', 'an assignment is stored normalised')
  A.owner(['s4'], '')
  ok(!('owner' in sl(A.doc, 's4')), 'assigning blank unassigns (deletes the key)')

  const R = new Local('r0000000', deck())
  R.store.readOnly = true
  const snap = J(R.doc)
  const rops = R.status(['s1'], 'done')
  R.owner(['s1'], 'Ana')
  ok(J(R.doc) === snap && rops.length === 0, 'a read-only store ignores both (no change, no op)')
}

console.log('\n5. two copies')
{
  const D = deck()
  const A = new Local('zq7k2m9x', D), B = new Local('d5w0rj3h', D)
  const a = A.status(['s1'], 'review')
  const b = B.owner(['s1'], 'Bo')
  A.recv(b); B.recv(a)
  ok(noModified(A.doc) === noModified(B.doc), 'A sets a status while B assigns the same slide: both copies agree')
  ok(sl(A.doc, 's1').status === 'review' && sl(A.doc, 's1').owner === 'Bo', 'and both edits are kept (separate registers)')
  ok(A.flush().length === 0 && B.flush().length === 0, 'and nothing derives a further op on either side')

  const a2 = A.status(['s2'], 'draft')
  const b2 = B.status(['s2'], 'done')
  A.recv(b2); B.recv(a2)
  ok(sl(A.doc, 's2').status === sl(B.doc, 's2').status && ['draft', 'done'].includes(sl(A.doc, 's2').status), `a concurrent status converges to one winner on both (${sl(A.doc, 's2').status})`)
  ok(A.flush().length === 0 && B.flush().length === 0, 'with no ping-pong afterwards')

  const a3 = A.status(['s1'], null)
  ok(a3.length === 1 && a3[0].op === 'set' && a3[0].v === undefined, 'a clear travels as a set with no value')
  B.recv(a3)
  ok(!('status' in sl(B.doc, 's1')) && sl(B.doc, 's1').owner === 'Bo', 'and deletes the key on the other copy (the owner stays)')

  // a copy that has never heard of the fields: plain JSON + the engine
  const C = { doc: JSON.parse(D) as Doc, st: new E.SyncState('k2xe7nva') }
  C.st.adopt(C.doc)
  C.st.apply(C.doc, JSON.parse(J([...a, ...b, ...a2, ...b2, ...a3])))
  ok(J(canon(C.doc.slides)) === J(canon(A.doc.slides)), 'a third copy that knows nothing of status or owner applies the ops to the same slides (slide keys are generic)')
  const undoA = new Local('u0000000', J(A.doc))
  undoA.status(['s3'], 'done'); undoA.store.undo()
  ok(!('status' in sl(undoA.doc, 's3')), 'undo after sync is still one step')
}

console.log('\na layout saved from a slide\n')
{
  const { instantiateLayout } = await import('../slides/src/model.ts')
  const made = instantiateLayout({ id: 'ly', name: 'Mine', background: '#fff', transition: 'fade', notes: '', elements: [], status: 'review', owner: 'Ann Bell' } as never)
  ok(made.status === undefined && made.owner === undefined, `a new slide from it has no status and no owner (${made.status}, ${made.owner})`)
}

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
