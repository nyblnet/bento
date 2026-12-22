// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Disappearing messages: when the rule runs, and what the reader sees of it.
//
// The rule itself is model.ts (`ttlOf`, `setTtl`, `expire`). This module runs
// it on the open talk at every moment a message could outlive its channel's
// ttl in something written or shown:
//
//   · on load, before the first paint (main.ts calls startDisappearing first);
//   · before every write: main.ts's `disarm()` precedes ⌘S, the quiet save,
//     every copy, the update download, serialize() and serializeAuto(), and
//     runs the sweep; read(), Copy talk JSON and the Markdown export run it too;
//   · after every change, local or remote, on the next task (while the session
//     applies a remote change it takes no local one): so a copy that kept an
//     expired message cannot bring it back by merging;
//   · once a minute while the talk is open;
//   · on the recovery snapshot this browser holds, when the talk is opened: it
//     is rewritten without what has expired (or removed), before it is offered;
//   · on a whole document swapped in (Replace from JSON, loadDoc, a recovered
//     snapshot), before the swap paints it.
//
// A writable copy deletes through store.commit, so the delete is an ordinary
// change the session sends. A copy that cannot write (a reading copy, a
// view-only copy) deletes in memory only: what it shows and any copy it saves
// are clean, and the writers' own deletes reach it as usual. A newer build's
// file (frozen) is left alone: this build may not understand its rule.
//
// THE CLOCK. A message's time is its sender's claim. One dated more than
// FUTURE_SLACK ahead of this reader's clock is judged by when this reader
// first saw it instead, kept in this browser by docId (never in the file), so
// a wrong or hostile clock cannot keep a message alive here.
//
// Everything a peer wrote (a name, a ttl) is put on screen with textContent.

import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t } from './i18n.ts'
import {
  adoptTtl, channelOf, danglingReacts, expire, expiring, fleeting, people, setTtl, ttlChange, ttlOf, DAY, FUTURE_SLACK, TTL_CHOICES,
  type Channel, type TalkDoc,
} from './model.ts'
import type { Store } from './store.ts'
import { authorId } from './viewer.ts'

const TIMER = '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="11" r="6.5" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M10 7.5V11l2.2 1.6M8 2.5h4" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>'

// ───────────────────────────────────────────────────────────── first sight

const seenKey = (docId: string): string => `bento-talk-seen-${docId}`

/** When this reader first saw each future-dated message of a ttl channel.
 *  Only those are kept, and only while they are in the talk. */
function seenOf(doc: TalkDoc, now: number): (id: string) => number | undefined {
  const raw = lsJson<Record<string, unknown>>(seenKey(doc.docId), {})
  const old = raw && typeof raw === 'object' ? raw : {}
  const next: Record<string, number> = {}
  let changed = false
  for (const ch of doc.channels) {
    for (const m of ch.messages) {
      if (!fleeting(doc, ch, m)) continue
      if (!(m.at > now + FUTURE_SLACK)) continue
      const was = Object.hasOwn(old, m.id) ? old[m.id] : undefined
      if (typeof was === 'number' && Number.isFinite(was)) next[m.id] = was
      else { next[m.id] = now; changed = true }
    }
  }
  if (changed || Object.keys(old).length !== Object.keys(next).length) lsSetJson(seenKey(doc.docId), next)
  return (id) => (Object.hasOwn(next, id) ? next[id] : undefined)
}

// ───────────────────────────────────────────────────────────── the sweep

export interface Sweeper {
  /** Apply the rule to the open talk now. Returns how many messages went. */
  sweep(): number
}

/**
 * A recovery snapshot of the open talk, on its way to being offered: it takes
 * the timers set since it was made, and loses what has expired. Returns how
 * many messages went; main.ts then rewrites the stored snapshot, which would
 * otherwise keep them in this browser.
 */
export function sweepRecovered(snap: TalkDoc, open: TalkDoc): number {
  const now = Date.now()
  adoptTtl(snap, open)
  return expire(snap, now, seenOf(snap, now))
}

/**
 * Start enforcing disappearing messages on the open talk. Sweeps at once.
 *
 * `gone` says a message is known to be deleted (sync/crdt.ts messageGone):
 * reactions made to a message while it expired elsewhere are dropped by it.
 */
