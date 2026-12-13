#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// scripts/bento-edit.ts: an edit made to a saved file outside Bento stays,
// on every copy, whatever order they open and merge in.
//
//   node scripts/test-bento-edit.ts
//
// Copies are the engine with the session's order (flush before every receive,
// snapshot merge, save and reopen as JSON), no transport. RECEIVER_CRDT=<path
// to another tree's slides/src/sync/crdt.ts> runs every copy that OPENS or
// RECEIVES on that engine (a mixed room); the tool always runs this tree's.

const { apply, extract, readDoc, EditRefused } = await import('./bento-edit.ts')
const E: any = await import('../slides/src/sync/crdt.ts')
const { docText } = await import('../kernel/src/save.ts')
const RX: any = process.env.RECEIVER_CRDT ? await import(process.env.RECEIVER_CRDT) : E

type Doc = Record<string, any>
const J = (x: unknown) => JSON.stringify(x)
let failures = 0, checks = 0
const ok = (cond: boolean, msg: string) => { checks++; if (!cond) { failures++; console.log(`  FAIL  ${msg}`) } else console.log(`  ok    ${msg}`) }

class Copy {
  doc: Doc; st: any; shadow: string
  constructor(actor: string, json: string, state?: unknown, Eng: any = RX) {
    this.doc = JSON.parse(json)
    if (this.doc.collab) delete this.doc.collab.sync
    this.st = state ? Eng.SyncState.fromJSON(actor, JSON.parse(J(state))) : new Eng.SyncState(actor)
    this.st.adopt(this.doc); this.shadow = J(this.doc)
  }
  flush() { const ops = JSON.parse(J(this.st.diff(JSON.parse(this.shadow), this.doc, { text: true }))); this.shadow = J(this.doc); return ops }
  edit(fn: (d: Doc) => void) { fn(this.doc); return this.flush() }
  recv(ops: unknown[]) { this.flush(); const r = this.st.apply(this.doc, JSON.parse(J(ops))); if (r.changed) this.shadow = J(this.doc) }
  snap() { this.flush(); return J({ doc: this.doc, state: this.st.toJSON() }) }
  recvSnap(s: string) { this.flush(); const { doc, state } = JSON.parse(s); const r = this.st.mergeSnapshot(this.doc, doc, state); if (r.changed) this.shadow = J(this.doc) }
  /** a saved file, as the app writes it: the state stamped into collab.sync */
  file() { this.flush(); const d = JSON.parse(J(this.doc)); d.collab.sync = this.st.toJSON(); return shell(d) }
  text(id = 't1') { return this.doc.slides[0].elements.find((e: Doc) => e.id === id)?.html ?? '(absent)' }
}
const shell = (doc: Doc) => `<!doctype html><html><head><title>t</title></head><body><script type="application/bento+json" id="bento-doc">\n${docText(doc).replace(/</g, '\\u003c')}\n</script><script>/* app */</script></body></html>`
/** Open a file the way the app does: the document, and the state stamped into it. */
const open = (html: string, actor: string) => { const d = readDoc(html); return new Copy(actor, J(d), d.collab?.sync) }

const deck = () => ({
  format: 'bento/slides', version: 1, docId: 'd-edit', title: 't', size: { width: 1280, height: 720 },
  theme: { background: '#fff', color: '#111', accent: '#f60', fontFamily: 'sans-serif' },
  collab: { on: true, room: 'r1', key: 'k1' },
  slides: [{ id: 's1', background: '#fff', transition: 'fade', notes: '', elements: [{ id: 't1', type: 'text', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, html: 'hello world' }] }],
})
const EDIT = 'EDITED BY AN AGENT'
const withText = (html: string, s: string) => { const d = JSON.parse(extract(html)); d.slides[0].elements[0].html = s; return d }

/** A typed-in, shared deck: A types live, L (a live peer) has it, A saves. */
function setup() {
  const A = new Copy('a0000001', J(deck()), undefined, E), L = new Copy('l0000001', J(deck()))
  L.recv(A.edit((d) => { d.slides[0].elements[0].html = 'hello world typed' }))
  return { A, L, file: A.file(), roomSnap: A.snap() }
}

