#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Export-safety rig.
//
//   node scripts/test-export-secrets.ts     (Node ≥ 23.6 strips types natively)
//
// WHAT THIS PROVES. Two properties of every path a person can use to send a
// deck somewhere — save-as, share copy, template, the JSON on the clipboard:
//
//   1. NO CAPABILITY TRAVELS BY ACCIDENT. Everything under `doc.collab` is a
//      bearer token. `ownerPriv` revokes members, `writerPriv` writes to the
//      room, and the symmetric `key` decrypts every frame and blob the relay
//      has ever stored. An export that forgets one hands that power to whoever
//      receives the file, and the file looks completely ordinary afterwards.
//   2. A PASSWORD IS HONOURED. `serializeFile` writes the document in the
//      clear; `serializeAuto` encrypts it when a password is active. They are
//      one identifier apart and nothing at runtime complains.
//
// Both failures are silent AND unrecoverable — the copy is already on somebody
// else's disk. Measured, 2026-08-09, before this rig existed: "Copy document
// JSON" put ownerPriv, writerPriv and the room key on the clipboard under a
// tooltip that recommended pasting it into an AI chat, and "Save as template…"
// called serializeFile, so a password-protected deck exported a plaintext
// template that still THUMBNAILED as locked (the preview veto fired correctly,
// which is what made it look protected).
//
// This rig reads SOURCE. slides/src/editor/editor.ts cannot be imported under
// node — extensionless bundler imports, DOM at module scope — and both rules
// are decisions about which function a call site reaches, which is exactly
// what source shows. The encryption itself is pinned by scripts/test-preview.ts
// and the splice contract by scripts/shell-gate.mjs.

import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const read = (rel: string) => readFileSync(join(root, rel), 'utf8')

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) {
    failures++
    console.error(`  ✗ ${msg}`)
  } else {
    console.log(`  ✓ ${msg}`)
  }
}

// --- reading the source -----------------------------------------------------

/**
 * Blank out comments and string bodies while keeping every offset, so brace
 * matching cannot be thrown by a `{` that lives inside a message, a comment or
 * a template. Offsets stay 1:1 with the original, which is what gets sliced.
 */
/** A call to the kernel copy table with the tier `re` names, in CODE: the tier
 *  is a string literal (which mask() blanks), so the match is taken on the raw
 *  body and must begin where the masked body still reads `projectForCopy(` —
 *  a comment or string quoting the call does not count. */
function tableCall(body: string, re: RegExp): boolean {
  const m = re.exec(body)
  return !!m && mask(body).startsWith('projectForCopy(', m.index)
}

function mask(src: string): string {
  const out = src.split('')
  const blank = (i: number) => { if (src[i] !== '\n') out[i] = ' ' }
  // template-literal nesting: `${ … }` drops back to code, and code inside it
  // may open another template
  const stack: string[] = []
  let i = 0
  while (i < src.length) {
    const c = src[i]
    const two = src.slice(i, i + 2)
    const inTemplate = stack[stack.length - 1] === '`'
    if (!stack.length && two === '//') {
      while (i < src.length && src[i] !== '\n') blank(i++)
      continue
    }
    if (!stack.length && two === '/*') {
      while (i < src.length && src.slice(i, i + 2) !== '*/') blank(i++)
      blank(i); blank(i + 1); i += 2
      continue
    }
    if (c === '\\' && stack.length) { blank(i); blank(i + 1); i += 2; continue }
    if (!stack.length && (c === '"' || c === "'" || c === '`')) { stack.push(c); i++; continue }
    if (stack.length && c === stack[stack.length - 1]) { stack.pop(); i++; continue }
    if (inTemplate && two === '${') { stack.push('}'); i += 2; continue }
    if (stack[stack.length - 1] === '}' && c === '}') { stack.pop(); i++; continue }
    if (stack.length) blank(i)
    i++
  }
  return out.join('')
}

