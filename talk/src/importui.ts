// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// *Import history…*: the file picker, the summary that asks before anything
// is added, the words for every refusal, and the badge an imported message
// wears. The reading itself is import.ts (pure, and the rig's).
//
// Everything shown here that came from the export (channel names) goes on
// screen with textContent, as everything a peer wrote does (view.ts).

import { t } from './i18n.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { MAX_TEXT, type Message } from './model.ts'
import type { Store } from './store.ts'
import { markRead } from './viewer.ts'
import {
  readHistory, applyImport, importedFrom, LIMITS, SOURCE_NAMES,
  type ImportError, type ImportPlan, type ImportSummary,
} from './import.ts'

export interface ImportHost {
  store: Store
  /** is a live session on? An import is refused while it is (see `refusal`) */
  live(): boolean
  status(text: string): void
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
const num = (n: number): string => n.toLocaleString()

/** Why this talk cannot import now, in words; null when it can.
 *
 *  LIVE: a whole history is one change, and a live session sends a change as
 *  one relay frame, which has a ceiling (about 1 MB). The kernel would refuse
 *  it and forget it for the others, so the copies would differ. Until the
 *  session can send a large change in parts, an import is for a talk that is
 *  not live. */
export function refusal(host: ImportHost): string | null {
  if (host.store.readOnly) return t('This copy cannot be changed, so it cannot import.')
  if (host.live()) return t('A live talk cannot import history yet: the whole history would have to reach everyone at once. Import into a talk that is not live.')
  return null
}

/** A refusal of the reader, in words. */
export function errorText(e: ImportError): string {
  const detail = e.detail ?? ''
  switch (e.code) {
    case 'empty': return t('That file is empty.')
    case 'json': return t('That export’s JSON could not be read ({detail}).', { detail })
    case 'zip': return t('That archive is damaged or is not a ZIP ({detail}).', { detail })
    case 'zip64': return t('That archive is in the ZIP64 format, which the import does not read. Unpack it and zip the export again.')
    case 'encrypted': return t('That archive is encrypted. Unpack it with its password and zip the export again.')
    case 'method': return t('That archive is compressed in a way the import does not read ({detail}).', { detail })
    case 'too-large': return t('That export is too large to import in one go.')
    case 'too-many-entries': return t('That archive holds too many files to be an export ({n}).', { n: detail })
    case 'nothing': return t('That export holds no messages.')
    default: return t('That file is not an export bento/talk can read: a Slack export (.zip), a DiscordChatExporter .json, a WhatsApp chat (.txt or .zip) or a Telegram result.json.')
  }
}

/** "12 channels, 3,402 messages from Slack" */
export function summaryLine(p: { from: ImportPlan['from']; channels: number; messages: number }): string {
  const vars = { channels: num(p.channels), messages: num(p.messages), source: SOURCE_NAMES[p.from] }
  if (p.channels === 1 && p.messages === 1) return t('1 channel, 1 message from {source}', vars)
  return p.channels === 1 ? t('1 channel, {messages} messages from {source}', vars) : t('{channels} channels, {messages} messages from {source}', vars)
}

/** "Imported 3,402 messages into 12 channels." — one message is one channel */
function importedLine(s: ImportSummary): string {
  const vars = { messages: num(s.messages), channels: num(s.channels) }
  if (s.messages === 1) return t('Imported 1 message into 1 channel.')
  return s.channels === 1 ? t('Imported {messages} messages into 1 channel.', vars) : t('Imported {messages} messages into {channels} channels.', vars)
}

/** What was left out, one sentence each. */
function droppedLines(p: ImportPlan): string[] {
  const d = p.dropped
  const out: string[] = []
  if (d.channels) out.push(t('{n} channels are over the limit of {max} and are left out.', { n: num(d.channels), max: num(LIMITS.channels) }))
  if (d.messages) out.push(t('{n} older messages are over the limit of {max} and are left out.', { n: num(d.messages), max: num(LIMITS.messages) }))
  if (d.truncated) out.push(t('{n} messages are longer than {max} characters and are cut.', { n: num(d.truncated), max: num(MAX_TEXT) }))
  if (d.untimed) out.push(t('{n} messages have no time or id the import can read and are left out.', { n: num(d.untimed) }))
  if (d.unsafe) out.push(t('{n} files in the archive have names that lead out of it and were ignored.', { n: num(d.unsafe) }))
  return out
}

function tell(text: string): void {
  const done = el('button', 'tk-btn tk-primary', t('Done'))
  done.type = 'button'
  const body = el('div', 'tk-form')
  body.appendChild(el('p', '', text))
  const d = createDialog({ title: t('Import history'), content: body, actions: [done] })
  done.onclick = () => d.close()
  d.open()
  done.focus()
}

/** Add a read export to the talk, in one change, and open its first channel. */
function commitPlan(store: Store, plan: ImportPlan): ImportSummary | null {
  let s: ImportSummary | null = null
  store.commit(() => {
    s = applyImport(store.doc, plan)
    // a history is not news: for the reader who imported it, it starts read
    for (const id of (s as ImportSummary).channelIds) markRead(store.doc, id)
  })
  const first = (s as ImportSummary | null)?.channelIds[0]
  if (first) store.openChannel(first)
  return s
}

/** The File menu's *Import history…*: pick, read, ask, add. */
export function openImport(host: ImportHost): void {
  const no = refusal(host)
  if (no) { tell(no); return }
  const input = el('input')
  input.type = 'file'
  input.accept = '.zip,.json,.txt,application/zip,application/json,text/plain'
  input.onchange = async () => {
    const file = input.files?.[0]
    if (!file) return
    if (file.size > LIMITS.archive) { tell(errorText({ code: 'too-large' })); return }
    host.status(t('Reading the export…'))
    // a file the browser cannot hold in memory is refused, not left hanging on "Reading…"
    const bytes = await file.arrayBuffer().then((b) => new Uint8Array(b), () => null)
    if (!bytes) { host.status(''); tell(errorText({ code: 'too-large' })); return }
    const res = await readHistory(bytes, file.name)
    host.status('')
    if (!res.ok) { tell(errorText(res.error)); return }
    confirmPlan(host, res.plan)
  }
  input.click()
}

function confirmPlan(host: ImportHost, plan: ImportPlan): void {
  const body = el('div', 'tk-form tk-import')
  body.appendChild(el('p', 'tk-import-sum', summaryLine({ from: plan.from, channels: plan.channels.length, messages: plan.messages })))
  // the names as the export gives them (cleaned and de-duplicated on import)
  const names = plan.channels.slice(0, 12).map((c) => c.name).join(', ') + (plan.channels.length > 12 ? ', …' : '')
  body.appendChild(el('p', 'tk-dim tk-import-names', names))
  body.appendChild(el('p', '', t('Each becomes a new channel in this talk. Nothing already here is changed.')))
  body.appendChild(el('p', 'tk-dim', t('Who wrote what is what the export says. Imported messages are marked “imported”, and files are listed by name only.')))
  for (const line of droppedLines(plan)) body.appendChild(el('p', 'tk-dim', line))
  body.appendChild(el('p', 'tk-dim', t('There is no undo: to take an import back, delete its channels.')))
  const cancel = el('button', 'tk-btn', t('Cancel'))
  cancel.type = 'button'
  const go = el('button', 'tk-btn tk-primary', t('Import'))
  go.type = 'button'
  const d = createDialog({ title: t('Import history'), content: body, actions: [cancel, go], dismissOnBackdrop: false })
  cancel.onclick = () => d.close()
  go.onclick = () => {
    d.close()
    // the talk may have gone live, or been locked, while the dialog was open
    const no = refusal(host)
    if (no) { tell(no); return }
    const s = commitPlan(host.store, plan)
    if (s) host.status(importedLine(s))
  }
  d.open()
  go.focus()
}

/** `window.bento.importHistory(bytes, name, { dryRun })`: read and, unless a
 *  dry run, add, with no dialog. Resolves to what was (or would be) added. */
export async function importHistory(host: ImportHost, bytes: Uint8Array, name = '', opts: { dryRun?: boolean } = {}): Promise<
  | { ok: true; from: string; channels: number; messages: number; people: number; dropped: ImportPlan['dropped']; channelIds: string[]; summary: string }
  | { ok: false; code: string; error: string }
> {
  if (!(bytes instanceof Uint8Array)) return { ok: false, code: 'bytes', error: 'importHistory(bytes, name): bytes must be a Uint8Array' }
  const no = opts.dryRun ? null : refusal(host)
  if (no) return { ok: false, code: host.store.readOnly ? 'readonly' : 'live', error: no }
  const res = await readHistory(bytes, name)
  if (!res.ok) return { ok: false, code: res.error.code, error: errorText(res.error) }
  const p = res.plan
  const line = summaryLine({ from: p.from, channels: p.channels.length, messages: p.messages })
  if (opts.dryRun) return { ok: true, from: p.from, channels: p.channels.length, messages: p.messages, people: p.people, dropped: p.dropped, channelIds: [], summary: line }
  const again = refusal(host) // the read is async: the talk may have changed state meanwhile
  if (again) return { ok: false, code: host.store.readOnly ? 'readonly' : 'live', error: again }
  const s = commitPlan(host.store, p)!
  return { ok: true, from: s.from, channels: s.channels, messages: s.messages, people: s.people, dropped: s.dropped, channelIds: s.channelIds, summary: line }
}

/** The badge on an imported message's name line, or null. */
export function importBadge(m: Message): HTMLElement | null {
  const from = importedFrom(m)
  if (!from) return null
  const b = el('span', 'tk-imported', t('imported'))
  b.title = t('Imported from {source}. The name and the time are what the export says.', { source: SOURCE_NAMES[from] })
  return b
}
