// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The People panel, "Ana joined" / "Ana left", and the ✓ beside a name: who
// you are really talking to, said as honestly as this copy knows it.
//
//   - Each person here now: the name they typed (a claim, always text), the
//     role their MEMBER key proves in this session (owner / editor / viewer;
//     none when unproven, presence.ts provenRole), and what vouches for who
//     they are (vouch.ts: ✓ via <voucher>, ⚠ changed, revoked, not verified,
//     couldn't check, checking). A row opens to say why, in words.
//   - Joined / left, said once per real arrival and departure, never for who
//     was here on opening, never for this person's own other tabs, and only a
//     few at a time (presence.ts Announcer).
//   - A ✓ beside an author's name on a message row only while someone whose
//     identity is verified is here under that author, and only on messages
//     that came while they are (presence.ts rowTick). Never on history: who
//     wrote a message is a claim.
//
// Every name, role and word reaches the page through textContent.

import type { IdentityAgent } from '../../kernel/src/identity.ts'
import { t, locale } from './i18n.ts'
import type { Store } from './store.ts'
import type { TalkDoc } from './model.ts'
import { authorId, authorName } from './viewer.ts'
import { Announcer, LiveRows, provenRole, rowTick, type Role } from './presence.ts'
import { Vouches, vouchWords, shownName, type PeerIdentities } from './vouch.ts'
import { claimedName, type VouchState } from './vouchstate.ts'
import type { Peer } from '../../kernel/src/sync/session.ts'
import './people.css'

type LiveState = 'off' | 'connecting' | 'open' | 'closed'

/** What the panel reads from the live session (SyncSession). */
export interface PeopleSession extends PeerIdentities {
  peers(): Peer[]
  keyProven(actor: string, pub: string): boolean
  onPeers(fn: () => void): () => void
  /** the sync engine: who created each node (`births[key] = [lamport, actor]`) */
  state?: { births: Record<string, readonly [number, string]> }
}

export interface PeopleHost {
  session: PeopleSession | null
  store: Store
  liveState(): LiveState
  /** the identity agent to ask, or null (main.ts: always null, see vouch.ts) */
  agent: IdentityAgent | null
  /** repaint the panel and the rows (View.refreshLive) */
  repaint(): void
  /** the file arrived shared, so it joins the live session by itself on
   *  opening: whoever is in the room then was there, not arriving */
  joinsOnOpen: boolean
}

let host: PeopleHost | null = null
const vouches = new Vouches()
const liveRows = new LiveRows()
/** the rows opened to say why */
const opened = new Set<string>()
let announcer: Announcer | null = null
let lastLive: LiveState = 'off'
let firstOpen = true

/** the author id a peer says it writes under (talk's presence `sel[0]`): a claim */
const byOf = (p: Peer): string | undefined => (typeof p.sel?.[0] === 'string' ? p.sel[0] : undefined)
/** everyone here but this person's own other tabs, for what is SAID: the
 *  panel lists every copy, since an author id is a claim and a copy claiming
 *  ours must still be seen */
const others = (s: PeopleSession): Peer[] => s.peers().filter((p) => byOf(p) !== authorId())
const nameOf = (p: Peer): string => claimedName(p.name) || t('Someone')
const allIds = (doc: TalkDoc): string[] => doc.channels.flatMap((c) => c.messages.map((m) => m.id))

/** Wire the panel to the session. Call once, after the view exists. */
export function attachPeople(h: PeopleHost): void {
  host = h
  const s = h.session
  if (!s) return
  lastLive = h.liveState()
  announcer = new Announcer({ say: (kind, name) => toast(kind === 'joined' ? t('{name} joined', { name }) : t('{name} left', { name })) })
  const known = new Set<string>()
  const seen = (): void => {
    noteLive()
    const here = s.peers()
    const ids = new Set(here.map((p) => p.actor))
    for (const p of here) liveRows.arrived(p.actor, allIds(h.store.doc), Date.now())
    for (const a of [...known]) if (!ids.has(a)) { liveRows.left(a); known.delete(a) }
    for (const a of ids) known.add(a)
    announcer?.update(others(s).map((p) => ({ actor: p.actor, name: nameOf(p) })))
  }
  s.onPeers(seen)
  seen()
  // drawn before the session was known: draw it again with it
  h.repaint()
}

