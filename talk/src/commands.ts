// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Commands: one list for the keyboard, the ⌘K switcher and (later) the ?
// shortcut sheet. Modelled on slides/src/editor/commands.ts.
//
// Each command is declared ONCE: what it is called (a function, so it is said
// in the reader's language at the moment it is shown), its keys, when it
// applies and what it does. The keydown dispatch runs through this list, the
// switcher searches it, and a sheet of shortcuts can list it (`talkCommands`
// is exported for exactly that).
//
// The commands only CALL what already exists: the view's dialogs and the app's
// save, copies and live session, through `ViewActions` (view.ts `actions()`).
// Nothing here writes the talk by itself, and nothing here is in the file: the
// switcher's recent channels are the reader's, like the read marks.
//
// The rest of this module is pure (no DOM), so scripts/test-talk-palette.ts
// checks the ranking, the channel walk and the entries against these same
// functions: a channel, person or message is someone else's text, and here it
// is only ever data.

import { t } from './i18n.ts'
import { plain } from './md.ts'
import { people, search, filesOf, shownFileName, type TalkDoc, type Channel, type Message } from './model.ts'

// ───────────────────────────────────────────────────────────────── keys

/** ⌘ on a Mac, Ctrl elsewhere: how a key is drawn, not how it is matched. */
export const IS_MAC = typeof navigator !== 'undefined' && /Mac|iP(hone|ad|od)/.test(navigator.platform ?? '')

/**
 * A key is written as a spec: modifiers then the key, joined by `+`:
 * `Mod+K`, `Alt+ArrowDown`, `Alt+Shift+ArrowUp`, `Mod+Shift+F`. `Mod` is ⌘ or
 * Ctrl, either one, as view.ts's ⌘S already reads it. Every modifier the spec
 * does not name must be up, so Alt+Shift+↓ never also runs Alt+↓.
 */
export function keyMatches(spec: string, e: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey'>): boolean {
  const parts = spec.split('+')
  const key = parts.pop()!
  const want = new Set(parts)
  const mod = e.metaKey || e.ctrlKey
  if (want.has('Mod') !== mod) return false
  if (want.has('Alt') !== e.altKey) return false
  if (want.has('Shift') !== e.shiftKey) return false
  return key.length === 1 ? e.key.toLowerCase() === key.toLowerCase() : e.key === key
}

const ARROWS: Record<string, string> = { ArrowUp: '↑', ArrowDown: '↓', ArrowLeft: '←', ArrowRight: '→' }

/** A spec as a person reads it: `⌘K` / `⌥⇧↓` on a Mac, `Ctrl+K` / `Alt+Shift+↓` elsewhere. */
export function keyLabel(spec: string, mac = IS_MAC): string {
  const parts = spec.split('+')
  const key = parts.pop()!
  const shown = ARROWS[key] ?? (key.length === 1 ? key.toUpperCase() : key)
  if (mac) {
    const sym: Record<string, string> = { Mod: '⌘', Alt: '⌥', Shift: '⇧' }
    // the Mac order: ⌥ ⇧ ⌘, then the key
    const order = ['Alt', 'Shift', 'Mod'].filter((m) => parts.includes(m))
    return order.map((m) => sym[m]).join('') + shown
  }
  return [...parts.map((m) => (m === 'Mod' ? 'Ctrl' : m)), shown].join('+')
}

// ───────────────────────────────────────────────────────────────── commands

export interface Command {
  id: string
  /** said when shown, through t() */
  label: () => string
  /** key specs (see keyMatches): drawn beside it, and dispatched unless `elsewhere` */
  keys?: string[]
  /** the keys are answered by another handler (view.ts: ⌘S); listed, never dispatched here */
  elsewhere?: boolean
  /** offered and run only while this holds */
  enabled?: () => boolean
  /** not offered in the switcher (the switcher's own key) */
  hidden?: boolean
  run: () => void
}

/** What the commands may ask of the view and the app: view.ts `actions()`.
 *  Each is a function that already exists behind a button or a menu row. */