export function startDisappearing(store: Store, opts: { frozen: boolean; gone?: (id: string) => boolean }): Sweeper {
  if (opts.frozen) return { sweep: () => 0 }
  const sweep = (): number => {
    const now = Date.now()
    const doc = store.doc
    const seen = seenOf(doc, now)
    const due = expiring(doc, now, seen).size > 0
    const stray = opts.gone ? danglingReacts(doc, opts.gone) : []
    if (!due && !stray.length) return 0
    let n = 0
    const run = (): void => {
      n = expire(store.doc, now, seen)
      for (const k of stray) delete store.doc.reacts?.[k]
    }
    if (store.readOnly) {
      // in memory only: this copy sends nothing
      run()
      store.emit('remote')
    } else store.commit(run)
    return n
  }
  sweep()
  // A whole document from outside the file (Replace from JSON, loadDoc, a
  // recovered snapshot) is swept BEFORE it is swapped in: the swap repaints at
  // once, and the next-task sweep would come after an expired message had
  // been drawn. Its deletes go out with the swap's own change.
  const replace = store.replaceDoc.bind(store)
  store.replaceDoc = (next: TalkDoc): void => {
    const now = Date.now()
    expire(next, now, seenOf(next, now))
    replace(next)
  }
  let queued = 0
  const later = (): void => {
    if (queued) return
    queued = window.setTimeout(() => { queued = 0; sweep() }, 0)
  }
  store.on('doc', later)
  store.on('remote', later)
  window.setInterval(sweep, 60_000)
  return { sweep }
}

// ───────────────────────────────────────────────────────────── words

/** A ttl in words: "7 days", "1 hour", "5 minutes". */
export function ttlWords(ms: number): string {
  const HOUR = DAY / 24
  if (ms % DAY === 0) { const n = ms / DAY; return n === 1 ? t('1 day') : t('{n} days', { n }) }
  if (ms % HOUR === 0) { const n = ms / HOUR; return n === 1 ? t('1 hour') : t('{n} hours', { n }) }
  return t('{n} minutes', { n: Math.max(1, Math.round(ms / 60_000)) })
}

const nameOf = (doc: TalkDoc, by: string | undefined): string => {
  if (by && by === authorId()) return t('You')
  const names = typeof by === 'string' && by ? people(doc).get(by) : undefined
  return names?.at(-1) || t('Someone')
}

// ───────────────────────────────────────────────────────────── the header badge

/** Paint the channel header's timer badge: shown while the channel's messages
 *  disappear; a writer presses it to change that. */
export function paintTtlBadge(badge: HTMLButtonElement, ch: Channel | undefined, store: Store): void {
  const ttl = ttlOf(ch)
  badge.hidden = !ttl
  if (!ttl || !ch) return
  const words = t('Messages disappear after {time}', { time: ttlWords(ttl) })
  const icon = document.createElement('span')
  icon.className = 'tk-ttl-icon'
  icon.innerHTML = TIMER // a constant
  const label = document.createElement('span')
  label.className = 'tk-ttl-word'
  label.textContent = ttlWords(ttl)
  badge.replaceChildren(icon, label)
  badge.title = words
  badge.setAttribute('aria-label', words)
  badge.disabled = store.readOnly
  badge.onclick = () => openTtl(store, ch.id)
}

// ───────────────────────────────────────────────────────────── the system line

const lines = new Map<string, { el: HTMLElement; sig: string }>()

/**
 * Put the line that says who last changed the channel's disappearing messages
 * into `want` (the list's nodes, in order), before the first message written
 * after the change. Derived from `ttlSet` (model.ts ttlChange); nothing is
 * stored for it. No line when the record does not describe the value in force.
 */