console.log(`\nopeners and receivers: ${process.env.RECEIVER_CRDT ?? 'this tree'}`)

console.log('\n1. the tool writes the edit and the state together')
{
  const { file } = setup()
  const ed = withText(file, EDIT); ed.docId = 'someone-else'; ed.collab = { on: true, room: 'r2', key: 'k2' }
  let r: any
  try { r = apply(file, ed, 'tooltest') } catch (e) { r = { html: file, ops: -1, textEdits: -1, synced: false }; console.log(`  (refused: ${(e as Error).message.slice(0, 80)})`) }
  const d = readDoc(r.html)
  ok(d.slides[0].elements[0].html === EDIT, 'the file shows the edit')
  ok(r.synced && r.textEdits === 1 && r.ops === 1, `one engine edit, to text (${r.ops} ops, ${r.textEdits} text)`)
  ok(J(d.collab.sync) !== J(readDoc(file).collab.sync) && (d.collab.sync.vv?.tooltest ?? 0) > 0, 'the state advanced, under the tool\'s own actor')
  ok(d.docId === 'd-edit' && d.collab.room === 'r1' && d.collab.key === 'k1', 'identity and capability are the file\'s')
  ok(!r.html.slice(r.html.indexOf('id="bento-doc"')).split('</script>')[0].includes('<'), 'no raw < inside the document block')
}

console.log('\n2. opens, reloads and a live peer (no old snapshot in the room)')
{
  const { L, file } = setup()
  const out = apply(file, withText(file, EDIT), 'tooltest').html
  const O1 = open(out, 'o1000001')
  ok(O1.text() === EDIT, `first open shows the edit (${J(O1.text())})`)
  const O2 = open(out, 'o2000001'); O2.recvSnap(O1.snap())
  ok(O2.text() === EDIT, `a reload merging the first open's snapshot keeps it (${J(O2.text())})`)
  L.recvSnap(O1.snap())
  ok(L.text() === EDIT, `the live peer with the old text takes it (${J(L.text())})`)
  O1.recv(L.edit((d) => { d.slides[0].elements[0].html = EDIT + ' and L' }))
  ok(O1.text() === EDIT + ' and L', `the peer's later typing merges with it (${J(O1.text())})`)
}

console.log('\n3. the room still holds the old snapshot')
{
  const { L, file, roomSnap } = setup()
  const out = apply(file, withText(file, EDIT), 'tooltest').html
  const O1 = open(out, 'o1000001'); O1.recvSnap(roomSnap)
  ok(O1.text() === EDIT, `the opener merging the old snapshot keeps the edit (${J(O1.text())})`)
  L.recvSnap(O1.snap()); O1.recvSnap(L.snap())
  ok(L.text() === EDIT && O1.text() === EDIT, `opener and live peer agree (${J(L.text())})`)
}

console.log('\n4. two opens of the edited file add the edit once')
{
  const { L, file } = setup()
  const out = apply(file, withText(file, EDIT), 'tooltest').html
  const O1 = open(out, 'o1000001'), O2 = open(out, 'o2000001')
  L.recvSnap(O1.snap()); L.recvSnap(O2.snap()); O1.recvSnap(O2.snap())
  ok(L.text() === EDIT && O1.text() === EDIT, `once on every copy (${J(L.text())})`)
}

console.log('\n5. two separate tool runs on copies of the same file, both merged')
{
  const { L, file } = setup()
  // the tool's own fresh actor ids (no actor passed): two runs never share one
  const x = apply(file, withText(file, 'hello world typed X')).html
  const y = apply(file, withText(file, 'Y hello world typed')).html
  const OX = open(x, 'ox000001'), OY = open(y, 'oy000001')
  OX.recvSnap(OY.snap()); OY.recvSnap(OX.snap()); L.recvSnap(OX.snap())
  ok(OX.text() === OY.text() && L.text() === OX.text() && OX.text().includes('X') && OX.text().includes('Y'), `both edits on every copy (${J(OX.text())})`)
}