export interface ViewActions {
  host: {
    save(): void
    saveCopy(kind: 'copy' | 'invite'): void
    liveState(): string
    startLive(): void
    canInvite(): boolean
    reach(): string
    about(): void
    preferences(): void
  }
  shortcuts(): void
  newChannel(): void
  renameChannel(): void
  setTopic(): void
  openPins(): void
  pinCount(): number
  /** the Export as Markdown dialog */
  exportMarkdown(): void
  setName(): void
  muted(): boolean
  toggleMute(): void
  /** focus the search box, with `query` in it when given */
  search(query?: string): void
  /** open a channel (and close the phone's drawer) */
  openChannel(id: string): void
  /** open a channel and bring one of its messages into view */
  show(channelId: string, messageId: string): void
  status(text: string): void
}

/** What the commands need beyond the view: the talk, the theme, the switcher. */
export interface CommandHost {
  view: ViewActions
  readOnly(): boolean
  dark(): boolean
  toggleTheme(): void
  /** move to the next (1) or previous (-1) channel; `unread`: only those with something unread */
  step(dir: 1 | -1, unread: boolean): void
  openSwitcher(): void
}

/** Every command bento/talk has, in dispatch order. */
export function talkCommands(h: CommandHost): Command[] {
  const v = h.view
  const writes = (): boolean => !h.readOnly()
  return [
    { id: 'switcher', label: () => t('Jump to…'), keys: ['Mod+K'], hidden: true, run: () => h.openSwitcher() },
    { id: 'channel-next', label: () => t('Next channel'), keys: ['Alt+ArrowDown'], run: () => h.step(1, false) },
    { id: 'channel-previous', label: () => t('Previous channel'), keys: ['Alt+ArrowUp'], run: () => h.step(-1, false) },
    { id: 'channel-next-unread', label: () => t('Next unread channel'), keys: ['Alt+Shift+ArrowDown'], run: () => h.step(1, true) },
    { id: 'channel-previous-unread', label: () => t('Previous unread channel'), keys: ['Alt+Shift+ArrowUp'], run: () => h.step(-1, true) },
    { id: 'search', label: () => t('Search this talk'), keys: ['Mod+Shift+F'], run: () => v.search() },
    { id: 'save', label: () => t('Save'), keys: ['Mod+S'], elsewhere: true, run: () => v.host.save() },
    { id: 'channel-new', label: () => t('New channel'), enabled: writes, run: () => v.newChannel() },
    { id: 'channel-rename', label: () => t('Rename channel'), enabled: writes, run: () => v.renameChannel() },
    { id: 'channel-topic', label: () => t('Set the channel topic…'), enabled: writes, run: () => v.setTopic() },
    { id: 'channel-mute', label: () => (v.muted() ? t('Unmute this channel') : t('Mute this channel')), run: () => v.toggleMute() },
    { id: 'pins', label: () => t('Pinned messages'), enabled: () => v.pinCount() > 0, run: () => v.openPins() },
    { id: 'live-start', label: () => t('Start live session'), enabled: () => writes() && v.host.liveState() === 'off', run: () => v.host.startLive() },
    { id: 'copy-invite', label: () => (['alone', 'stopped'].includes(v.host.reach()) ? t('Go live and save an invite copy…') : t('Save an invite copy…')), enabled: () => v.host.canInvite(), run: () => v.host.saveCopy('invite') },
    { id: 'copy', label: () => t('Save a copy…'), run: () => v.host.saveCopy('copy') },
    { id: 'export-markdown', label: () => t('Export as Markdown…'), run: () => v.exportMarkdown() },
    { id: 'theme', label: () => (h.dark() ? t('Switch to the light theme') : t('Switch to the dark theme')), run: () => h.toggleTheme() },
    { id: 'name', label: () => t('Change your name…'), run: () => v.setName() },
    { id: 'preferences', label: () => t('Preferences'), keys: ['Mod+,'], run: () => v.host.preferences() },
    // answered by view.ts: `?` is a character in a field, and Shift+something on most keyboards
    { id: 'shortcuts', label: () => t('Keyboard shortcuts'), keys: ['?'], elsewhere: true, run: () => v.shortcuts() },
    { id: 'about', label: () => t('About bento/talk'), run: () => v.host.about() },
  ]
}

/** Run the first command this key press is for. Reports whether one ran. */
export function dispatch(cmds: Command[], e: KeyboardEvent): boolean {
  for (const c of cmds) {
    if (c.elsewhere || !c.keys?.some((k) => keyMatches(k, e))) continue
    if (c.enabled && !c.enabled()) continue
    e.preventDefault()
    c.run()
    return true
  }
  return false
}