/** Source of every function/method body in `src`, keyed by name. */
function bodies(src: string): Map<string, string> {
  const masked = mask(src)
  const found = new Map<string, string>()
  // class methods (two-space indent) and module-level functions
  const decl = /^(?:  (?:private |public |protected )?(?:static )?(?:async )?([A-Za-z_$][\w$]*)\s*\(|(?:export )?(?:async )?function ([A-Za-z_$][\w$]*)\s*\()/gm
  for (const m of masked.matchAll(decl)) {
    const name = m[1] ?? m[2]
    // Step over the parameter list first: `opts: { keepRoom?: boolean } = {}`
    // otherwise reads as the body, and the checks below then pass vacuously
    // against a two-word type literal.
    let p = m.index! + m[0].length - 1
    for (let depth = 0; p < masked.length; p++) {
      if (masked[p] === '(') depth++
      else if (masked[p] === ')' && --depth === 0) break
    }
    const open = masked.indexOf('{', p)
    if (open < 0) continue
    let depth = 0
    let i = open
    for (; i < masked.length; i++) {
      if (masked[i] === '{') depth++
      else if (masked[i] === '}' && --depth === 0) break
    }
    found.set(name, src.slice(open, i + 1))
  }
  return found
}

const EDITOR = 'slides/src/editor/editor.ts'
const editorSrc = read(EDITOR)
const editor = bodies(editorSrc)
const editorMasked = mask(editorSrc)

// The parse is load-bearing for every check below: a rename that makes it find
// nothing would turn this whole file green.
ok(editor.size > 40 && editor.has('copyDocJson') && editor.has('saveAsTemplate'),
  `parsed ${editor.size} function bodies out of ${EDITOR}`)

const body = (name: string): string => {
  const b = editor.get(name)
  if (b === undefined) { failures++; checks++; console.error(`  ✗ ${EDITOR} has no ${name}() — this rig cannot check it`) }
  return b ?? ''
}

// --- 1. the strip list is complete ------------------------------------------
//
// Derived from the MODEL, not typed out here: a new private field added to
// `collab` fails this until the stripper covers it.

console.log('\nthe strip list')

const collabBlock = (() => {
  const src = read('slides/src/model.ts')
  const start = src.indexOf('  collab?: {')
  const masked = mask(src)
  let depth = 0
  let i = masked.indexOf('{', start)
  const open = i
  for (; i < masked.length; i++) {
    if (masked[i] === '{') depth++
    else if (masked[i] === '}' && --depth === 0) break
  }
  return src.slice(open, i + 1)
})()

const fieldDecls = [...collabBlock.matchAll(/^ {4}([A-Za-z_$][\w$]*)\??:/gm)]
const collabFields = fieldDecls.map((m) => m[1])
// Private key material: anything ending in -Priv, the delegation keypair, and
// ANY field whose declared type carries a `priv` key inside it — the audience
// ticket store (`audience: { invite: { priv … }, key }`) is an object, matched
// neither -Priv nor 'invite', and rode into every keepRoom copy until security
// found it (2026-09-13): a reader could mint audience tickets the presenter
// never issued. Discovery by SHAPE so the next nested keypair is caught too.
// `key` and `room` are the read capability — a copy that must follow the live
// session keeps them, so they are only covered by the drop-the-block default.
const typeOf = (i: number) => collabBlock.slice(fieldDecls[i].index!, fieldDecls[i + 1]?.index ?? collabBlock.length)
const privateFields = collabFields.filter((f, i) => /Priv$/.test(f) || f === 'invite' || /\bpriv\??:/.test(typeOf(i)))

ok(collabFields.includes('key') && privateFields.length >= 4 && privateFields.includes('audience'),
  `model.ts declares ${collabFields.length} collab fields, ${privateFields.length} of them private (${privateFields.join(', ')})`)

// The stripper lives in slides/src/envelope.ts (shared by the editor's exports
// and window.bento's agent reads); the editor imports it.
const ENVELOPE = 'slides/src/envelope.ts'
const stripper = bodies(read(ENVELOPE)).get('stripCollabSecrets') ?? ''
ok(stripper.length > 0, `${ENVELOPE} defines stripCollabSecrets()`)
ok(/import \{[^}]*\bstripCollabSecrets\b[^}]*\} from '\.\.\/envelope'/.test(editorSrc),
  'editor.ts strips through the shared stripCollabSecrets (envelope.ts), not a copy of its own')
for (const f of privateFields) {
  ok(new RegExp(`delete doc\\.collab\\.${f}\\b`).test(stripper),
    `stripCollabSecrets drops ${f} from a copy that keeps the room`)
}
ok(/delete doc\.collab\b(?!\.)/.test(stripper),
  'stripCollabSecrets drops the whole block by default — the room key is a capability too')