/**
 * The first time the live link opens in a file that joins by itself, whoever
 * is in the room was there: a quiet window, as on opening. Not when this
 * person pressed Start live session (nobody is there yet, so whoever comes,
 * comes), and not when the link comes back after a drop: the people it finds
 * were known, and PresenceToasts calls their return a flap, not an arrival.
 */
function noteLive(): void {
  if (!host) return
  const now = host.liveState()
  if (now === 'open' && lastLive !== 'open') {
    if (firstOpen && host.joinsOnOpen) announcer?.quiet()
    firstOpen = false
  }
  lastLive = now
}

// ─────────────────────────────────────────────────────── toasts

let toastEl: HTMLElement | null = null
let toastTimer = 0
const queue: string[] = []

/** One quiet line at the foot of the window, slides' toast. Text only. */
function toast(text: string): void {
  queue.push(text)
  if (!toastTimer) next()
}

function next(): void {
  const text = queue.shift()
  if (text === undefined) { toastEl?.classList.remove('show'); toastTimer = 0; return }
  if (!toastEl) {
    toastEl = document.createElement('div')
    toastEl.className = 'tk-presence-toast'
    toastEl.setAttribute('role', 'status')
    toastEl.setAttribute('aria-live', 'polite')
    document.body.appendChild(toastEl)
  }
  toastEl.textContent = text
  toastEl.classList.add('show')
  toastTimer = window.setTimeout(next, 2800)
}

// ─────────────────────────────────────────────────────── the panel

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
const initial = (name: string): string => ([...(name || '?').trim()][0] ?? '?').toUpperCase()
function hue(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h % 360
}

function roleWord(r: Role): string {
  return r === 'owner' ? t('owner') : r === 'editor' ? t('editor') : t('viewer')
}

/** What vouches for `actor` now; repaints when an answer arrives. */
function stateOf(actor: string): VouchState {
  return vouches.stateOf(actor, () => host?.repaint())
}

/** Paint the People list into `ul` (the sidebar's "Here now"). */
export function paintPeople(ul: HTMLElement, doc: TalkDoc): void {
  noteLive()
  const self = el('li', 'tk-person tk-person-self')
  // shown as every other name is: no tick, no bidi override reversing "(you)"
  const myName = claimedName(authorName()) || t('Guest')
  const av = el('span', 'tk-avatar', initial(myName))
  av.style.background = `hsl(${hue(authorId())} 45% 46%)`
  av.setAttribute('aria-hidden', 'true')
  self.append(av, el('span', 'tk-person-name', t('{name} (you)', { name: myName })))

  const s = host?.session ?? null
  const here = s ? s.peers() : []
  if (s) vouches.open(s, doc.docId, host!.agent, here.map((p) => p.actor), false)
  const rows = here.map((p) => personRow(p, doc, s!))
  if (!rows.length) {
    const state = host?.liveState() ?? 'off'
    const none = el('li', 'tk-person-none', !s ? t('Only you')
      : state === 'off' ? t('Only you. Start a live session to talk with others in real time.')
        : state === 'open' ? t('Only you so far. Others appear here when they open their copy.')
          : t('Only you — not connected right now.'))
    rows.push(none)
  }
  ul.replaceChildren(self, ...rows)
}