// ───────────────────────────────────────────────────────────────── ranking

/**
 * How well `query` names `text`, in tiers: the whole text starts with it (4),
 * a word of it does (3), it is inside it (2), its letters are in it in order
 * (1). Within a tier a shorter text, an earlier word and a tighter run win.
 * -1: no match. Case and the leading #/@ of a name are ignored.
 */
export function matchScore(query: string, text: string): number {
  const q = query.trim().toLowerCase()
  const s = text.toLowerCase()
  if (!q) return 0
  const len = Math.min(s.length, 999) / 1000
  if (s.startsWith(q)) return 4 - len
  // a word start: after anything that is not a letter or a digit
  for (let i = s.indexOf(q, 1); i > 0; i = s.indexOf(q, i + 1)) {
    if (!/[\p{L}\p{N}]/u.test(s[i - 1])) return 3 - Math.min(i, 999) / 1000
  }
  const at = s.indexOf(q)
  if (at >= 0) return 2 - Math.min(at, 999) / 1000
  const want = q.replace(/\s+/g, '')
  let from = -1, gaps = 0
  for (const ch of want) {
    const i = s.indexOf(ch, from + 1)
    if (i < 0) return -1
    if (from >= 0) gaps += i - from - 1
    from = i
  }
  return 1 - Math.min(gaps + len, 999) / 1000
}

// ───────────────────────────────────────────────────────────────── channels

/** The channel `dir` steps from `current`, wrapping, among those `pick`
 *  accepts. Undefined when there is none other than `current`. */
export function stepChannel(doc: TalkDoc, current: string, dir: 1 | -1, pick: (c: Channel) => boolean = () => true): string | undefined {
  const n = doc.channels.length
  const at = doc.channels.findIndex((c) => c.id === current)
  // from nowhere (the open channel is gone), ↓ starts at the first, ↑ at the last
  const start = at >= 0 ? at : dir > 0 ? -1 : n
  for (let k = 1; k <= n; k++) {
    const c = doc.channels[((start + dir * k) % n + n) % n]
    if (c.id !== current && pick(c)) return c.id
  }
  return undefined
}

/** The newest message an author wrote, in any channel. */
export function latestBy(doc: TalkDoc, by: string): { channel: Channel; message: Message } | undefined {
  let best: { channel: Channel; message: Message } | undefined
  for (const channel of doc.channels) {
    for (const message of channel.messages) {
      if (message.by === by && (!best || message.at >= best.message.at)) best = { channel, message }
    }
  }
  return best
}

/** Every author's newest message, in one pass over the talk: the switcher
 *  asks this once per keystroke, so a talk with many people and many messages
 *  is walked once, not once per person. */
export function latestByAll(doc: TalkDoc): Map<string, { channel: Channel; message: Message }> {
  const out = new Map<string, { channel: Channel; message: Message }>()
  for (const channel of doc.channels) {
    for (const message of channel.messages) {
      if (!message.by) continue
      const best = out.get(message.by)
      if (!best || message.at >= best.message.at) out.set(message.by, { channel, message })
    }
  }
  return out
}

/** Keep the recent channels list: `id` first, at most `max`. */
export function touchRecent(list: readonly string[], id: string, max = 8): string[] {
  return [id, ...list.filter((x) => x !== id && typeof x === 'string')].slice(0, max)
}

// ───────────────────────────────────────────────────────────────── entries

/** What a switcher row does when chosen. */
export type Target =
  | { kind: 'channel'; channelId: string }
  | { kind: 'person'; by: string; channelId: string; messageId: string }
  | { kind: 'command'; id: string }
  | { kind: 'message'; channelId: string; messageId: string }
  | { kind: 'search'; query: string }

/** One row of the switcher. Every string in it may be a peer's: shown as text. */
export interface Entry {
  key: string
  target: Target
  label: string
  detail?: string
  /** unread count, and how many of those mention the reader */
  unread?: number
  mention?: number
  keys?: string[]
  score: number
}