console.log('\n6. control: the same edit WITHOUT the tool (document only, state left alone)')
{
  const { file, roomSnap } = setup()
  const d = readDoc(file); d.slides[0].elements[0].html = EDIT
  const raw = shell(d)
  const O1 = open(raw, 'o1000001'), O2 = open(raw, 'o2000001'); O2.recvSnap(O1.snap())
  const O3 = open(raw, 'o3000001'); O3.recvSnap(roomSnap)
  ok(O1.text() === EDIT && (O2.text() !== EDIT || O3.text() !== EDIT), `control: a reload or the room puts the old text back (${J(O2.text())}, ${J(O3.text())})`)
  let refused = ''
  try { apply(raw, withText(raw, EDIT + '!'), 'tooltest') } catch (e) { refused = e instanceof EditRefused ? e.message : 'other' }
  ok(refused.includes('no longer matches its history'), `the tool refuses a file already edited without it (${refused.slice(0, 60)}…)`)
}

console.log('\n7. refusals and plain files')
{
  let m = ''
  try { apply(shell({ format: 'bento/enc', v: 1, data: 'x', salt: 's', iv: 'i' }), deck()) } catch (e) { m = e instanceof EditRefused ? e.message : 'other' }
  ok(m.includes('encrypted'), `an encrypted body is refused (${m})`)
  // a box set up so that its text can't take an outside edit (no typing since a type change)
  const Z = new Copy('z0000001', J(deck()), undefined, E)
  Z.edit((d) => { d.slides[0].elements[0] = { id: 't1', type: 'code', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, content: 'c' } })
  Z.edit((d) => { d.slides[0].elements[0] = { id: 't1', type: 'text', x: 1, y: 1, w: 9, h: 9, rotation: 0, opacity: 1, html: 'hello world' } })
  const zf = Z.file()
  m = ''
  try { apply(zf, withText(zf, EDIT), 'tooltest') } catch (e) { m = e instanceof EditRefused ? e.message : 'other' }
  ok(m.includes("can't be changed outside Bento right now"), `a box the app must merge first is refused (${m.slice(0, 50)}…)`)
  const plain = deck(); delete (plain as Doc).collab
  const pf = shell(plain), pr = apply(pf, { ...plain, slides: [{ ...plain.slides[0], elements: [{ ...plain.slides[0].elements[0], html: EDIT }] }] })
  ok(!pr.synced && readDoc(pr.html).slides[0].elements[0].html === EDIT && !readDoc(pr.html).collab, 'a file with no live-sync state is written as edited, no state added')
  const { file } = setup()
  const moved = withText(file, 'hello world typed'); moved.slides[0].elements[0].x = 42
  const mr = apply(file, moved, 'tooltest'), MO = open(mr.html, 'mo000001'), { L } = setup(); L.recvSnap(MO.snap())
  ok(mr.ops === 1 && L.doc.slides[0].elements[0].x === 42, `a non-text edit rides as one property write and reaches a peer (x ${L.doc.slides[0].elements[0].x})`)
  const ex = JSON.parse(extract(file))
  const exText = extract(file)
  ok(!('collab' in ex) && !('docId' in ex) && !exText.includes('k1') && !exText.includes('"sync"'), 'extract leaves out identity, the sharing keys and the sync state')
  for (const [label, mut] of [['readonly', (d: Doc) => { d.readonly = true }], ['reader', (d: Doc) => { d.collab.role = 'reader' }]] as const) {
    const d = readDoc(file); mut(d)
    let r = ''
    try { apply(shell(d), withText(file, EDIT), 'tooltest') } catch (e) { r = e instanceof EditRefused ? e.message : 'other' }
    ok(r.includes('read-only copy'), `a ${label} copy is refused (${r})`)
  }
}