// The other place a collab block can live: INSIDE an element. An embed's `doc`
// is another deck's JSON, and a deck's envelope carries its secrets. Nothing
// above walks elements, so this rig was blind to it. One rule at both
// boundaries (slides/src/envelope.ts): the shape gate applies it to pasted
// content on the way IN, stripCollabSecrets applies it to every copy on the
// way OUT — and both are RUN here, not grepped, so killing the behaviour while
// keeping the text goes red. (The gate itself needs a bundler to import; its
// call into the shared rule is pinned by name, and test-embed.ts runs it.)
{
  const { stripEnvelope, stripEmbeddedEnvelopes, EMBED_ENVELOPE } = await import('../slides/src/envelope.ts')
  const SECRETS = { ownerPriv: 'OWNER-PRIV', writerPriv: 'WRITER-PRIV', key: 'ROOM-KEY', room: 'ROOM-ID',
    invite: { pub: 'i', priv: 'INVITE-PRIV', role: 'writer', sig: 's' }, sync: { v: 2 } }
  const embedded = () => ({ title: 'inner deck', slides: [{ id: 'x' }], docId: 'INNER-DOCID', collab: JSON.parse(JSON.stringify(SECRETS)) })
  const leaks = (o: unknown) => ['OWNER-PRIV', 'WRITER-PRIV', 'INVITE-PRIV', 'ROOM-KEY', 'ROOM-ID', 'INNER-DOCID']
    .filter((needle) => JSON.stringify(o).includes(needle))

  ok(EMBED_ENVELOPE.includes('collab') && EMBED_ENVELOPE.includes('docId'), 'the envelope is collab + docId')
  const one = stripEnvelope(embedded())
  ok(leaks(one).length === 0 && (one as { title?: string }).title === 'inner deck',
    'stripEnvelope: content kept, all six secrets gone')
  const plain = { title: 'no envelope' }
  ok(stripEnvelope(plain) === plain, 'stripEnvelope: an object with no envelope is returned as-is')

  const deck = {
    format: 'bento/slides', version: 1, docId: 'outer', title: 'outer',
    slides: [
      { id: 's1', elements: [{ id: 'e1', type: 'embed', x: 0, y: 0, w: 1, h: 1, app: 'web', doc: embedded() }] },
      { id: 's2', elements: [{ id: 'e2', type: 'embed', x: 0, y: 0, w: 1, h: 1, app: 'x', doc: 'asset:v' }] },
    ],
    layouts: [{ id: 'l1', elements: [{ id: 'e3', type: 'embed', x: 0, y: 0, w: 1, h: 1, app: 'x', doc: embedded() }] }],
  }
  const n = stripEmbeddedEnvelopes(deck as never)
  ok(n === 2, `stripEmbeddedEnvelopes walks slides AND layouts (${n} stripped)`)
  ok(leaks(deck).length === 0, 'end to end: a deck carrying an embedded envelope exports none of its six secrets')
  ok((deck.slides[0].elements[0] as { doc: { title: string } }).doc.title === 'inner deck', 'and the embedded content survives')
  ok(deck.slides[1].elements[0].doc === 'asset:v', 'an asset-ref source is untouched')

  // both boundaries call the shared rule — the gate cannot be run here, so its
  // call is pinned by name; the export strip is pinned by name AND run above
  ok(/const embedDoc[^\n]*stripEnvelope\(/.test(read('slides/src/untrusted.ts')),
    'the shape gate (embedDoc) strips through the same rule')
  ok(/stripEmbeddedEnvelopes\(doc, opts\.hides\)/.test(stripper) && stripper.indexOf('stripEmbeddedEnvelopes') < stripper.indexOf('if (!doc.collab)'),
    'stripCollabSecrets walks embedded documents FIRST, with what this copy leaves out — before the early return for a copy with no collab of its own')
}

// --- 2. no export carries the session ---------------------------------------

console.log('\nexports')

// Everything that hands the document to somebody else. Named rather than
// discovered so that a DELETED strip and a deleted export do not look alike.
// The DROP-THE-WHOLE-BLOCK exports still strip. saveReaderCopy/saveEditorCopy
// moved to the kernel allowlist (slides/src/share.ts) — they delegate now and are
// guarded below, not here.
const EXPORTS = ['savePresentationPackage', 'saveAsTemplate', 'copyDocJson']
for (const name of EXPORTS) {
  ok(/stripCollabSecrets\(/.test(body(name)),
    `${name}() strips the session before the copy leaves`)
}

ok(!/writeText\(JSON\.stringify\(this\.store\.doc\)/.test(body('copyDocJson')),
  'copyDocJson() copies a stripped CLONE, never the live document')

// slides' reader/invite copies now come from the kernel allowlist via
// slides/src/share.ts (readerCopy/inviteCopy) — behaviour is run in
// scripts/test-slides-share.ts. The editor METHODS must DELEGATE to them and build
// no collab of their own: a re/introduced inline `clone.collab = { ...c }` or a
// keepRoom strip would be the bypass.
{
  const reader = mask(body('saveReaderCopy'))
  const inv = mask(body('saveEditorCopy'))
  ok(/\breaderCopy\(/.test(reader), 'saveReaderCopy() delegates to share.ts readerCopy()')
  ok(/\binviteCopy\(/.test(inv), 'saveEditorCopy() delegates to share.ts inviteCopy()')
  ok(!/\.collab\s*=\s*\{/.test(reader) && !/\.collab\s*=\s*\{/.test(inv),
    'neither editor method rebuilds collab inline — it comes only from the share helper')
  ok(!/stripCollabSecrets\(/.test(reader) && !/stripCollabSecrets\(/.test(inv),
    'neither uses the keepRoom stripper any more (the allowlist replaced it)')
}

// The audience copy (live broadcast) is the one export that does NOT go
// through stripCollabSecrets: it is built by the audience PROJECTION, which
// replaces the collab block outright (show key as collab.key, audience
// invite, no private halves) and also strips speaker notes and comments — the
// two fields no other export strips. It is invisible to the catch-all below
// (projectDoc clones internally), so it is pinned here by shape AND by running
// the projection on a deck that carries everything it must lose.
{
  const aud = body('saveAudienceCopy')
  ok(/\bprojectDoc\(this\.store\.doc,/.test(aud), 'saveAudienceCopy() builds the copy with projectDoc(this.store.doc, …)')
  ok(!/serializeAuto\(this\.store\.doc\)|writeUpdatedFileAs\([^)]*this\.store\.doc/.test(mask(aud)),
    'saveAudienceCopy() never hands the LIVE document to the sink')
  const { projectDoc, carriesHidden } = await import('../slides/src/audience.ts')
  const ROOM = 'ROOM-KEY-MUST-NOT-TRAVEL', PRIV = 'OWNER-PRIV-MUST-NOT-TRAVEL', NOTE = 'NOTES-MUST-NOT-TRAVEL'
  const deck = {
    format: 'bento/slides', version: 1, docId: 'd', title: 't', size: { width: 1, height: 1 },
    theme: { background: '#fff', color: '#000', accent: '#f00', fontFamily: 'x' },
    slides: [{ id: 's', background: '#fff', transition: 'fade', elements: [], notes: NOTE,
      comments: [{ id: 'c', author: 'a', text: NOTE, at: 'now' }] }],
    collab: { room: 'w1', key: ROOM, on: true, v: 2, owner: 'O', ownerPriv: PRIV, writerPriv: PRIV,
      invite: { pub: 'I', priv: PRIV, role: 'writer', sig: 'S' } },
  }
  const out = JSON.stringify(projectDoc(deck as never, { invite: { pub: 'A', priv: 'AP', role: 'audience', sig: 'S' }, key: 'SHOW' }).doc)
  ok(!out.includes(ROOM), 'an audience copy carries no room key')
  ok(!out.includes(PRIV), 'an audience copy carries no private half')
  ok(!out.includes(NOTE), 'an audience copy carries no speaker notes and no comments')
  ok(carriesHidden(JSON.parse(out)).length === 0, 'carriesHidden() agrees: nothing hidden travels')
}

// The catch-all: any method that clones the document and then hands it to an
// outbound sink is an export, named in the list above or not. saveAsNewDeck is
// the one clone that legitimately keeps a session — it mints a brand new one.
const SINK = /writeUpdatedFileAs?\(|clipboard\.writeText\(|downloadFile\(/
for (const [name, src] of editor) {
  if (!/JSON\.parse\(JSON\.stringify\(this\.store\.doc\)\)/.test(src) || !SINK.test(mask(src))) continue
  ok(/stripCollabSecrets\(|await mintCollab\(\)/.test(src),
    `${name}() clones the document and sends it — and settles its collab first`)
}

// The paste side of the JSON round-trip. Adopting the pasted block would wipe
// the user's own credentials (our copy sends none) or move the deck into a
// room that came from somewhere else.
// The identity is now kept by the document gate itself (restoregate.ts
// sanitizeDoc with `live` — docId, collab and readonly come from the open deck),
// which openReplaceJson invokes through parseDocInputReport; the gate's own rig
// (test-replace-json-gate.ts) RUNS that identity rule. Pinned here: the paste
// path hands the gate the open document.
const paste = body('openReplaceJson')
const pasteCode = mask(paste)
const gateAt = pasteCode.search(/parseDocInputReport\(\s*ta\.value\s*,\s*\{\s*live:\s*this\.store\.doc\s*\}\s*\)/)
ok(gateAt >= 0,
  'openReplaceJson() parses through the gate with { live: this.store.doc } — THIS document\'s collab, never the pasted one')
// …and settles it BEFORE the swap: replaceDoc's events reach the sync session
// synchronously, so a fix-up afterwards would already have re-attached the
// session to the pasted credentials. (Both indices must exist: a missing
// pattern returns -1, which is "before" everything and proved nothing.)
// Masked, because the comment above the code names both of them.
const swapAt = pasteCode.indexOf('replaceDoc(')
ok(gateAt >= 0 && swapAt >= 0 && gateAt < swapAt && !/loadDoc/.test(pasteCode),
  'openReplaceJson() decides the session before replaceDoc, not after')

// --- 3. no user-facing path writes plaintext --------------------------------

console.log('\npasswords')

// serializeFile has exactly one legitimate caller left in the app: the
// documented window.bento.serialize() tooling hook, which is synchronous by
// contract and never writes a file for a person.
//
// A CALL, not a definition: slides/src/save.ts shadows serializeFile with a
// wrapper (it prunes unreferenced assets before handing off to the kernel —
// #442), and `function serializeFile(` is that wrapper being declared, not
// the plain serializer being reached for. The wrapper's own call goes to the
// kernel under the alias `kernelSerializeFile`, which this pattern does not
// match — so a NEW call to the plain path anywhere in these files still fails
// here, which is the property this check exists for.
const callers = ['slides/src/editor/editor.ts', 'slides/src/main.ts', 'slides/src/save.ts', 'slides/src/autosave.ts', 'slides/src/present.ts']
  .filter((f) => /(?<!function )\bserializeFile\(/.test(mask(read(f))))
ok(callers.length === 1 && callers[0] === 'slides/src/main.ts',
  `serializeFile() is called from ${callers.join(', ') || 'nowhere'} — and only there`)
ok(/serialize:\s*\(\)\s*=>\s*\{[^}]*\bserializeFile\(store\.doc\)/.test(read('slides/src/main.ts')),
  'that one caller is window.bento.serialize(), the documented tooling hook')

ok(!/\bserializeFile\b/.test(editorMasked),
  'editor.ts does not even import serializeFile — every path in it writes a real file for a person')

for (const [name, src] of editor) {
  for (const call of mask(src).matchAll(/writeUpdatedFileAs?\(/g)) {
    const arg = src.slice(call.index! + call[0].length, call.index! + call[0].length + 22)
    ok(arg.startsWith('await serializeAuto('),
      `${name}() writes through serializeAuto — an active password reaches the file`)
  }
}

// ---------------------------------------------------------------------------
// EVERY APP, NOT JUST SLIDES.
//
// This rig was written when slides shipped the owner private key on the
// clipboard, and every path in it above is hardcoded to slides/. So when
// bento/spaces grew a "Copy document JSON" of its own it reintroduced the
// identical bug — `JSON.stringify(store.doc, null, 2)`, credentials included,
// under a note inviting the copy — and the rig that exists to prevent exactly
// this was structurally incapable of seeing it. Measured on the shipped build:
// ownerPriv, key and room all present in what reached the clipboard.
//
// A guard that covers one app of four is a guard against one app's mistakes.

console.log('\nclipboard exports, in every app that has one')

const CLIP_APPS = ['spaces', 'dash', 'type']
for (const app of CLIP_APPS) {
  for (const file of ['about.ts', 'main.ts', 'editor.ts']) {
    const rel = `${app}/src/${file}`
    let src: string
    try { src = read(rel) } catch { continue }
    const masked = mask(src)
    // any clipboard write that stringifies a document must go through a
    // stripper first. The shape is deliberately loose — it is looking for a
    // NEW leak, not enforcing one spelling.
    for (const m of masked.matchAll(/writeText\(([^)]*)/g)) {
      const arg = src.slice(m.index! + 'writeText('.length, m.index! + m[0].length + 60)
      if (!/JSON\.stringify/.test(arg)) continue
      ok(/docForExport|stripCollab|forExport|Export\(/.test(arg),
        `${rel}: a clipboard copy of the document goes through a stripper, not the raw doc`)
    }
  }
}

// …and the stripper, where it exists, must REMOVE rather than allow-list, so a
// private field added to CollabCreds later is covered without anyone acting.
for (const app of CLIP_APPS) {
  let src: string
  try { src = read(`${app}/src/model.ts`) } catch { continue }
  if (!/docForExport/.test(src)) continue
  const body = src.slice(src.indexOf('export function docForExport'))
  // A docForExport that delegates to the kernel's shared scrubber is checked
  // THROUGH it: the rule is how capabilities leave, not which file spells it.
  // A docForExport built by the kernel's COPY TABLE (projectForCopy, tier
  // 'copyJSON', over the app's field map) is checked by RUNNING it: that path
  // builds from empty, so "removing" is the wrong question — what must hold is
  // that the table drops the capability class for copyJSON, the app's map
  // classes collab as that class, and the projection really has no collab.
  const table = /projectForCopy\(doc, (\w+), 'copyJSON'\)/.exec(body.slice(0, 200))
  if (table) {
    const mapName = table[1]
    const from = new RegExp(`import \\{[^}]*\\b${mapName}\\b[^}]*\\} from '\\./([\\w-]+\\.ts)'`).exec(src)
    ok(!!from, `${app}/src/model.ts: docForExport's field map (${mapName}) is imported from the app`)
    const kernel = await import('../kernel/src/docfields.ts')
    const map = from ? (await import(`../${app}/src/${from[1]}`))[mapName] as Record<string, string> : {}
    ok(kernel.CLASS_RULES.capability.copyJSON === 'drop', `${app}: the kernel copy table DROPS the capability class from copyJSON`)
    ok(map.collab === 'capability', `${app}: the app's field map classes collab as capability`)
    const out = kernel.projectForCopy({ title: 't', collab: { room: 'r', key: 'K', ownerPriv: 'P' } }, map as never, 'copyJSON') as Record<string, unknown>
    ok(!('collab' in out) && !JSON.stringify(out).includes('ownerPriv'),
      `${app}/src/model.ts: docForExport (the copy table, copyJSON) carries no collab at all`)
    continue
  }
  const delegated = /withoutCaps\(/.test(body.slice(0, 160)) && /from '\.\.\/\.\.\/kernel\/src\/docfields\.ts'/.test(src)
  const stripper = delegated ? read('kernel/src/docfields.ts').slice(read('kernel/src/docfields.ts').indexOf('export function withoutCaps')) : body
  ok(/\.\.\.rest|delete .*collab|const \{ collab|delete out\[k\]/.test(stripper.slice(0, 400)),
    `${app}/src/model.ts: docForExport strips by REMOVING collab, not by listing fields to keep`)
  if (delegated) {
    ok(/CAP_FIELDS\s*=\s*\[[^\]]*'collab'/.test(read('kernel/src/docfields.ts')),
      `${app}: the kernel's CAP_FIELDS — the one shared list — names collab`)
  }
}

// EMBEDDED documents. bento/type's embed block carries a copy of another
// document; its sharing keys must neither come in (intake) nor go out (every
// path a document leaves by). Read from source, like the checks above.
{
  let model = '', embed = '', share = ''
  try { model = read('type/src/model.ts'); embed = read('type/src/embed.ts'); share = read('type/src/share.ts') } catch { /* no type */ }
  if (embed) {
    const fn = embed.slice(embed.indexOf('export function readArtifact'))
    ok(/return \{[^}]*doc:\s*embedSafe\(/.test(fn.slice(0, fn.indexOf('\n}') + 2)),
      'type/src/embed.ts: readArtifact keeps the source document only through embedSafe — embedded documents don\'t carry sharing keys in')
    // Judged inside docForExport's OWN body, with comments masked: a file-wide
    // match, or one that reads comments, would still pass
    // if the strip moved into a helper docForExport no longer called. The body
    // now projects through the kernel copy table too, so the strip is matched
    // as an expression rather than as the whole return statement.
    ok(/withoutEmbeddedCaps\(withoutCaps\(doc\)\)/.test(mask(exportedBody(model, 'docForExport'))),
      'type/src/model.ts: docForExport also strips embedded documents\' keys')
    ok(/const clone = \(doc: TypeDoc\): TypeDoc => withoutEmbeddedCaps\(/.test(share),
      'type/src/share.ts: every share copy is built from an embed-safe clone')
  }
}

// ---------------------------------------------------------------------------
// SHARE COPIES, in every app that can send one.
//
// The clipboard checks above are about a copy that must carry NO capability.
// An invite is the opposite case and the harder one: it has to carry SOME
// capability or it cannot join, so "did this path strip?" is not the question —
// the question is WHICH capability it kept.
//
// Measured on bento/spaces, 2026-08-22: "Invite someone…" was
// `invite: () => { void this.saveAs('copy') }`, and `saveAs` serializes
// `store.doc`. Everyone invited to a space therefore received `ownerPriv` —
// the root key of the room, which signs writes AND revocations — so an invited
// person could remove the person who invited them. The hint under the button
// read "Saves a copy that joins this session", which was true and was not the
// whole truth.
//
// What is checked here is the SHAPE of the call site: a share copy is written
// from a DERIVED document, never from the live one. The cryptographic proof
// that the derived document holds no owner key lives in
// scripts/test-spaces-invite.ts, which runs the real functions against real
// keys; this is the cheap check that stops a new button from routing around
// them.

console.log('\nshare copies')

/**
 * The body of a MODULE-LEVEL `export function NAME(…)`.
 *
 * `bodies()` above cannot be used here and the reason is worth recording: its
 * declaration pattern also matches any two-space-indented `name(` — which in a
 * class file is a method and in a module file is an ordinary CALL. share.ts
 * calls `stripCollabSecrets(out, …)` from inside two other functions, so the
 * map's last-wins would hand back a call site, and the checks below would then
 * pass or fail against the wrong text. Anchoring on `export function` is exact.
 */
function exportedBody(src: string, name: string): string {
  const masked = mask(src)
  const decl = new RegExp(`^export (?:async )?function ${name}\\s*\\(`, 'm')
  const m = decl.exec(masked)
  if (!m) return ''
  let p = m.index + m[0].length - 1
  for (let depth = 0; p < masked.length; p++) {
    if (masked[p] === '(') depth++
    else if (masked[p] === ')' && --depth === 0) break
  }
  const open = masked.indexOf('{', p)
  if (open < 0) return ''
  let depth = 0
  let i = open
  for (; i < masked.length; i++) {
    if (masked[i] === '{') depth++
    else if (masked[i] === '}' && --depth === 0) break
  }
  return src.slice(open, i + 1)
}

// spaces, type and slides mint copies through the kernel ALLOWLIST
// (collabForReader / collabForInvite) from a share.ts. Their builders are proven
// BEHAVIOURALLY in scripts/test-{spaces-invite,type-share,slides-share}.ts (bundled
// via esbuild / the ts hook, running the real functions); this rig runs under
// strip-only node and cannot import a file with a parameter property, so for each
// it keeps a SOURCE guard: the builders route through the kernel helpers and
// reintroduce neither the delete-stripper nor a spread-the-source bypass. (dash's
// builders live in sync/online.ts — its own guard is below. The cross-app sweep
// that no builder in ANY app bypasses the allowlist follows it.)
// dash joined 2026-10-20: its Share popover's whole-document copies live in
// dash/src/share.ts (behaviour: scripts/test-dash-share.ts); the collab-block
// builders in sync/online.ts keep their own guard below.
for (const app of ['spaces', 'type', 'slides', 'dash']) {
  const rel = `${app}/src/share.ts`
  const src = read(rel)
  ok(!/stripCollabSecrets/.test(src), `${rel}: the delete-based stripper is gone — the kernel allowlist replaces it`)
  const inviteFn = mask(exportedBody(src, 'inviteCopy'))
  const readerFn = mask(exportedBody(src, 'readerCopy'))
  // Routed directly, or through the kernel's COPY TABLE with the matching tier —
  // projectForCopy projects collab through collabForInvite / collabForReader
  // (CLASS_RULES.capability, pinned just below the loop).
  ok(/collabForInvite\(/.test(inviteFn) || tableCall(exportedBody(src, 'inviteCopy'), /projectForCopy\([^;]*'invite', \{ invite \}\)/),
    `${rel}: inviteCopy routes through collabForInvite`)
  ok(/collabForReader\(/.test(readerFn) || tableCall(exportedBody(src, 'readerCopy'), /projectForCopy\([^;]*'reader'\)/),
    `${rel}: readerCopy routes through collabForReader`)
  ok(/mintInvite\(/.test(inviteFn), `${rel}: inviteCopy still mints a SCOPED invite`)
  // the bypass: rebuilding collab by spreading ANY source expression (`{ ...c }`,
  // `{ ...doc.collab }`, `{ ...out.collab }`) instead of the kernel helper carries
  // every secret. The only spread allowed is of a collabFor* projection.
  ok(!/\{\s*\.\.\.(?!collabFor)/.test(inviteFn) && !/\{\s*\.\.\.(?!collabFor)/.test(readerFn),
    `${rel}: neither builder rebuilds collab by spreading the source — only a collabFor* projection`)
}

// A builder routed through the copy table is only as good as the table's
// capability cells: reader and invite must project through the allowlists.
{
  const { CLASS_RULES } = await import('../kernel/src/docfields.ts')
  const cap = CLASS_RULES.capability as Record<string, unknown>
  ok(JSON.stringify(cap.reader) === '{"allowlist":"reader"}' && JSON.stringify(cap.invite) === '{"allowlist":"invite"}',
    'kernel copy table: the reader and invite tiers project collab through the allowlists (collabForReader / collabForInvite)')
}

// type's call site: collab.ts must build every copy through share.ts.
{
  const collab = read('type/src/collab.ts')
  ok(/inviteCopy\(/.test(collab) && /readerCopy\(/.test(collab) && !/stripCollabSecrets/.test(collab),
    'type/src/collab.ts mints share copies only through share.ts')
}

// spaces' call site: the share button derives its document and writes through the
// encrypt-aware hook, never the ordinary save path. (Its share.ts source guard is
// in the loop above, alongside type.)
{
  const ed = read('spaces/src/editor.ts')
  const share = bodies(ed).get('shareCopy') ?? ''
  ok(!!share, 'spaces/src/editor.ts has a shareCopy()')
  ok(/inviteCopy\(|readerCopy\(/.test(share), 'spaces: the share button derives its document (inviteCopy/readerCopy)')
  ok(!/saveAs\(/.test(mask(share)), 'spaces: the share button does NOT reach the ordinary copy path')
  ok(/onShareCopy\?\.\(/.test(share), 'spaces: it writes through the share-copy hook')
  const main = read('spaces/src/main.ts')
  const hook = main.slice(main.indexOf('editor.onShareCopy'), main.indexOf('editor.onShareCopy') + 400)
  ok(/serializeAuto\(/.test(hook), 'spaces: onShareCopy writes through serializeAuto — a password reaches the copy')
  ok(!/keepHandle:\s*true/.test(hook), 'spaces: onShareCopy does not retain the file handle')
}

// dash: its save-a-copy builders live in sync/online.ts (not a share.ts), minted
// through the kernel allowlist now. SOURCE guard; the behaviour is in
// scripts/test-dash-share-dirty.ts. The old builders used a destructure-REST
// denylist ({ ownerPriv, ...rest }) that kept writerPriv and sync — the allowlist
// closes both, so the guard also rejects a return to that shape.
{
  const rel = 'dash/src/sync/online.ts'
  const src = read(rel)
  const readerFn = mask(exportedBody(src, 'readerCopy'))
  const inviteFn = mask(exportedBody(src, 'inviteCopy'))
  ok(/collabForReader\(/.test(readerFn), `${rel}: readerCopy routes through collabForReader`)
  ok(/collabForInvite\(/.test(inviteFn), `${rel}: inviteCopy routes through collabForInvite`)
  ok(/mintInvite\(/.test(inviteFn), `${rel}: inviteCopy mints a SCOPED invite`)
  ok(!/\{\s*\.\.\.(?!collabFor)/.test(readerFn) && !/\{\s*\.\.\.(?!collabFor)/.test(inviteFn),
    `${rel}: neither builder rebuilds collab by spreading the source — only a collabFor* projection`)
  ok(!/\.\.\.rest\b/.test(readerFn) && !/\.\.\.rest\b/.test(inviteFn),
    `${rel}: neither builder uses a destructure-rest denylist`)
  // Judge the RETURNS structurally (as the spread check judges spreads): every
  // return must be a collabFor* projection or null — so a non-owner early return
  // of the source block reds the guard EVEN WHEN ALIASED (`const c2 = collab;
  // return c2`), which a literal `return collab` match would miss.
  const badReturn = /\breturn\s+(?!null\b)(?![^\n;]*collabFor)[^\n;]/
  ok(!badReturn.test(readerFn) && !badReturn.test(inviteFn),
    `${rel}: every return is a collabFor* projection or null — never the source block, even aliased`)
}

// Cross-app sweep: every app now mints its share copies through the kernel
// allowlist, so assert as ONE family that NO builder in ANY app bypasses it — a
// new or regressed builder cannot quietly carry the room. Each must route through a
// collabFor* helper and spread no source. (The share.ts apps RETURN the doc clone
// `out`; dash returns the collab, so its early-return-of-source judge is in the
// dash block above.)
{
  const BUILDERS: ReadonlyArray<readonly [string, readonly string[]]> = [
    ['spaces/src/share.ts', ['readerCopy', 'inviteCopy']],
    ['type/src/share.ts', ['readerCopy', 'inviteCopy']],
    ['slides/src/share.ts', ['readerCopy', 'inviteCopy']],
    ['dash/src/sync/online.ts', ['readerCopy', 'inviteCopy']],
    ['dash/src/share.ts', ['readerCopy', 'inviteCopy']],
  ]
  let bypasses = 0
  for (const [rel, fns] of BUILDERS) {
    const src = read(rel)
    for (const fn of fns) {
      const b = mask(exportedBody(src, fn))
      const routed = /collabFor(Reader|Invite)\(/.test(b) || tableCall(exportedBody(src, fn), /projectForCopy\([^;]*'(reader|invite)'/)
      const spread = /\{\s*\.\.\.(?!collabFor)/.test(b)
      if (!b || !routed || spread) { bypasses++; console.log(`      (bypass: ${rel} ${fn})`) }
    }
  }
  ok(bypasses === 0,
    'no copy builder in any app bypasses the kernel allowlist — all route through collabFor* and spread no source')
}

// Embedded documents: a doc can EMBED another bento document inside it, and that
// inner document carries its own room keys. A reader/invite copy must strip the
// inner document's envelope or the copy leaks the inner room. This is the strip
// the slides extraction briefly lost; pin it by source so it can't be dropped
// again, across every app that embeds. (Reader + invite builders only.)
{
  // slides embeds (el.doc) and its builders clone through the embedded-document
  // strip — the behaviour is run in scripts/test-slides-share.ts.
  const s = read('slides/src/share.ts')
  const slidesStrips = /stripEmbeddedEnvelopes\(/.test(mask(s))
    && /\bcloneForShare\(/.test(mask(exportedBody(s, 'readerCopy')))
    && /\bcloneForShare\(/.test(mask(exportedBody(s, 'inviteCopy')))
  ok(slidesStrips, 'slides: reader and invite copies strip the embedded document (via cloneForShare)')

  // type ALSO embeds (type/src/embed.ts); #633 makes every share copy embed-safe by
  // cloning through withoutEmbeddedCaps, so a source embed (older file, pasted JSON)
  // is scrubbed, not only embed.ts's intake path. (Behaviour is run in
  // scripts/test-type-share.ts.)
  const ty = read('type/src/share.ts')
  ok(/withoutEmbeddedCaps\(/.test(mask(ty))
    && /\bclone\(/.test(mask(exportedBody(ty, 'readerCopy')))
    && /\bclone\(/.test(mask(exportedBody(ty, 'inviteCopy'))),
    'type: reader and invite copies scrub embedded documents (clone through withoutEmbeddedCaps, #633)')
}

// --- the OTHER half of the round trip: pasting one back in -------------------
//
// Stripping `collab` out of "Copy document JSON" is right, and it changed what
// the documented AI round trip does on the way BACK. Both directions were
// wrong; the strip turned the first from rare into routine.
//
//   · a STRIPPED paste — now the ordinary case — carried no credentials, so
//     replacing SILENTLY ENDED the live session. Measured before the fix:
//     sharing on / room `w-abc` before, sharing off / room gone after, nothing
//     on screen, peers still editing.
//   · a paste carrying SOMEBODY ELSE'S credentials silently JOINED their room.
//     Measured: `w-MINE` became `w-THEIRS`, the next edit went out under their
//     key, and they hold the owner key that can revoke.
//
// The rule is the one this file's own fix draws: a saved FILE carrying its own
// capability is the design, and pasted text is not a file. So the room belongs
// to the open workbook and the paste replaces content only. A dropped or opened
// workbook is unaffected and still adopts its own room.
{
  const about = readFileSync(new URL('../dash/src/about.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')

  ok(/const keep = \(store\.doc as \{ collab\?: unknown \}\)\.collab/.test(about),
    'the paste path reads the OPEN workbook’s credentials')
  ok(/collab: keep/.test(about),
    'and carries them onto the pasted document, so a stripped paste cannot end the session ' +
    'and a stranger’s paste cannot move it')
  ok(/replaceWorkbook\(hooks, merged\)/.test(about),
    'and it is the merged document that replaces, not the pasted one')

  // NOT in replaceWorkbook itself: "Duplicate as new workbook" goes through it
  // and mints fresh credentials deliberately. Folding the rule in there would
  // make a fork keep its ancestor's room — the opposite of what it is for.
  const dup = about.slice(about.indexOf('function replaceWorkbook'))
  ok(!/collab: keep/.test(dup),
    'and replaceWorkbook itself is untouched, so Duplicate-as-new-workbook still forks its identity')
}

// --- the OTHER button with that label -----------------------------------------
//
// dash has TWO "Copy document JSON" buttons. #338 fixed About's. This is the
// one on the REFUSAL surface — the screen shown when a file cannot be parsed —
// and it was missed by the fix and by this rig alike, because it copies the raw
// embedded block rather than a stringified document, so a check looking for a
// document reaching a clipboard cannot see it.
//
// It also PRINTS that block on screen, and an error screen is the thing people
// screenshot and paste into a chat window. A file whose `format` string is not
// `bento/dash` — a slides deck, a space — refuses here and is perfectly good
// JSON with live keys in it. (A newer VERSION does not refuse: format
// additivity means it opens. Checked rather than assumed.)
//
// Parse what parses, strip through the SAME `docForExport`, and when the block
// is not JSON at all leave it alone and SAY so — recovering somebody's data
// matters more than tidiness, and "Save an untouched copy" beside it is the
// byte-exact route regardless.
{
  const main = readFileSync(new URL('../dash/src/main.ts', import.meta.url), 'utf8')
    .replace(/\/\*[\s\S]*?\*\//g, '').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n')
  const gate = main.slice(main.indexOf('function refuse('), main.indexOf('function refuse(') + 3000)

  ok(/docForExport\(/.test(gate),
    'the refusal screen strips through docForExport — the same stripper, not a second one')
  ok(!/writeText\(raw\)/.test(gate),
    'and the clipboard no longer gets the raw block with the keys still in it')
  ok(/textContent = shown\./.test(gate),
    'and the block PRINTED on screen is the stripped one too — an error screen gets screenshotted')
  ok(/catch \{ return \{ text: raw, safe: false \} \}/.test(gate),
    'an unparseable block still yields its raw text, because recovering the data is what this screen is for')
  ok(/dx-gate-warn/.test(gate) && /take care where you paste this/.test(gate),
    'and in that case it says the keys could not be removed, rather than leaving it to be discovered')
  ok(/Save an untouched copy/.test(gate),
    'with the byte-exact route still offered beside it, which is why stripping here costs nothing')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