export interface EntryInput {
  doc: TalkDoc
  query: string
  /** the channel open now */
  current: string
  /** this reader's recently opened channels, newest first */
  recent: readonly string[]
  /** the reader's own author id: they are not offered as a person */
  self: string
  commands: Command[]
  /** a channel's unread badge as the sidebar draws it (0 for a muted one) */
  badge?: (channelId: string) => { n: number; mention: number }
  /** how many message hits to offer (default 5) */
  messages?: number
}

const KIND_ORDER = { channel: 0, person: 1, command: 2, message: 3, search: 4 } as const

/** A message in a few words: its text, or the name of the file it carries. */
const gist = (m: Message, max: number): string => plain(m.text, max) || shownFileName(filesOf(m)[0]?.name).slice(0, max)

/**
 * The switcher's rows for `query`, best first.
 *
 * A leading `#` keeps channels only, `@` people only, `>` commands only.
 * Empty: channels, the recently opened first and the one open now last (so
 * ⌘K Enter goes back to where you were), then commands. Otherwise channels,
 * people and commands by matchScore (a tie goes channel, person, command),
 * then the newest message hits, then a row that runs the full search.
 */
export function paletteEntries(o: EntryInput): Entry[] {
  const raw = o.query.trim()
  const sigil = raw[0] === '#' || raw[0] === '@' || raw[0] === '>' ? raw[0] : ''
  const q = (sigil ? raw.slice(1) : raw).trim()
  const want = (k: 'channel' | 'person' | 'command'): boolean =>
    !sigil || (sigil === '#' && k === 'channel') || (sigil === '@' && k === 'person') || (sigil === '>' && k === 'command')
  const out: Array<Entry & { kind: keyof typeof KIND_ORDER; n: number }> = []
  let n = 0

  if (want('channel')) {
    const order = new Map<string, number>()
    if (!q) {
      o.recent.forEach((id, i) => { if (!order.has(id)) order.set(id, i) })
      order.set(o.current, 1e6)
    }
    for (const c of o.doc.channels) {
      const score = q ? matchScore(q, c.name) : 0
      if (score < 0) continue
      const b = o.badge?.(c.id)
      out.push({
        kind: 'channel', key: 'c:' + c.id, target: { kind: 'channel', channelId: c.id },
        label: c.name, detail: c.topic || undefined,
        unread: b?.n || undefined, mention: b?.mention || undefined,
        score, n: q ? n++ : (order.get(c.id) ?? 1000 + n++),
      })
    }
  }

  if (want('person') && (q || sigil === '@')) {
    const latest = latestByAll(o.doc)
    for (const [by, names] of people(o.doc)) {
      if (by === o.self) continue
      const score = q ? Math.max(...names.map((name) => matchScore(q, name))) : 0
      if (score < 0) continue
      const last = latest.get(by)
      if (!last) continue
      out.push({
        kind: 'person', key: 'p:' + by,
        target: { kind: 'person', by, channelId: last.channel.id, messageId: last.message.id },
        label: names.at(-1)!, detail: '#' + last.channel.name + ' · ' + gist(last.message, 60),
        // with no query, the most recently heard from first
        score, n: q ? n++ : -last.message.at,
      })
    }
  }

  if (want('command')) {
    for (const c of o.commands) {
      if (c.hidden || (c.enabled && !c.enabled())) continue
      const label = c.label()
      const score = q ? Math.max(matchScore(q, label), matchScore(q, c.id.replace(/-/g, ' ')) - 0.5) : 0
      if (score < 0) continue
      out.push({ kind: 'command', key: 'x:' + c.id, target: { kind: 'command', id: c.id }, label, keys: c.keys, score, n: n++ })
    }
  }

  out.sort((a, b) => b.score - a.score || KIND_ORDER[a.kind] - KIND_ORDER[b.kind] || a.n - b.n)

  if (!sigil && q) {
    for (const { channel, message } of search(o.doc, q, o.messages ?? 5)) {
      out.push({
        kind: 'message', key: 'm:' + message.id,
        target: { kind: 'message', channelId: channel.id, messageId: message.id },
        label: gist(message, 90), detail: (message.name || '?') + ' · #' + channel.name, score: 0, n: n++,
      })
    }
    out.push({ kind: 'search', key: 's:', target: { kind: 'search', query: q }, label: q, score: 0, n: n++ })
  }
  return out.map(({ kind: _k, n: _n, ...e }) => e)
}