console.log('\n8. sharing turned off, sync state still in the file')
{
  const { file, roomSnap } = setup()
  const d = readDoc(file); d.collab.on = false
  const off = shell(d)
  const r = apply(off, withText(off, EDIT), 'tooltest')
  ok(r.synced && r.textEdits === 1, `the tool treats it as synced (${r.synced}, ${r.textEdits} text edits)`)
  const O1 = open(r.html, 'o1000001'), O2 = open(r.html, 'o2000001'); O2.recvSnap(O1.snap())
  ok(O1.text() === EDIT && O2.text() === EDIT, `sharing off: a reload keeps the edit (${J(O2.text())})`)
  const O3 = open(r.html, 'o3000001'); O3.recvSnap(roomSnap)
  ok(O3.text() === EDIT, `sharing off: the room's old snapshot keeps the edit (${J(O3.text())})`)
}

console.log('\n9. the published file: the tool bundled as release.mjs builds it, run as a command')
{
  const { execFileSync, spawnSync } = await import('node:child_process')
  const { mkdtempSync, writeFileSync, readFileSync, existsSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join, dirname } = await import('node:path')
  const { fileURLToPath } = await import('node:url')
  const root = join(dirname(fileURLToPath(import.meta.url)), '..')
  const esbuild = process.env.ESBUILD || join(root, 'slides/node_modules/.bin/esbuild')
  const dir = mkdtempSync(join(tmpdir(), 'bento-edit-tool-'))
  const tool = join(dir, 'bento-edit.mjs')
  let built = false
  try {
    execFileSync(esbuild, [join(root, 'scripts/bento-edit.ts'), '--bundle', '--platform=node', '--format=esm', '--log-level=warning', `--outfile=${tool}`], { stdio: 'inherit' })
    built = existsSync(tool)
  } catch (e) { console.log(`  (bundle failed: ${(e as Error).message.slice(0, 80)})`) }
  ok(built, `the tool bundles into one file (${esbuild})`)
  if (built) {
    ok(!/^\s*import\s[^;]*from\s*['"](?!node:)/m.test(readFileSync(tool, 'utf8')), 'the bundle imports nothing but node: modules')
    const { file, roomSnap } = setup()
    const deckPath = join(dir, 'deck.bento.html'), jsonPath = join(dir, 'doc.json'), outPath = join(dir, 'out.bento.html')
    writeFileSync(deckPath, file)
    const ex = spawnSync(process.execPath, [tool, 'extract', deckPath], { encoding: 'utf8' })
    ok(ex.status === 0 && ex.stdout === extract(file), `extract prints what extract() gives (exit ${ex.status})`)
    const d = JSON.parse(ex.stdout || '{}'); if (d.slides) d.slides[0].elements[0].html = EDIT
    writeFileSync(jsonPath, J(d))
    const ap = spawnSync(process.execPath, [tool, 'apply', deckPath, jsonPath, '--out', outPath], { encoding: 'utf8' })
    const out = ap.status === 0 && existsSync(outPath) ? readFileSync(outPath, 'utf8') : ''
    ok(ap.status === 0 && !!out && readDoc(out).slides[0].elements[0].html === EDIT && readFileSync(deckPath, 'utf8') === file, `apply --out writes the edit and leaves the original alone (exit ${ap.status})`)
    if (out) {
      const O = open(out, 'o9000001'); O.recvSnap(roomSnap)
      ok(O.text() === EDIT, `the command's file keeps the edit against the room's old snapshot (${J(O.text())})`)
    }
    writeFileSync(jsonPath, J(withText(shell(readDoc(file)), EDIT + '!')))
    const raw = readDoc(file); raw.slides[0].elements[0].html = 'changed by hand'
    writeFileSync(deckPath, shell(raw))
    const rf = spawnSync(process.execPath, [tool, 'apply', deckPath, jsonPath], { encoding: 'utf8' })
    ok(rf.status === 2 && rf.stderr.startsWith('refused:') && readFileSync(deckPath, 'utf8') === shell(raw), `a refusal exits 2 and writes nothing (exit ${rf.status})`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) { console.log(`${failures} FAILED`); process.exit(1) }
