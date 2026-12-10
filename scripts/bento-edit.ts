#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Edit a saved bento/slides file outside Bento, the way Bento itself would.
//
//   node scripts/bento-edit.ts extract <deck.bento.html> > doc.json
//   (edit doc.json: any content, text included)
//   node scripts/bento-edit.ts apply <deck.bento.html> <doc.json> [--out <file>]
//
// A shared deck's file carries its live-sync state beside the document
// (`collab.sync`). Changing the document's text and leaving that state alone
// gives a file whose text and history disagree, and the history is what other
// copies merge. So `apply` opens the file with the sync engine under a FRESH
// actor id, turns the difference between the file's document and the edited
// one into engine edits (text as token edits, everything else as property
// writes), and writes the edited document and the advanced state together.
// Opening the result in Bento, or merging it with a live room, then keeps the
// edit, and opening it twice adds it once.
//
// What `apply` takes from the edited JSON: content. What it never takes: the
// file's identity and capabilities (docId, collab, readonly, template: the
// same list undo and version restore keep, kernel/src/docfields.ts FROM_LIVE).
//
// Refusals (exit 2, nothing written): an encrypted or sealed body; a file that
// is not bento/slides; a read-only copy; a text edit the file's history can't
// take (the file was already edited without this tool, so its text no longer
// matches its history); and a box whose text can't be changed outside Bento
// right now. Edit those boxes in Bento.

import { readFileSync, realpathSync, writeFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'
import { randomBytes } from 'node:crypto'
import { docText } from '../kernel/src/save.ts'
import { FROM_LIVE } from '../kernel/src/docfields.ts'
import { SyncState, SYNC_V } from '../slides/src/sync/crdt.ts'

const BLOCK_ID = ' id="bento-doc"'
const CLOSE = '</scr' + 'ipt>'

type Doc = Record<string, any>

export class EditRefused extends Error {}

/** Where the document block's body sits in the file, and its text. */
function block(html: string): { start: number; end: number; body: string } {
  const at = html.indexOf(BLOCK_ID)
  if (at < 0 || html.indexOf(BLOCK_ID, at + 1) >= 0) throw new EditRefused('the file has no single #bento-doc block')
  const start = html.indexOf('>', at + BLOCK_ID.length) + 1
  const end = html.indexOf(CLOSE, start)
  if (start <= 0 || end < 0) throw new EditRefused('the #bento-doc block is not closed')
  return { start, end, body: html.slice(start, end).trim() }
}

/** The file's document. Refuses anything this tool must not rewrite. */
export function readDoc(html: string): Doc {
  const { body } = block(html)
  let doc: Doc
  try { doc = JSON.parse(body) } catch { throw new EditRefused('the document block is not JSON') }
  if (doc && typeof doc === 'object' && ('ct' in doc || doc.format === 'bento/enc' || doc.enc)) throw new EditRefused('the body is encrypted or sealed; open it in Bento')
  if (!doc || doc.format !== 'bento/slides') throw new EditRefused(`not a bento/slides document (${JSON.stringify(doc?.format)})`)
  return doc
}

/** The document as an editor of it should see it: content only. The file's
 *  identity and capabilities (FROM_LIVE: docId, collab with its sharing keys
 *  and sync state, readonly, template) are left out; `apply` takes them from
 *  the file, never from the JSON, so an agent's context never holds the keys. */
export function extract(html: string): string {
  const doc = readDoc(html)
  for (const k of FROM_LIVE) delete doc[k]
  return JSON.stringify(doc, null, 2) + '\n'
}

const actorId = () => {
  // the app's own shape (session.ts tabActor): 8 base-36 characters
  const b = randomBytes(8)
  return Array.from(b, (x) => (x % 36).toString(36)).join('')
}

export interface ApplyResult { html: string; actor: string; ops: number; textEdits: number; synced: boolean }

/**
 * The file with `edited`'s content, and its sync state advanced by exactly the
 * engine edits that difference needs. `actor` is for rigs; leave it out.
 */
export function apply(html: string, edited: Doc, actor = actorId()): ApplyResult {
  const base = readDoc(html)
  if (base.readonly || base.collab?.role === 'reader') throw new EditRefused('a read-only copy; edit the original deck instead')
  const next: Doc = JSON.parse(JSON.stringify(edited))
  if (!next || next.format !== 'bento/slides' || !Array.isArray(next.slides)) throw new EditRefused('the edited JSON is not a bento/slides document')
  for (const k of FROM_LIVE) {
    if (base[k] !== undefined) next[k] = JSON.parse(JSON.stringify(base[k]))
    else delete next[k]
  }
  const sync = base.collab?.sync
  // the app's own test (session.ts restores collab.sync whatever collab.on
  // says): a sharing-off deck still carries the history it will merge with
  const synced = !!(sync && typeof sync === 'object' && sync.v === SYNC_V)
  let ops: any[] = []
  if (synced) {
    const st: any = SyncState.fromJSON(actor, JSON.parse(JSON.stringify(sync)))
    const before = JSON.parse(JSON.stringify(base))
    ops = st.diff(before, next, { text: true })
    for (const o of ops) {
      if (o.op === 'set' && o.k === 'html') {
        throw new EditRefused(`the text of ${String(o.el ?? o.sl).replace("\u001f", "/")} can't be applied here: the file's text no longer matches its history (edited without this tool?), or the box's type changed. Edit it in Bento.`)
      }
      if (o.op === 'txt') {
        const r = st.regs?.[`${o.el} html`] as [number, string] | undefined
        const loses = r && (o.sd[0] < r[0] || (o.sd[0] === r[0] && o.sd[1] < r[1]))
        if (loses) throw new EditRefused(`the text of ${String(o.el).replace("\u001f", "/")} can't be changed outside Bento right now. Edit it in Bento.`)
      }
    }
    next.collab.sync = st.toJSON()
  }
  next.modified = new Date().toISOString()
  const text = docText(next)
  const { start, end } = block(html)
  const out = html.slice(0, start) + '\n' + text.replace(/</g, '\\u003c').replace(/\u0000/g, '�') + '\n' + html.slice(end)
  return { html: out, actor, ops: ops.length, textEdits: ops.filter((o) => o.op === 'txt').length, synced }
}

/** Run as a command (not imported): node resolves the main module's real path for import.meta.url. */
const isMain = (() => { try { return !!process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href } catch { return false } })()
if (isMain) {
  const [cmd, file, json, ...rest] = process.argv.slice(2)
  try {
    if (cmd === 'extract' && file) process.stdout.write(extract(readFileSync(file, 'utf8')))
    else if (cmd === 'apply' && file && json) {
      const o = rest.indexOf('--out')
      const out = o >= 0 ? rest[o + 1] : file
      const r = apply(readFileSync(file, 'utf8'), JSON.parse(readFileSync(json, 'utf8')))
      writeFileSync(out, r.html)
      console.error(r.synced ? `wrote ${out}: ${r.ops} engine edits (${r.textEdits} to text) as ${r.actor}` : `wrote ${out} (the file has no sync state, so nothing to keep in step)`)
    } else {
      console.error('usage: bento-edit.ts extract <deck.bento.html>\n       bento-edit.ts apply <deck.bento.html> <doc.json> [--out <file>]')
      process.exit(64)
    }
  } catch (e) {
    if (e instanceof EditRefused) { console.error(`refused: ${e.message}`); process.exit(2) }
    throw e
  }
}