export function placeTtlLine(want: HTMLElement[], ch: Channel, doc: TalkDoc): void {
  const change = ttlChange(ch)
  if (!change) return
  const { ttl, at } = change
  const name = nameOf(doc, change.by)
  const text = ttl
    ? t('{name} turned on disappearing messages: {time}', { name, time: ttlWords(ttl) })
    : t('{name} turned off disappearing messages', { name })
  const sig = `${ch.id} ${text}`
  let line = lines.get(ch.id)
  if (!line || line.sig !== sig) {
    const el = document.createElement('div')
    el.className = 'tk-day tk-sys'
    el.setAttribute('role', 'note')
    const span = document.createElement('span')
    span.textContent = text
    el.append(span)
    line = { el, sig }
    lines.set(ch.id, line)
  }
  const times = new Map(ch.messages.map((m) => [m.id, m.at]))
  let i = want.findIndex((n) => {
    const id = n.classList.contains('tk-msg') ? n.dataset.id : undefined
    return id !== undefined && (times.get(id) ?? 0) > at
  })
  if (i < 0) i = want.length
  // before the day divider that heads that message, if there is one
  else if (i > 0 && want[i - 1].classList.contains('tk-day')) i--
  want.splice(i, 0, line.el)
}

// ───────────────────────────────────────────────────────────── the control

/** The dialog that sets a channel's disappearing messages. */
export function openTtl(store: Store, channelId: string): void {
  const ch = channelOf(store.doc, channelId)
  if (!ch || store.readOnly) return
  const body = document.createElement('div')
  body.className = 'tk-form tk-ttl-form'
  const intro = document.createElement('p')
  intro.textContent = t('Messages in #{name} are deleted for everyone once they are older than this: from the talk, from every copy saved after that, and from the Markdown export.', { name: ch.name })
  body.append(intro)
  const label = document.createElement('label')
  label.textContent = t('Delete messages after')
  const sel = document.createElement('select')
  sel.id = 'tkTtlPick'
  const current = ttlOf(ch)
  for (const v of TTL_CHOICES) {
    const o = document.createElement('option')
    o.value = String(v)
    o.textContent = v ? ttlWords(v) : t('Off')
    o.selected = v === current
    sel.append(o)
  }
  label.append(sel)
  body.append(label)
  const warn = document.createElement('p')
  warn.className = 'tk-gate-err'
  warn.setAttribute('role', 'status')
  body.append(warn)
  const limit = document.createElement('p')
  limit.className = 'tk-dim'
  limit.textContent = t('Everyone’s copy deletes them by its own clock. A copy opened by an older version of bento/talk keeps them until a newer one opens it.')
  body.append(limit)
  const kept = document.createElement('p')
  kept.className = 'tk-dim'
  kept.textContent = t('It cannot stop anyone keeping what they saw before then: a screenshot, copied text, an export, or a copy saved by an older version.')
  body.append(kept)

  const cancel = document.createElement('button')
  cancel.type = 'button'
  cancel.className = 'tk-btn'
  cancel.textContent = t('Cancel')
  const ok = document.createElement('button')
  ok.type = 'button'
  ok.className = 'tk-btn tk-primary'
  ok.textContent = t('Save')
  const d = createDialog({ title: t('Disappearing messages'), content: body, actions: [cancel, ok] })

  /** how many messages the chosen value would delete at once */
  const toll = (): number => {
    const v = Number(sel.value)
    const c = channelOf(store.doc, channelId)
    if (!v || !c) return 0
    // the rule itself (model.ts expiring), on the channel as it would be
    const what: TalkDoc = { ...store.doc, channels: store.doc.channels.map((x) => (x === c ? { ...c, ttl: v } : x)) }
    // forwards of its messages in other channels go too
    return [...expiring(what, Date.now(), seenOf(store.doc, Date.now())).values()].reduce((n, ids) => n + ids.length, 0)
  }
  const say = (): void => {
    const n = toll()
    warn.textContent = n ? t('{n} message(s) already older than that will be deleted now, for everyone.', { n }) : ''
    ok.className = n ? 'tk-btn tk-danger' : 'tk-btn tk-primary'
  }
  sel.onchange = say
  say()
  cancel.onclick = () => d.close()
  ok.onclick = () => {
    d.close()
    const v = Number(sel.value)
    if (v === ttlOf(channelOf(store.doc, channelId))) return
    store.commit(() => {
      if (setTtl(store.doc, channelId, v, authorId())) expire(store.doc)
    })
  }
  d.open()
  sel.focus()
}