function personRow(p: Peer, doc: TalkDoc, s: PeopleSession): HTMLElement {
  const li = el('li', 'tk-person tk-person-peer' + (p.away ? ' away' : ''))
  li.dataset.actor = p.actor
  const claimed = nameOf(p)
  const state = stateOf(p.actor)
  const words = vouchWords(claimed, state, t, locale())
  const role = provenRole(p, doc.collab?.v, (a, k) => s.keyProven(a, k))

  const dot = el('span', 'tk-avatar', initial(claimed))
  // the colour a peer sends is theirs to choose: only a plain colour is drawn
  dot.style.background = /^#[0-9a-f]{3,8}$|^hsl\([\d.\s%,]+\)$|^rgb\([\d.\s%,]+\)$/i.test(p.color) ? p.color : `hsl(${hue(p.actor)} 45% 46%)`
  dot.setAttribute('aria-hidden', 'true')

  const btn = el('button', 'tk-person-btn')
  btn.type = 'button'
  const name = el('span', 'tk-person-name', shownName(claimed, state))
  name.dir = 'auto'
  const sub = el('span', 'tk-person-sub')
  if (role) {
    const b = el('span', 'tk-role', roleWord(role))
    b.dataset.role = role
    b.title = t('Their member key proves this role in this session.')
    sub.appendChild(b)
  }
  const mark = el('span', 'tk-vouch', words.label)
  mark.dataset.vouch = state.kind
  sub.appendChild(mark)
  for (const g of words.tags) {
    const tag = el('span', 'tk-vouch-tag', g.text)
    tag.dataset.tag = g.kind
    tag.title = g.tip
    sub.appendChild(tag)
  }
  const ch = doc.channels.find((c) => c.id === p.slide)
  if (ch) sub.appendChild(el('span', 'tk-person-where', '#' + ch.name))
  btn.append(name, sub)

  const why = [words.tip]
  if (!role) why.push(t('No role is shown: what they say about their role is not proven in this session.'))
  if (state.kind === 'verified' && state.name !== claimed) why.push(t('They typed the name “{claimed}”.', { claimed }))
  const tip = why.join('\n')
  btn.title = tip
  const open = opened.has(p.actor)
  btn.setAttribute('aria-expanded', open ? 'true' : 'false')
  btn.onclick = () => {
    if (opened.has(p.actor)) opened.delete(p.actor); else opened.add(p.actor)
    host?.repaint()
  }
  li.append(dot, btn)
  if (open) {
    const box = el('div', 'tk-person-why')
    for (const line of why) box.appendChild(el('p', '', line))
    li.appendChild(box)
  }
  return li
}

// ─────────────────────────────────────────────────────── the ✓ on rows

/**
 * Mark the authors of the message rows under `root` that may carry a ✓ now,
 * and unmark the rest. Rows are kept between paints, so this is idempotent.
 */
export function markAuthors(root: HTMLElement, doc: TalkDoc): void {
  const s = host?.session ?? null
  const peers = s ? s.peers().map((p) => ({ actor: p.actor, by: byOf(p) })) : []
  const rows = root.querySelectorAll<HTMLElement>('.tk-msg[data-id]')
  if (!peers.length) {
    for (const r of rows) r.querySelector(':scope .tk-meta > .tk-vouched')?.remove()
    return
  }
  const byId = new Map<string, { m: { id: string; by: string; at: number; edited?: unknown }; key: string }>()
  for (const c of doc.channels) for (const m of c.messages) byId.set(m.id, { m, key: `${c.id}\u001f${m.id}` })
  // who created a message: the actor of the op that inserted it (never `by`)
  const births = s?.state?.births
  const writerOf = (key: string): string | undefined => {
    const b = births ? Object.prototype.hasOwnProperty.call(births, key) ? births[key] : undefined : undefined
    return Array.isArray(b) && typeof b[1] === 'string' ? b[1] : undefined
  }
  for (const r of rows) {
    const meta = r.querySelector<HTMLElement>(':scope .tk-meta')
    if (!meta) continue
    meta.querySelector(':scope > .tk-vouched')?.remove()
    const hit = byId.get(r.dataset.id!)
    if (!hit) continue
    const tick = rowTick(hit.m, peers, stateOf, liveRows, writerOf(hit.key))
    if (!tick) continue
    const mark = el('span', 'tk-vouched', '✓')
    const tip = t('Someone verified as {name} by {via} is here now under this author, and their copy sent this message while they are here. Who wrote a message is otherwise a claim: earlier and edited messages carry no mark.', { name: tick.name, via: tick.via })
    mark.title = tip
    mark.setAttribute('aria-label', tip)
    meta.querySelector(':scope > .tk-name')?.after(mark)
  }
}
