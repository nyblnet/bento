// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The talk on screen: the bar, the channel list, the messages, the composer.
//
// ONE RULE ABOVE ALL: nothing a peer wrote is ever parsed as markup. A
// message's text goes through md.ts (text → a data tree) and is put on screen
// with `textContent`; names, channel names, topics and the title likewise.
// The only `innerHTML` in this file takes constant strings written in it (the
// icons, the bar's skeleton). scripts/test-talk-browser.mjs holds that with a
// message that tries.
//
// Painting is keyed by message id: a row whose content did not change is
// reused, so a long channel does not rebuild on every incoming message, and a
// row being edited is not torn out from under the person typing in it.

import { t } from './i18n.ts'
import { BAR_ICONS } from './icons.ts'
import { createMenu, type Menu } from '../../kernel/src/ui/menu.ts'
import '../../kernel/src/ui/menu.css'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import '../../kernel/src/ui/dialog.css'
import { parse, plain, type Block, type Inline } from './md.ts'
import {
  REACTIONS, channelOf, findMessage, post, editMessage, toggleReact, reactionIndex, reactionsOf, reactionsIn, messageIndex, addChannel,
  renameChannel, setTopic, deleteChannel, threadRoots, threadOf, people, mentionsOf, mentionIds,
  splitMentions, filesOf, fileRefusal, poolBytes, shownFileName, MAX_FILES, MAX_FILE_BYTES, MAX_POOL_BYTES,
  isArchived, unarchiveChannel, togglePin, isPinned, pinsOf, MAX_PINS, MAX_REACTIONS, timeOf, assetBytes, type TalkDoc, type Channel, type Message, type Author, type NewFile,
} from './model.ts'
import { download, fileList, fileStamp, readFile, sizeText, sweepFiles } from './files.ts'
import { holdFocus, keepDrawn, keepStop, restoreFocus, rove } from './focuskeep.ts'
import { paintSearchResults, wireSearchBox } from './searchview.ts'
import { followImages, noteEnd } from './atend.ts'
import { EmojiUi } from './emoji.ts'
import { createPoll, parsePollCommand, vote, MAX_POLL_OPTIONS, MAX_POLL_OPTION, type Poll } from './model.ts'
import { askPoll, labelPollButtons, pollButton, pollCard, pollSig, textIsQuestion } from './poll.ts'
import { openImport, importBadge } from './importui.ts'
import { Sidebar } from './sidebar.ts'
import { wireComposer, wireFormatKeys, relabelComposers, formatKeys } from './composer.ts'
import { labelVoice, wireVoice } from './voice.ts'
import { EYE, type Receipts } from './seenui.ts'
import type { Store } from './store.ts'
import { keyLabel, type Command, type ViewActions } from './commands.ts'
import { isReaderCopy } from './share.ts'
import { whileOpen } from './whileopen.ts'
import { goneNotice, type GoneAct } from './gone.ts'
import { Attention, wireJumps } from './attentionui.ts'
import { MessageUndo } from './undotoast.ts'
import { openTtl, paintTtlBadge, placeTtlLine } from './disappear.ts'
import {
  me, authorId, authorName, setAuthorName, markRead, unreadCount, mentionCount, readMark, rememberChannel,
  rememberedChannel, draft, setDraft, isMuted, setMuted, markAllRead,
} from './viewer.ts'
import { dayKey, dayLabel, clock, stamp, timeEl } from './when.ts'
import { Activity } from './activity-view.ts'
import { paintPeople, markAuthors } from './people.ts'
import { claimedName } from './vouchstate.ts'
import { channelRefs, commentOf, withComment } from './forward.ts'
import { FWD_ICON, appendChannelRuns, fwdCard, fwdView, openForward, wireChannelLinks, wireChannelPicker, type FwdView } from './forwardui.ts'

export type LiveState = 'off' | 'connecting' | 'open' | 'closed'
export type CopyKind = 'copy' | 'invite' | 'viewonly' | 'reading' | 'fresh'

export interface PeerInfo {
  actor: string; name: string; color: string; where: string; typing?: string; away?: boolean
  /** the author id this peer says it writes under: a claim, as `Message.by` is */
  by?: string
}

/** What the view asks of the app. The view owns no file, key or socket. */
export interface ViewHost {
  /** offline mode is on in this browser */
  offline(): boolean
  store: Store
  save(): void
  saveCopy(kind: CopyKind): void
  liveState(): LiveState
  startLive(): void
  stopLive(): void
  canInvite(): boolean
  /** Who gets what is written here, going by the file's own switch:
   *  'alone' nobody has shared it; 'stopped' it is off, and was shared once or
   *  may have been; 'offline' it is on, but this browser's offline mode keeps
   *  it from connecting; 'shared' everyone with a copy. */
  reach(): 'alone' | 'stopped' | 'offline' | 'shared'
  peers(): PeerInfo[]
  /** tell peers which channel this person is typing in (undefined = stopped) */
  typing(channelId: string | undefined): void
  nameChanged(): void
  copyJson(): void
  replaceFromJson(): void
  /** download the open channel, or the whole talk, as Markdown */
  exportMarkdown(scope: 'channel' | 'all'): void
  about(): void
  preferences(): void
  /** how this file is sealed: by a password the reader set ('on'), by
   *  something else ('sealed'), or not at all */
  passwordState(): 'none' | 'on' | 'sealed'
  setPassword(changing: boolean): void
  removePassword(): void
}

const ICON = {
  send: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 10l14-6-5 14-3-6-6-2z" fill="currentColor"/></svg>',
  plus: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M10 4v12M4 10h12" stroke="currentColor" stroke-width="2" stroke-linecap="round" fill="none"/></svg>',
  reply: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M8 5L3 10l5 5M3 10h9a5 5 0 015 5" stroke="currentColor" stroke-width="1.8" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  edit: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 16l1-4 8-8 3 3-8 8-4 1z" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linejoin="round"/></svg>',
  bin: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  smile: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><circle cx="10" cy="10" r="7" stroke="currentColor" stroke-width="1.6" fill="none"/><path d="M7 12c1.5 2 4.5 2 6 0" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round"/><circle cx="7.5" cy="8" r="1" fill="currentColor"/><circle cx="12.5" cy="8" r="1" fill="currentColor"/></svg>',
  clip: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M14.5 9.5l-5.2 5.2a3 3 0 01-4.3-4.3l6-6a2 2 0 012.9 2.9l-5.7 5.7a1 1 0 01-1.5-1.5l4.9-4.9" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M7 3h6l-1 5 3 3H5l3-3-1-5zM10 11v6" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  mute: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13L5 14zM8.5 17.5h3M3 3l14 14" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  bell: '<svg viewBox="0 0 20 20" width="14" height="14" aria-hidden="true"><path d="M5 14V9a5 5 0 0110 0v5l1.5 1.5h-13L5 14zM8.5 17.5h3" stroke="currentColor" stroke-width="1.6" fill="none" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  side: '<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true"><path d="M3 5h14M3 10h14M3 15h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
}

const BAR = `
  <header class="tk-bar">
    <button class="tk-btn tk-icon" id="tkSide" type="button"></button>
    <div class="tk-zone-doc" id="tkDoc">
      <input class="tk-title" id="tkTitle" spellcheck="false">
      <span class="tk-status" id="tkStatus" role="status"></span>
    </div>
    <div class="tk-right" id="tkRight">
      <div class="tk-split" id="tkSaveBox">
        <button class="tk-btn tk-save" id="tkSave" type="button"></button>
      </div>
      <div class="tk-app" id="tkApp" role="group">
        <button class="tk-btn tk-icon" id="tkKeys" type="button"></button>
        <button class="tk-btn tk-icon" id="tkPrefs" type="button"></button>
      </div>
    </div>
  </header>
  <div class="tk-banners" id="tkBanners"></div>
  <div class="tk-main">
    <nav class="tk-side" id="tkNav">
      <div class="tk-side-head"><span id="tkChHead"></span><button class="tk-btn tk-icon" id="tkAddCh" type="button"></button></div>
      <ul class="tk-channels" id="tkChannels"></ul>
      <div class="tk-side-head"><span id="tkPeopleHead"></span></div>
      <ul class="tk-people" id="tkPeople"></ul>
      <button class="tk-me" id="tkMe" type="button"></button>
    </nav>
    <section class="tk-chan">
      <header class="tk-chan-head">
        <h1 class="tk-chan-name" id="tkChName"></h1>
        <button class="tk-topic" id="tkTopic" type="button"></button>
        <button class="tk-btn tk-ttl" id="tkTtl" type="button" hidden></button>
        <button class="tk-btn tk-pins" id="tkPins" type="button" hidden></button>
        <button class="tk-btn tk-icon tk-mute" id="tkMute" type="button"></button>
        <input class="tk-search" id="tkSearch" type="search" spellcheck="false">
      </header>
      <div class="tk-scroll" id="tkScroll"><div class="tk-list" id="tkList" role="log" aria-live="polite"></div></div>
      <button class="tk-newpill" id="tkNew" type="button" hidden></button>
      <div class="tk-typing" id="tkTyping"></div>
      <div class="tk-gone-at" id="tkGoneAt"></div>
      <div class="tk-replying" id="tkReplying" hidden></div>
      <div class="tk-pending" id="tkPending" hidden></div>
      <p class="tk-reach" id="tkReach" hidden></p>
      <form class="tk-composer" id="tkComposer">
        <textarea id="tkInput" rows="1" spellcheck="true"></textarea>
        <button class="tk-btn tk-primary tk-icon" id="tkSend" type="submit"></button>
      </form>
    </section>
    <aside class="tk-thread" id="tkThread" hidden></aside>
  </div>`

/** The wordmark: the File menu's trigger, as slides' is. */
const MARK = `<svg viewBox="0 0 32 32" width="20" height="20" aria-hidden="true">
    <rect width="32" height="32" rx="7" fill="#16273E"/>
    <rect x="5" y="5" width="7" height="22" rx="2.5" fill="#5E7699"/>
    <rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/>
    <rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/>
  </svg><b class="tk-word">bento<span>/</span>talk</b>`

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** A stable colour for an author id — a hue, so both themes can use it. */
export function hueOf(id: string): number {
  let h = 0
  for (let i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) >>> 0
  return h % 360
}

/** Words for the screen: fixed, or said afresh each time they are asked for. */
export type Words = string | (() => string)
const say = (w: Words): string => (typeof w === 'function' ? w() : w)

const initial = (name: string): string => ([...(name || '?').trim()][0] ?? '?').toUpperCase()

/** How many of a channel's newest messages are painted at once. */
const WINDOW = 300

interface Row { el: HTMLElement; sig: string }

/** What a row is drawn with beyond the message itself. */
interface RowOpts {
  /** the names its `@Name` runs are highlighted for (its mentions' known names) */
  names: string[]
  /** a root with replies, in the channel: the line that opens its thread */
  thread?: { n: number; last: number }
  /** drawn in the thread pane */
  pane?: boolean
  /** leave the quote of the parent out (in the pane, a reply to the root) */
  noQuote?: boolean
  /** the message is pinned in its channel */
  pinned?: boolean
  /** this reader's own message, and they share read receipts: it offers "Seen by" */
  seen?: boolean
  /** the channel names its `#name` runs link to (forward.ts channelRefs) */
  chans?: string[]
  /** a forward: what its card is drawn from (forwardui.ts) */
  fwd?: FwdView
}

/** Put `want` into `list` in order, moving as few nodes as the change needs:
 *  a node that is moved loses its focus and its caret. */
function place(list: HTMLElement, want: HTMLElement[]): void {
  // What goes, goes FIRST. With an old node left standing in the way, every node
  // after it is inserted again: a node that is moved loses the focus and cuts a
  // composition off (an open edit box), and the browser loses the row it was
  // keeping in place for whoever is reading (scroll anchoring).
  const keep = new Set<Node>(want)
  const back = holdPlace(list, keep)
  for (const n of [...list.childNodes]) if (!keep.has(n)) n.remove()
  let at = list.firstChild
  for (const node of want) {
    if (node === at) { at = at.nextSibling; continue }
    list.insertBefore(node, at)
  }
  back()
}

/** The browser keeps the reader's place by a row on screen that stays. When every
 *  row on screen is about to be drawn again (replies that all quote the message
 *  just edited), there is none: then it is kept here, by the first one's id. */
function holdPlace(list: HTMLElement, keep: Set<Node>): () => void {
  const none = (): void => {}
  const rows = [...list.children] as HTMLElement[]
  if (rows.every((n) => keep.has(n))) return none
  const scroll = list.parentElement!
  const box = scroll.getBoundingClientRect()
  let id: string | undefined, top = 0
  for (const n of rows) {
    const r = n.getBoundingClientRect()
    if (r.bottom <= box.top) continue
    if (r.top >= box.bottom) break
    if (keep.has(n)) return none
    if (id === undefined && n.dataset.id) { id = n.dataset.id; top = r.top }
  }
  if (id === undefined) return none
  return () => {
    const n = ([...list.children] as HTMLElement[]).find((x) => x.dataset.id === id)
    if (n) scroll.scrollTop += n.getBoundingClientRect().top - top
  }
}

export class View {
  private host: ViewHost
  private store: Store
  private root: HTMLElement
  private $ = <T extends HTMLElement = HTMLElement>(id: string): T => this.root.querySelector<T>('#' + id)!
  private rows = new Map<string, Row>()
  private shown = WINDOW
  private replyTo: string | null = null
  private editing: string | null = null
  /** the row being edited is the thread pane's copy, not the channel's */
  private editingPane = false
  /** The root of the thread open in the pane. Viewer state, like the channel:
   *  never saved in the file. */
  private threadId: string | null = null
  private paneRows = new Map<string, Row>()
  /** the Activity inbox and All unreads (activity-view.ts) */
  private activity: Activity | null = null
  /** the people picked from the @ list while writing in a composer */
  private picks = new WeakMap<HTMLTextAreaElement, Author[]>()
  /** the open @ list */
  private at: { input: HTMLTextAreaElement; box: HTMLElement; items: Author[]; on: number } | null = null
  private peopleMemo: { rev: number; map: Map<string, string[]> } | null = null
  /** the files waiting in each composer, and where each composer lists them.
   *  The reader's, like a draft: in the talk only once the message is sent. */
  private pend = new Map<HTMLTextAreaElement, NewFile[]>()
  private pendBoxes = new Map<HTMLTextAreaElement, HTMLElement>()
  private query = ''
  /** the read mark as it was when this channel was opened: where "New" is drawn */
  private newFrom: string | undefined
  /** the wordmark's File menu, Save's caret, Share, and Help */
  private fileMenu: Menu
  private saveMenu: Menu
  private shareMenu: Menu
  private helpMenu: Menu
  private typingTimer = 0
  private pendingNew = 0
  /** one relabel function per banner on screen */
  private banners = new Set<() => void>()
  /** the tab title's count, the app badge, notifications (attentionui.ts) */
  private attention: Attention
  /** Read receipts (seenui.ts), set by main.ts once the view exists. */
  receipts: Receipts | null = null

  constructor(root: HTMLElement, host: ViewHost) {
    this.root = root
    this.host = host
    this.store = host.store
    root.classList.add('tk-root')
    root.innerHTML = BAR // constant markup, see the note at the top

    // a remembered channel, if it still exists
    const remembered = rememberedChannel(this.store.doc.docId)
    if (remembered && channelOf(this.store.doc, remembered)) this.store.channelId = remembered
    this.newFrom = readMark(this.store.doc, this.store.channelId)

    // THE BAR'S THREE KINDS, as slides has them (docs/DECISIONS.md
    // 2026-10-30): the wordmark opens the FILE menu (what acts on the talk:
    // export, the JSON round-trip, About); Save's caret holds only the ways to
    // SAVE; Share holds what goes to other people; and the corner cluster is
    // the APP (shortcuts, help, preferences), never the talk.
    this.fileMenu = createMenu('', '', { fill: () => this.fillFile() })
    this.fileMenu.trigger.id = 'tkMark'
    this.fileMenu.trigger.className = 'bkm-trigger tk-mark'
    this.fileMenu.trigger.innerHTML = MARK // a constant
    this.$('tkDoc').prepend(this.fileMenu.root)

    this.shareMenu = createMenu('', '', { alignEnd: true, menuClass: 'tk-share-pop', fill: () => this.fillShare() })
    this.shareMenu.trigger.id = 'tkLive'
    this.shareMenu.trigger.classList.add('tk-btn', 'tk-share')
    this.$('tkRight').prepend(this.shareMenu.root)

    this.saveMenu = createMenu('', '', { alignEnd: true, fill: () => this.fillSave() })
    this.saveMenu.trigger.id = 'tkSaveMore'
    this.saveMenu.trigger.classList.add('tk-btn', 'tk-save-caret')
    this.saveMenu.trigger.innerHTML = '<span class="tk-caret" aria-hidden="true">▾</span>'
    this.$('tkSaveBox').append(this.saveMenu.root)

    this.helpMenu = createMenu('', '', { alignEnd: true, fill: () => this.fillHelp() })
    this.helpMenu.trigger.id = 'tkHelp'
    this.helpMenu.trigger.classList.add('tk-btn', 'tk-icon')
    this.helpMenu.trigger.innerHTML = BAR_ICONS.helpCircle
    this.$('tkPrefs').before(this.helpMenu.root)

    this.wire()
    this.store.hold = () => !!this.parked || this.writing()
    this.store.on('doc', () => {
      // the open channel deleted here: a remote delete is clamped by the session
      if (this.store.clampChannel()) this.store.emit('view')
      else this.paint(this.justPosted())
    })
    this.store.on('remote', () => this.paint(false))
    this.store.on('view', () => this.onView())
    // never 'view', which opens the channel afresh: somebody may be writing in it
    this.store.on('name', () => this.paint(false))
    this.store.on('dirty', () => this.paintChrome())
    document.addEventListener('visibilitychange', () => { if (!document.hidden) this.maybeRead() })
    // what asks for the reader's attention (attentionui.ts): before the first paint
    this.attention = new Attention(this.store, {
      reading: () => this.atEnd() && !document.hidden,
      reveal: (channelId, id) => this.reveal(channelId, id),
      markAllRead: () => this.markAllRead(),
    })
    wireJumps({
      scroll: this.$('tkScroll'), list: this.$('tkList'), pill: this.$('tkNew'),
      toEnd: () => { this.scrollToEnd(); this.clearNewPill(); this.maybeRead() },
      dismissNew: () => { this.newFrom = channelOf(this.store.doc, this.store.channelId)?.messages.at(-1)?.id; this.paintList(false) },
    })
    this.activity = new Activity(root, {
      store: this.store,
      go: (channelId, id, thread) => {
        this.store.openChannel(channelId)
        if (this.query) { this.query = ''; this.$<HTMLInputElement>('tkSearch').value = ''; this.paintList(false) }
        this.jumpTo(id)
        if (thread) this.openThread(thread)
        this.maybeRead()
      },
      reread: () => { this.maybeRead(); this.paintChannels() },
      focus: () => this.focusInput(),
    })
    this.paint(true)
    this.scrollToEnd()
    this.maybeRead()
    if (!this.store.readOnly) this.$<HTMLTextAreaElement>('tkInput').focus()
  }

  // ───────────────────────────────────────────────────────────── chrome

  status(text: string): void {
    const s = this.$('tkStatus')
    s.textContent = text
    window.clearTimeout(Number(s.dataset.timer))
    if (text) s.dataset.timer = String(window.setTimeout(() => { s.textContent = '' }, 4000))
  }

  /** A banner's words given as a FUNCTION are said again when the reader
   *  changes language (relabel); a plain string stays as it was written. */
  banner(text: Words, action?: { label: Words; run: () => void }): HTMLElement {
    const b = el('div', 'tk-banner')
    const span = b.appendChild(el('span'))
    const a = action ? b.appendChild(el('button', 'tk-btn')) : null
    const x = b.appendChild(el('button', 'tk-btn tk-icon', '×'))
    const label = (): void => {
      span.textContent = say(text)
      if (a && action) a.textContent = say(action.label)
      x.title = t('Dismiss')
      x.setAttribute('aria-label', t('Dismiss'))
    }
    const gone = (): void => { this.banners.delete(label); b.remove() }
    if (a && action) {
      a.type = 'button'
      a.onclick = () => { action.run(); gone() }
    }
    x.type = 'button'
    x.onclick = gone
    label()
    this.banners.add(label)
    this.$('tkBanners').appendChild(b)
    return b
  }

  /**
   * The reader chose another language. paint() already re-says most labels;
   * this also redoes the ones that are set once: the ⋯ trigger's tip and the
   * rows it last opened with, the banners, the reply bar, the new-messages
   * pill, and the message rows (their tips and "(edited)" are built with the
   * row and kept while it is unchanged).
   */
  relabel(): void {
    // a shut menu still holds the rows it last opened with, in the old
    // language: drop them (each is filled afresh when it opens)
    for (const m of [this.fileMenu, this.saveMenu, this.shareMenu, this.helpMenu]) { m.close(); m.menu.replaceChildren() }
    for (const label of this.banners) label()
    // the thread pane's rows are built once too, and kept while unchanged; a row
    // being edited is kept, with what is written in it
    this.clearRows(this.rows)
    this.clearRows(this.paneRows)
    if (this.replyTo) this.setReply(this.replyTo, false)
    relabelComposers()
    for (const input of this.pendBoxes.keys()) this.paintPending(input)
    this.paint(false)
    if (!this.$('tkNew').hidden) this.$('tkNew').textContent = t('{n} new ↓', { n: this.pendingNew })
    this.undoBar?.relabel()
  }

  private clearRows(rows: Map<string, Row>): void {
    for (const [id, r] of [...rows]) if (id !== this.editing || !r.el.querySelector('.tk-editbox')) rows.delete(id)
  }

  /** Repaint everything that depends on who is here or how the link is. */
  /** what the Share menu was last filled for */
  private shared = ''
  private shareSig(): string { return JSON.stringify([this.host.liveState(), this.host.reach(), this.host.offline(), this.host.canInvite()]) }
  refreshLive(): void {
    // left open while the link changes, or while sharing is stopped in another
    // tab: it says what holds now, the focus on the same row if it is still there
    if (this.shareMenu.isOpen && this.shared !== this.shareSig()) {
      const box = this.shareMenu.menu, on = box.contains(document.activeElement) ? document.activeElement!.textContent : null
      box.replaceChildren()
      this.fillShare()
      if (on !== null) ([...box.querySelectorAll<HTMLElement>('.bkm-item')].find((b) => b.textContent === on) ?? this.shareMenu.trigger).focus()
    }
    this.paintAll()
  }
  private paintAll(): void { this.paintChrome(); this.paintPeople(); this.paintTyping() }

  private wire(): void {
    const side = this.$('tkSide')
    side.innerHTML = ICON.side
    side.setAttribute('aria-controls', 'tkNav')
    side.setAttribute('aria-expanded', 'false')
    // (the sidebar's own modules shut the drawer by its class)
    new MutationObserver(() => {
      const open = this.root.classList.contains('tk-side-open')
      if (!open && side.getAttribute('aria-expanded') === 'true' && this.$('tkNav').contains(document.activeElement)) side.focus()
      side.setAttribute('aria-expanded', String(open))
    })
      .observe(this.root, { attributes: true, attributeFilter: ['class'] })
    side.onclick = () => this.setDrawer(!this.root.classList.contains('tk-side-open'))
    // On a phone the channel list is a drawer over the talk: a tap anywhere
    // outside it, or Esc, puts it away again
    document.addEventListener('pointerdown', (e) => {
      if (!this.root.classList.contains('tk-side-open')) return
      const on = e.target as Element
      if (on.closest?.('.bkd-overlay')) return // a dialog opened from it
      if (this.$('tkNav').contains(on) || side.contains(on)) return
      this.setDrawer(false)
    })
    // the bar's height, for the menus a phone hangs from it (styles.css)
    const bar = this.root.querySelector<HTMLElement>('.tk-bar')!
    const publish = (): void => { this.root.style.setProperty('--tk-bar-bottom', `${Math.round(bar.getBoundingClientRect().bottom)}px`) }
    new ResizeObserver(publish).observe(bar)
    publish()

    const save = this.$('tkSave')
    save.onclick = () => this.host.save()
    this.$('tkKeys').innerHTML = BAR_ICONS.keyboard
    this.$('tkKeys').onclick = () => this.openShortcuts()
    this.$('tkPrefs').innerHTML = BAR_ICONS.settings
    this.$('tkPrefs').onclick = () => this.host.preferences()

    const title = this.$<HTMLInputElement>('tkTitle')
    title.onchange = () => {
      const v = title.value.trim().slice(0, 120)
      if (v && v !== this.store.doc.title) this.store.commit(() => { this.store.doc.title = v })
      else title.value = this.store.doc.title
    }
    title.onkeydown = (e) => { if (e.key === 'Enter') title.blur() }

    const add = this.$('tkAddCh')
    add.innerHTML = ICON.plus
    add.onclick = () => this.askChannelName()

    this.$('tkMe').onclick = () => this.askName()
    this.$('tkTopic').onclick = () => this.askTopic()
    this.$('tkPins').onclick = () => this.openPins()
    this.$('tkMute').onclick = () => {
      const { docId } = this.store.doc
      setMuted(docId, this.store.channelId, !isMuted(docId, this.store.channelId))
      this.paintList(false)
      this.paintChannels()
    }
    this.$('tkChName').ondblclick = () => this.askRename()

    const searchBox = this.$<HTMLInputElement>('tkSearch')
    searchBox.oninput = () => { this.query = searchBox.value; this.paintList(false) }
    searchBox.onkeydown = (e) => { if (e.key === 'Escape') { searchBox.value = ''; this.query = ''; this.paintList(false); this.focusInput() } }

    const scroll = this.$('tkScroll')
    followImages(scroll)
    this.wireRove(this.$('tkList'))
    scroll.addEventListener('scroll', () => { if (this.atEnd()) { this.clearNewPill(); this.maybeRead() } }, { passive: true })
    this.$('tkNew').onclick = () => { this.scrollToEnd(); this.clearNewPill(); this.maybeRead() }

    const input = this.$<HTMLTextAreaElement>('tkInput')
    const form = this.$<HTMLFormElement>('tkComposer')
    this.$('tkSend').innerHTML = ICON.send
    form.onsubmit = (e) => { e.preventDefault(); this.send() }
    input.onkeydown = (e) => {
      if (this.atKey(e) || this.emo.key(e)) return
      if (this.parked) return // Enter is a new line there: there is nowhere to send to
      // Enter sends, Shift+Enter breaks the line. Not while an IME is composing:
      // that Enter belongs to the candidate window.
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.send() }
      else if (e.key === 'Escape' && this.replyTo) { this.setReply(null) }
      else if (e.key === 'ArrowUp' && !input.value) { this.editLastOwn(); e.preventDefault() }
    }
    input.oninput = () => {
      this.grow(input)
      setDraft(this.store.doc.docId, this.store.channelId, input.value)
      this.noteTyping(!!input.value)
      this.atInput(input)
      this.emo.input(input)
      if (this.parked) this.paintGone()
    }
    input.onblur = () => { this.atClose(); this.emo.acClose() }
    input.value = draft(this.store.doc.docId, this.store.channelId)
    this.grow(input)
    this.wireAttach(form, input, this.$('tkPending'), 'tk')
    this.emo.composerButton(form, input, 'tk')
    this.$('tkClip').after(pollButton(() => {
      const id = this.store.channelId // the one it is for, whatever happens meanwhile
      askPoll((poll) => this.sendPoll(poll), () => {
        const ch = channelOf(this.store.doc, id)
        return !ch ? t('This channel was deleted.') : isArchived(ch) || id !== this.store.channelId ? t('This channel was archived.') : ''
      })
    }))
    wireComposer(form, input) // formatting: toolbar, keys, help (composer.ts)
    // `#` offers the channels; a `#name` link opens one (forwardui.ts)
    wireChannelPicker(input, () => this.store.doc, () => this.store.readOnly)
    wireChannelLinks(this.root, (id) => this.store.openChannel(id), () => this.store.doc)
    // A file dropped BESIDE a composer must not replace this tab with the
    // file: the browser's default for a drop is to navigate to it.
    for (const ev of ['dragover', 'drop']) {
      document.addEventListener(ev, (e) => { if ((e as DragEvent).dataTransfer?.types.includes('Files')) e.preventDefault() })
    }

    this.buildThread()
    wireSearchBox(searchBox)

    // Esc in an open menu is the menu's, and it has shut it by the time it gets here
    let inMenu = false
    document.addEventListener('keydown', () => { inMenu = !!document.querySelector('.bkm-open') }, true)
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && inMenu) return
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.key.toLowerCase() === 's') { e.preventDefault(); this.host.save() }
      else if (mod && e.key.toLowerCase() === 'k') { e.preventDefault(); searchBox.focus(); searchBox.select() }
      // ? is the shortcut sheet, as in slides — but only outside a field,
      // where it is a character someone is typing
      else if (e.key === '?' && !mod && !(e.target as HTMLElement | null)?.closest?.('input, textarea, select, [contenteditable]')
        && !document.querySelector('.bkd-overlay')) { e.preventDefault(); this.openShortcuts() }
      else if (e.key === 'Escape' && this.root.classList.contains('tk-side-open') && !e.defaultPrevented) {
        e.preventDefault()
        this.setDrawer(false)
        this.$('tkSide').focus()
      }
      // Esc closes the thread, unless it was pressed in a field outside the
      // pane (the search box, the channel's composer: it means something there)
      else if (e.key === 'Escape' && this.threadId && !e.defaultPrevented) {
        const on = e.target as HTMLElement | null
        const field = !!on?.closest?.('input, textarea')
        if (!field || this.$('tkThread').contains(on)) {
          e.preventDefault()
          this.closeThread()
          // no composer took the focus (a copy that cannot write, an archived channel)
          if (!document.activeElement || document.activeElement === document.body || this.$('tkThread').contains(document.activeElement)) this.focusList()
        }
      }
    })
  }

  /** Open or shut the phone's channel drawer. */
  private setDrawer(open: boolean): void {
    this.root.classList.toggle('tk-side-open', open)
  }

  /** The arrows walk a list's messages; Esc goes from a control to its message,
   *  and from there back to the composer. */
  private wireRove(list: HTMLElement): void {
    list.addEventListener('keydown', (e) => {
      const on = e.target as HTMLElement
      if (e.metaKey || e.ctrlKey || e.altKey) return
      if (!on.classList?.contains('tk-msg')) {
        // Esc on one of a message's controls: its open reactions shut first, then
        // to the message. (The box it is edited in, and its open ⋯ menu, have an Esc
        // of their own.)
        const row = on.closest?.<HTMLElement>('.tk-msg')
        if (e.key !== 'Escape' || e.defaultPrevented || !row || on.closest('.tk-editbox, .bkm-open')) return
        e.preventDefault()
        const picker = row.querySelector('.tk-picker')
        const to = picker ? row.querySelector<HTMLElement>('.tk-act-react') : row
        to?.focus() // before the picker goes, or the focus goes with it
        picker?.remove()
        return
      }
      if (e.key === 'Escape') {
        const pane = list.id === 'tkThreadList'
        // beside an open thread, Esc in the channel closes the thread first
        if (!pane && this.threadId) return
        const to = this.$(pane ? 'tkThreadInput' : 'tkInput')
        // archived, or a copy that cannot write: there is no composer to go to
        if (this.store.readOnly || to.offsetParent === null) return
        e.preventDefault()
        to.focus()
        return
      }
      if (!['ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key)) return
      // a message taller than the list is read to its end before the next one
      const r = on.getBoundingClientRect(), box = list.parentElement!.getBoundingClientRect()
      const reading = r.height > box.height && r.bottom > box.top && r.top < box.bottom
      if (reading && ((e.key === 'ArrowDown' && r.bottom > box.bottom + 1) || (e.key === 'ArrowUp' && r.top < box.top - 1))) return
      e.preventDefault()
      const msgs = [...list.querySelectorAll<HTMLElement>(':scope > .tk-msg')]
      const i = msgs.indexOf(on)
      const to = e.key === 'ArrowUp' ? msgs[i - 1] : e.key === 'ArrowDown' ? msgs[i + 1]
        : e.key === 'Home' ? msgs[0] : msgs.at(-1)
      if (!to) return
      to.focus() // the tab stop goes with the focus (focuskeep.ts)
      noteEnd(list.parentElement!)
    })
    keepStop(list)
  }

  private grow(input: HTMLTextAreaElement): void {
    input.style.height = 'auto'
    input.style.height = Math.min(input.scrollHeight, 200) + 'px'
  }

  private focusInput(): void { if (!this.store.readOnly) this.$<HTMLTextAreaElement>('tkInput').focus() }
  private focusThreadInput(): void { if (this.store.readOnly) this.focusInput(); else this.$<HTMLTextAreaElement>('tkThreadInput').focus() }

  private noteTyping(on: boolean): void {
    window.clearTimeout(this.typingTimer)
    on &&= !this.parked && !this.threadGone // nobody is waiting for it
    this.host.typing(on ? this.store.channelId : undefined)
    if (on) this.typingTimer = window.setTimeout(() => this.host.typing(undefined), 4000)
  }

  /** A menu row. Its description is a TOOLTIP, never a second line under
   *  the label (the suite's rule, 2026-09-26). */
  private menuRow(m: Menu, label: string, run: () => void,
    o: { icon?: string; tip?: string; off?: boolean; danger?: boolean } = {}): HTMLButtonElement {
    // The row is gone from the screen once the menu shuts. A dialog it opens gives
    // the focus back to what had it, so that has to be the menu's button.
    const b = m.item(label, () => { m.trigger.focus(); run() }, { icon: o.icon, off: o.off })
    if (o.tip) b.title = o.tip
    if (o.danger) b.classList.add('tk-danger')
    return b
  }

  /** A small heading over a group of rows: not a row, so arrows skip it. */
  private cap(m: Menu, text: string): void {
    const c = m.menu.appendChild(el('div', 'tk-menu-cap', text))
    c.setAttribute('role', 'presentation')
  }

  /** The File menu: what acts on the talk. */
  private fillFile(): void {
    const m = this.fileMenu
    this.cap(m, t('Export'))
    this.menuRow(m, t('Export as Markdown…'), () => this.openExport(),
      { icon: BAR_ICONS.exportDoc, tip: t('The conversation as a Markdown file: this channel or every channel') })
    this.cap(m, t('Import'))
    this.menuRow(m, t('Import history…'), () => openImport({ store: this.store, live: () => this.host.liveState() !== 'off', status: (w) => this.status(w) }),
      { icon: BAR_ICONS.importDoc, off: this.store.readOnly, tip: t('A Slack, Discord, WhatsApp or Telegram export, as new channels') })
    this.cap(m, t('Advanced'))
    this.menuRow(m, t('Copy talk JSON'), () => this.host.copyJson(),
      { icon: BAR_ICONS.code, tip: t('Copies this talk as plain JSON, with no live-session keys') })
    this.menuRow(m, t('Replace from JSON…'), () => this.host.replaceFromJson(),
      { icon: BAR_ICONS.code, off: this.store.readOnly, tip: t('Paste edited talk JSON to replace this talk') })
    this.cap(m, t('App'))
    this.menuRow(m, t('About bento/talk'), () => this.host.about(), { icon: BAR_ICONS.info, tip: t('Version and updates') })
  }

  /** Save's caret: only the ways to SAVE this talk. What goes to other people
   *  is Share's; what acts on the talk is the File menu's. */
  private fillSave(): void {
    const m = this.saveMenu
    this.menuRow(m, t('Save a copy…'), () => this.host.saveCopy('copy'),
      { icon: BAR_ICONS.copy, tip: t('A backup of this talk for yourself: the same talk, the same live session') })
    this.menuRow(m, t('Start a fresh talk from this one…'), () => this.host.saveCopy('fresh'),
      { icon: BAR_ICONS.template, tip: t('The same channels, no messages, a new identity') })
    if (this.store.readOnly) return
    const pw = this.host.passwordState()
    if (pw === 'on') {
      m.separator()
      this.menuRow(m, t('Change password…'), () => this.host.setPassword(true), { icon: BAR_ICONS.lock })
      this.menuRow(m, t('Remove password'), () => this.host.removePassword(), { icon: BAR_ICONS.unlock, danger: true })
    } else if (pw === 'none') {
      m.separator()
      this.menuRow(m, t('Set a password…'), () => this.host.setPassword(false),
        { icon: BAR_ICONS.lock, tip: t('Every save and every copy is written encrypted') })
    }
  }

  /** Share: going live, and the copies that let other people in. */
  private fillShare(): void {
    const m = this.shareMenu
    this.shared = this.shareSig()
    const state = this.host.liveState()
    const live = state !== 'off'
    const reach = this.host.reach()
    m.menu.appendChild(el('p', 'tk-share-note', state === 'open'
      ? t('This talk is live. Every copy of this file that is open joins it, end-to-end encrypted: the relay passes sealed messages it cannot read.')
      : this.host.offline() ? t('Offline mode is on in this browser.')
        : state === 'connecting' ? t('Connecting to the relay…')
          : state === 'closed' ? t('The relay is not reachable. Messages you write are kept in this file and sent when it is.')
            : this.lockedWords() || t('Talk with other copies of this file in real time, end-to-end encrypted')))
    if (!live && !this.store.readOnly && reach !== 'offline') {
      this.menuRow(m, t('Start live session'), () => this.host.startLive(), { icon: BAR_ICONS.share })
    }
    m.separator()
    this.menuRow(m, t('Save an invite copy…'), () => this.host.saveCopy('invite'),
      { icon: BAR_ICONS.plus, off: !this.host.canInvite(), tip: reach === 'shared' || reach === 'offline' ? t('Joins this talk live and can write') : t('Makes this talk live. The copy joins it and can write') })
    this.menuRow(m, t('Save a view-only copy…'), () => this.host.saveCopy('viewonly'),
      { icon: BAR_ICONS.window, off: !live, tip: t('Follows this talk live and cannot write') })
    this.menuRow(m, t('Save a reading copy…'), () => this.host.saveCopy('reading'),
      { icon: BAR_ICONS.copy, tip: t('The conversation so far, with no way back in') })
    // offline mode holds the connection back, not the sharing: that can be stopped
    if (live || reach === 'offline') {
      m.separator()
      this.menuRow(m, t('Stop sharing'), () => this.host.stopLive(), { danger: true })
      m.menu.appendChild(el('p', 'tk-share-note tk-dim', t('The relay keeps a live talk for 30 days after anyone last used it. Your saved file is the record.')))
    }
  }

  /** Help: where to learn the app. The shortcut sheet is also its own button. */
  private fillHelp(): void {
    const m = this.helpMenu
    this.menuRow(m, t('Keyboard shortcuts'), () => this.openShortcuts(), { icon: BAR_ICONS.keyboard })
    this.menuRow(m, t('Ask or report a problem'), () => { window.open('https://github.com/nyblnet/bento/issues', '_blank', 'noopener,noreferrer') },
      { icon: BAR_ICONS.comment })
  }

  /** the registry's commands (palette.ts), once it is installed: their keys are listed */
  commands: readonly Command[] = []

  /** Every key the talk answers to, in one sheet. What the registry dispatches is
   *  read from it, so a key added there is listed here. */
  private openShortcuts(): void {
    const rows: [string, string][] = [
      [t('Send'), 'Enter'],
      [t('New line'), 'Shift+Enter'],
      [t('Edit your last message'), '↑'],
      [t('Mention someone'), '@'],
      [t('Cancel the reply, or close the thread'), 'Esc'],
      [t('Move between messages'), '↑ ↓'],
      ...this.commands.filter((c) => c.keys?.length).map((c): [string, string] => [c.label(), c.keys!.map((k) => keyLabel(k)).join(', ')]),
      ...formatKeys(),
      [t('Mark everything as read'), keyLabel('Shift+Esc')],
    ]
    const body = el('div', 'tk-form tk-keys')
    const table = body.appendChild(el('dl', 'tk-keylist'))
    for (const [what, keys] of rows) {
      const row = table.appendChild(el('div', 'tk-keyrow'))
      row.appendChild(el('dt', '', what))
      const dd = row.appendChild(el('dd'))
      dd.appendChild(el('kbd', '', keys))
    }
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Keyboard shortcuts'), content: body, actions: [done] })
    done.onclick = () => d.close()
    d.open()
    done.focus()
  }

  /**
   * Who can see what is written here, said by the composer while the answer is
   * not "everyone with a copy". It is the message field's description, so a
   * screen reader says it on reaching the field; it is no live region, and its
   * words are only touched when they change, so it is not said with every
   * message. A copy that cannot write needs no such line.
   */
  private paintReach(): void {
    const reach = this.store.readOnly ? 'shared' : this.host.reach()
    const words = reach === 'alone' ? t('Only you can see this. Start a live session to talk with others.')
      : reach === 'stopped' ? t('Not live: what you write here reaches nobody else until you start a live session.')
        : reach === 'offline' ? t('Offline mode is on in this browser: what you write here waits in this file until it is off.')
          : ''
    // the thread's own is for a phone, where the pane covers this one
    for (const line of [this.$('tkReach'), this.$('tkThreadReach')]) {
      if (line.textContent !== words) line.textContent = words
      if (line.hidden !== !words) line.hidden = !words
    }
  }

  /** A bar button's word, touched only when it changes. */
  private word(b: HTMLElement, text: string): void {
    const n = b.querySelector('.tk-label')!
    if (n.textContent !== text) n.textContent = text
  }

  /** What a copy that cannot write is, when it is one. */
  private lockedWords(): string {
    return !this.store.readOnly ? '' : isReaderCopy(this.store.doc) ? t('This is a view-only copy. It follows the talk live but cannot write to it.')
      : this.store.doc.readonly ? t('This is a reading copy: the conversation as it was saved. Nothing you do here changes it.')
        : t('This file was written by a newer version of bento/talk. It is open read-only so nothing is lost.')
  }

  private paintChrome(): void {
    this.paintReach()
    const doc = this.store.doc
    const title = this.$<HTMLInputElement>('tkTitle')
    if (document.activeElement !== title) title.value = doc.title
    title.readOnly = this.store.readOnly
    title.title = t('Name of this talk')
    title.setAttribute('aria-label', t('Name of this talk'))
    // neutral while sealed, like the saved file's own <title> and its filename
    this.attention.paint()

    const mark = this.fileMenu.trigger
    mark.title = t('File — export, the talk as JSON, About')
    mark.setAttribute('aria-label', t('File'))

    const save = this.$('tkSave')
    const dirty = this.store.dirty
    // built once: a click is lost when what was pressed is replaced before the
    // button is let go, and a press here can itself commit the title and repaint
    if (!save.firstChild) {
      save.insertAdjacentHTML('afterbegin', BAR_ICONS.save) // a constant
      save.append(el('span', 'tk-label'), el('span', 'tk-dirty'))
      save.lastElementChild!.setAttribute('aria-hidden', 'true')
    }
    this.word(save, t('Save'))
    // the amber unsaved-changes dot lives ON Save, as in slides
    save.lastElementChild!.classList.toggle('on', dirty)
    save.dataset.dirty = dirty ? '1' : ''
    save.title = t('Save this talk to its file (⌘S)')
    save.setAttribute('aria-label', dirty ? t('Save (unsaved changes)') : t('Save'))
    const caret = this.saveMenu.trigger
    caret.title = t('Save options — a copy, a fresh talk, a password')
    caret.setAttribute('aria-label', t('Save options'))

    const side = this.$('tkSide')
    side.title = t('Channels')
    side.setAttribute('aria-label', t('Channels'))

    // Share: a dot says how the link is (grey not live, amber connecting,
    // green live), a count says how many are here besides you
    const live = this.shareMenu.trigger
    const state = this.host.liveState()
    const n = this.host.peers().length
    live.dataset.state = state
    if (!live.firstChild) {
      live.insertAdjacentHTML('afterbegin', BAR_ICONS.share) // a constant
      live.append(el('span', 'tk-label'), el('span', 'tk-count'))
    }
    this.word(live, t('Share'))
    const count = live.lastElementChild as HTMLElement
    count.hidden = !(state === 'open' && n)
    const here = String(n + 1)
    if (count.textContent !== here) count.textContent = here
    const said = state === 'off' && this.host.reach() === 'offline' ? t('Offline')
      : state === 'off' ? this.lockedWords() || t('Not live yet — share this talk or start a live session')
      : state === 'open' ? (n ? t('Live · {n} here', { n: n + 1 }) : t('Live'))
        : state === 'connecting' ? t('Connecting…') : t('Offline')
    live.title = said
    live.setAttribute('aria-label', t('Share') + ' — ' + said)

    const keys = this.$('tkKeys')
    keys.title = t('Keyboard shortcuts') + ' (?)'
    keys.setAttribute('aria-label', t('Keyboard shortcuts'))
    this.helpMenu.trigger.title = t('Help')
    this.helpMenu.trigger.setAttribute('aria-label', t('Help'))
    const prefs = this.$('tkPrefs')
    prefs.title = t('Preferences') + ' (⌘,)'
    prefs.setAttribute('aria-label', t('Preferences'))
    this.$('tkApp').setAttribute('aria-label', t('App'))

    this.$('tkChHead').textContent = t('Channels')
    this.$('tkPeopleHead').textContent = t('Here now')
    const add = this.$('tkAddCh')
    add.title = t('New channel')
    add.setAttribute('aria-label', t('New channel'))
    add.hidden = this.store.readOnly
    const search = this.$<HTMLInputElement>('tkSearch')
    search.placeholder = t('Search this talk')
    search.setAttribute('aria-label', t('Search this talk'))

    const mine = this.$('tkMe')
    mine.textContent = authorName() || t('Set your name')
    mine.title = t('Your name, as others see it')

    const input = this.$<HTMLTextAreaElement>('tkInput')
    const ch = channelOf(doc, this.store.channelId)
    const label = t('Message #{name}', { name: ch?.name ?? this.here?.name ?? '' })
    input.placeholder = ch && !this.parked ? label : ''
    input.setAttribute('aria-label', label)
    input.setAttribute('aria-describedby', this.parked ? 'tkGoneWords' : 'tkReach')
    const send = this.$('tkSend')
    send.title = t('Send (Enter)')
    send.setAttribute('aria-label', t('Send'))
    this.$('tkComposer').hidden = this.store.readOnly
    for (const clip of this.root.querySelectorAll<HTMLElement>('.tk-clip')) {
      clip.title = t('Attach files (up to {max} each)', { max: sizeText(MAX_FILE_BYTES) })
      clip.setAttribute('aria-label', t('Attach files'))
    }
    for (const b of this.root.querySelectorAll<HTMLElement>('.tk-emoji-btn')) this.emo.label(b)
    labelVoice()
  }

  // ───────────────────────────────────────────────────────────── attaching

  /** Give a composer its paperclip, its paste and its drop. `box` lists what
   *  is waiting to be sent with the next message. */
  private wireAttach(form: HTMLFormElement, input: HTMLTextAreaElement, box: HTMLElement, id: string): void {
    this.pendBoxes.set(input, box)
    const pick = el('input')
    pick.type = 'file'
    pick.multiple = true
    pick.hidden = true
    pick.id = id + 'File'
    pick.tabIndex = -1
    const clip = el('button', 'tk-btn tk-icon tk-clip')
    clip.type = 'button'
    clip.id = id + 'Clip'
    clip.innerHTML = ICON.clip // a constant
    let at = '' // where the chooser was opened: it can stay open a long time
    clip.onclick = () => { at = this.placeOf(input); pick.click() }
    pick.onchange = () => { const files = [...(pick.files ?? [])]; pick.value = ''; void this.addFiles(input, files, at || undefined); at = '' }
    form.prepend(clip, pick)
    // the microphone: a recording is sent as a file of this composer (voice.ts)
    wireVoice(form, {
      attach: async (file) => { const n = this.pend.get(input)?.length ?? 0; await this.addFiles(input, [file]); return (this.pend.get(input)?.length ?? 0) > n },
      send: () => form.requestSubmit(),
      say: (text) => this.status(text),
      canWrite: () => !this.store.readOnly,
      where: () => id === 'tk' ? `${this.store.doc.docId} ${this.store.channelId}` : this.threadId && `${this.store.doc.docId} ${this.threadId}`,
    })
    // a pasted picture is attached; pasted TEXT stays text, even when the
    // clipboard also holds a picture of it (a spreadsheet's cells do)
    input.addEventListener('paste', (e) => {
      const files = [...(e.clipboardData?.files ?? [])]
      if (!files.length || e.clipboardData?.getData('text/plain')) return
      e.preventDefault()
      void this.addFiles(input, files)
    })
    for (const zone of [form, box]) {
      zone.addEventListener('dragover', (e) => {
        if (!e.dataTransfer?.types.includes('Files') || this.store.readOnly) return
        e.preventDefault()
        form.classList.add('tk-drop')
      })
      zone.addEventListener('dragleave', () => form.classList.remove('tk-drop'))
      zone.addEventListener('drop', (e) => {
        form.classList.remove('tk-drop')
        const files = [...(e.dataTransfer?.files ?? [])]
        if (!files.length) return
        e.preventDefault()
        void this.addFiles(input, files)
      })
    }
  }

  /** Which conversation a composer writes to now. */
  private placeOf(input: HTMLTextAreaElement): string {
    return input.id === 'tkInput' ? this.store.channelId : `${this.store.channelId} ${this.threadId ?? ''}`
  }

  /** Queue files for a composer's next message. Each refusal is one sentence. */
  private async addFiles(input: HTMLTextAreaElement, files: File[], at = this.placeOf(input)): Promise<void> {
    if (this.store.readOnly) return
    const left = (): boolean => {
      if (at === this.placeOf(input)) return false
      this.status(t('Nothing was attached: the conversation it was for is not open any more.'))
      return true
    }
    if (files.length && left()) return
    const list = this.pend.get(input) ?? []
    this.pend.set(input, list)
    for (const f of files) {
      const name = shownFileName(f.name) || t('Unnamed file')
      if (list.length >= MAX_FILES) { this.status(t('A message carries at most {n} files.', { n: MAX_FILES })); break }
      const why = fileRefusal(f.size)
      if (why === 'too-large') { this.status(t('“{name}” is too large: a file can be up to {max}.', { name, max: sizeText(MAX_FILE_BYTES) })); continue }
      if (why === 'empty') { this.status(t('“{name}” is empty, so there is nothing to attach.', { name })); continue }
      const waiting = list.reduce((n, x) => n + x.size, 0)
      if (poolBytes(this.store.doc) + waiting + f.size > MAX_POOL_BYTES) {
        this.status(t('No room for “{name}”: the files of one talk can add up to {max}.', { name, max: sizeText(MAX_POOL_BYTES) }))
        continue
      }
      const read = await readFile(f)
      if (left()) return
      if (!read) { this.status(t('“{name}” could not be read.', { name })); continue }
      if (list.length < MAX_FILES && !list.some((x) => x.key === read.key && x.name === read.name)) list.push(read)
    }
    this.paintPending(input)
    if (!this.store.readOnly) input.focus()
  }

  private paintPending(input: HTMLTextAreaElement): void {
    const box = this.pendBoxes.get(input)
    if (!box) return
    const list = this.pend.get(input) ?? []
    box.hidden = !list.length
    if (this.parked || this.threadGone) this.paintGone() // it offers to save them
    box.replaceChildren(...list.map((f) => {
      const chip = el('span', 'tk-pend')
      chip.appendChild(el('span', 'tk-pend-name', f.name))
      chip.appendChild(el('span', 'tk-pend-size', sizeText(f.size)))
      const x = el('button', 'tk-btn tk-icon', '×')
      x.type = 'button'
      x.title = t('Remove {name}', { name: f.name })
      x.setAttribute('aria-label', x.title)
      x.onclick = () => { this.pend.set(input, list.filter((y) => y !== f)); this.paintPending(input); input.focus() }
      chip.appendChild(x)
      return chip
    }))
  }

  /** The files queued in a composer, taken: they go with the message. */
  private takeFiles(input: HTMLTextAreaElement): NewFile[] {
    const list = this.pend.get(input) ?? []
    this.pend.delete(input)
    this.paintPending(input)
    return list
  }

  /** An image, larger, IN THE PAGE: the tab never goes to the bytes. */
  private zoom(url: string, name: string, save: () => void): void {
    const body = el('div', 'tk-zoom')
    const img = el('img')
    img.src = url
    img.alt = name
    body.appendChild(img)
    const dl = el('button', 'tk-btn', t('Download'))
    dl.type = 'button'
    dl.onclick = save
    const close = el('button', 'tk-btn tk-primary', t('Done'))
    close.type = 'button'
    const d = createDialog({ title: name, content: body, actions: [dl, close] })
    close.onclick = () => d.close()
    d.open()
    close.focus()
  }

  // ───────────────────────────────────────────────────────────── sidebar

  /** Starred, Archived and the channel browser (sidebar.ts) */
  private side?: Sidebar

  private paintChannels(): void {
    this.activity?.paint()
    const ul = this.$('tkChannels')
    const doc = this.store.doc
    ul.replaceChildren(...doc.channels.map((c) => {
      const li = el('li')
      const b = el('button', 'tk-ch' + (c.id === this.store.channelId ? ' on' : ''))
      b.type = 'button'
      b.dataset.id = c.id
      b.appendChild(el('span', 'tk-hash', '#'))
      b.appendChild(el('span', 'tk-ch-name', c.name))
      const muted = isMuted(doc.docId, c.id)
      if (muted) {
        b.classList.add('muted')
        const mark = el('span', 'tk-ch-muted')
        mark.innerHTML = ICON.mute // a constant
        mark.setAttribute('role', 'img')
        mark.setAttribute('aria-label', t('Muted'))
        mark.title = t('Muted')
        b.appendChild(mark)
      }
      const n = c.id === this.store.channelId && this.atEnd() && !document.hidden && !this.activity?.open ? 0 : unreadCount(doc, c.id)
      const at = n ? mentionCount(doc, c.id) : 0
      if (muted) {
        // a muted channel counts nothing, but a mention of the reader is still said
        if (at) {
          const badge = el('span', 'tk-badge mention', at > 99 ? '99+' : String(at))
          badge.setAttribute('aria-label', t('{m} mentioning you', { m: at }))
          b.appendChild(badge)
        }
      } else if (n) {
        b.classList.add('unread')
        const badge = el('span', 'tk-badge', n > 99 ? '99+' : String(n))
        badge.setAttribute('aria-label', t('{n} unread', { n }))
        if (at) {
          badge.classList.add('mention')
          badge.setAttribute('aria-label', t('{n} unread, {m} mentioning you', { n, m: at }))
        }
        b.appendChild(badge)
      }
      b.onclick = () => { this.store.openChannel(c.id); this.setDrawer(false) }
      li.appendChild(b)
      return li
    }))
    ;(this.side ??= new Sidebar(this.root, { store: this.store, status: (w) => this.status(w), repaint: () => this.paintChannels() })).arrange(ul)
    this.attention.paint()
  }

  private paintPeople(): void {
    // the People panel, and the ✓ beside authors on the rows (people.ts)
    paintPeople(this.$('tkPeople'), this.store.doc)
    markAuthors(this.root, this.store.doc)
  }

  private paintTyping(): void {
    const names = this.host.peers().filter((p) => p.typing === this.store.channelId).map((p) => p.name)
    this.$('tkTyping').textContent =
      names.length === 0 ? ''
        : names.length === 1 ? t('{name} is typing…', { name: names[0] })
          : t('{n} people are typing…', { n: names.length })
  }

  private avatar(by: string, name: string): HTMLElement {
    const a = el('span', 'tk-avatar', initial(name))
    a.style.background = `hsl(${hueOf(by)} 45% 46%)`
    a.setAttribute('aria-hidden', 'true')
    return a
  }

  // ───────────────────────────────────────────────────────────── messages

  private onView(): void {
    // the talk was replaced, and what is being written is for a channel it lacks
    if (!channelOf(this.store.doc, this.store.channelId)) { this.paint(false); return }
    // the channel was deleted and nothing was being written in it: the reader is
    // moved, and told; the cursor is not put into a conversation nobody chose
    const from = this.store.movedFrom
    this.store.movedFrom = ''
    const was = this.here?.id === from ? this.here : undefined
    this.unguard()
    this.emo.close() // a picker opened for the composer of the channel just left
    const on = document.activeElement
    const idle = !on || on === document.body || (!!on.closest('.tk-chan, .tk-thread') && on.id !== 'tkSearch')
    this.stowEdit()
    if (this.parked && this.here) this.pendGone.set(this.here.id, this.pend.get(this.$('tkInput')) ?? [])
    this.parked = null
    rememberChannel(this.store.doc.docId, this.store.channelId)
    this.newFrom = readMark(this.store.doc, this.store.channelId)
    this.shown = WINDOW
    this.setReply(null, false)
    this.editing = null
    this.closeThread(false)
    if (!from) {
      this.query = ''
      this.$<HTMLInputElement>('tkSearch').value = ''
    }
    const input = this.$<HTMLTextAreaElement>('tkInput')
    input.value = draft(this.store.doc.docId, this.store.channelId)
    this.grow(input)
    this.takeFiles(input) // what was queued was for the channel just left
    const waiting = this.pendGone.get(this.store.channelId)
    if (waiting?.length) { this.pend.set(input, waiting); this.paintPending(input) }
    this.pendGone.delete(this.store.channelId)
    this.rows.clear()
    this.$('tkList').replaceChildren()
    this.clearNewPill()
    this.paint(true)
    this.scrollToEnd()
    this.maybeRead()
    if (!from) this.focusInput()
    else {
      if (idle) this.focusList()
      else this.guard()
      const name = channelOf(this.store.doc, this.store.channelId)!.name
      if (was) this.status(t('#{name} was deleted. You are now in #{other}.', { name: was.name, other: name }))
    }
  }

  // ───────────────────────────────────────────────────────────── gone
  //
  // What somebody is writing in can go away: the channel is deleted or archived,
  // the thread loses its first message, the message being edited is deleted.
  // Two rules. THE CURSOR IS NEVER PUT INTO ANOTHER CONVERSATION: the rest of the
  // sentence, and Enter, would be posted there. NOTHING TYPED IS DROPPED IN
  // SILENCE: the field stays, the same node, says what happened (gone.ts), and
  // can be copied from but not sent. When what went comes back, it goes on.
  // Whose copy did it makes no difference: one's own other tab is another copy.

  /** the open channel went away while it was being written in */
  private parked: 'deleted' | 'archived' | null = null
  /** the open thread did */
  private threadGone = false
  /** the text of a deleted message's edit box stays in the box */
  private editKept = false
  /** the edit box in which a word is being composed */
  private composing: HTMLTextAreaElement | null = null
  /** the open channel as last painted */
  private here?: { id: string; name: string; arch: boolean }
  /** what was written in a thread that was closed: root id → text */
  private threadDrafts = new Map<string, string>()
  private goneMain = goneNotice('tkGone')
  private gonePane = goneNotice('tkThreadGone')
  private goneEdit = goneNotice('tkEditGone')

  /** files queued in a channel that went away, for when it is back */
  private pendGone = new Map<string, NewFile[]>()
  /** what was written in edit boxes that closed neither saved nor cancelled:
   *  message id → text. Edit opens with it again. */
  private editDrafts = new Map<string, string>()

  private stowEdit(): void {
    const ta = this.editArea()
    if (ta && this.editing && this.editDirty()) this.editDrafts.set(this.editing, ta.value)
    this.editing = null
    this.editingPane = false
  }

  /** Edit a message. An edit already under way is kept for its message; one whose
   *  message is gone has nowhere else to be, so it is finished with first. */
  private startEdit(id: string, pane: boolean): void {
    const ta = this.editArea()
    if (ta && this.editing !== id && !findMessage(this.store.doc, this.editing!) && this.editDirty()) {
      this.status(t('This message was deleted.') + ' ' + t('What you wrote is kept here and cannot be sent.'))
      ta.focus()
      return
    }
    if (this.editing !== id || this.editingPane !== pane) this.stowEdit()
    this.editing = id
    this.editingPane = pane
    this.paintList(false)
    this.paintThread(false)
  }

  // A dialog that was open while the reader was moved gives the focus back to
  // the composer it was opened from, which is another channel's by now. Until
  // they press something outside the dialog, it goes to the messages instead.
  private unguard: () => void = () => {}
  private guard(): void {
    const input = this.$('tkInput')
    const back = (): void => { this.unguard(); this.focusList() }
    const act = (e: Event): void => { if (!(e.target as HTMLElement | null)?.closest?.('.bkd-overlay')) this.unguard() }
    input.addEventListener('focus', back)
    document.addEventListener('pointerdown', act, true)
    document.addEventListener('keydown', act, true)
    this.unguard = () => {
      this.unguard = () => {}
      input.removeEventListener('focus', back)
      document.removeEventListener('pointerdown', act, true)
      document.removeEventListener('keydown', act, true)
    }
  }

  private holds(input: HTMLTextAreaElement): boolean {
    return input.value !== '' || !!this.pend.get(input)?.length || !!input.form?.classList.contains('tk-recording')
  }

  private editArea(): HTMLTextAreaElement | null {
    const row = this.editing ? (this.editingPane ? this.paneRows : this.rows).get(this.editing) : undefined
    return row?.el.querySelector<HTMLTextAreaElement>('.tk-editbox textarea') ?? null
  }

  private editDirty(): boolean {
    const ta = this.editArea()
    return !!ta && (ta.value !== ta.defaultValue || ta === this.composing)
  }

  private editDirtyIn(pane: boolean): boolean { return this.editingPane === pane && this.editDirty() }

  private writing(): boolean {
    if (this.store.readOnly) return false
    return this.holds(this.$('tkInput')) || (!!this.threadId && this.holds(this.$('tkThreadInput'))) || this.editDirty()
  }

  /** Before a paint: is the open channel still one that can be written in? */
  private settleGone(): void {
    const ch = channelOf(this.store.doc, this.store.channelId)
    const arch = !!ch && isArchived(ch)
    if (ch && !arch) {
      if (this.parked) this.status(t('#{name} is back in the list', { name: ch.name }))
      this.parked = null
    } else {
      const went = !ch || (this.here?.id === ch.id && !this.here.arch)
      if (this.parked || (went && this.writing())) this.parked = ch ? 'archived' : 'deleted'
      // an edit nobody had begun has nothing to keep
      if (this.editing && !this.editDirty()) { this.editing = null; this.editingPane = false }
    }
    // (moved away and not told yet: onView still has to name the channel that went)
    if (ch && !this.store.movedFrom) this.here = { id: ch.id, name: ch.name, arch }
  }

  private goneWords(): string {
    return this.parked === 'deleted' ? t('This channel was deleted.') : this.parked ? t('This channel was archived.') : ''
  }

  private paintGone(): void {
    this.root.classList.toggle('tk-parked', !!this.parked)
    this.$('tkThread').classList.toggle('tk-parked', this.threadGone)
    const kept = (input: HTMLTextAreaElement): string => (this.holds(input) ? ' ' + t('What you wrote is kept here and cannot be sent.') : '')
    const copy = (input: HTMLTextAreaElement): GoneAct[] => {
      const files = this.pend.get(input) ?? []
      return [
        ...(input.value ? [{ label: t('Copy text'), run: () => this.copyText(input) }] : []),
        ...(files.length ? [{ label: t('Download'), run: () => { for (const f of files) { const b = assetBytes({ assets: { f: f.dataUri } } as unknown as TalkDoc, 'f'); if (b) download(f.name, b) } } }] : []),
      ]
    }
    const input = this.$<HTMLTextAreaElement>('tkInput')
    if (this.parked) {
      const acts = copy(input)
      if (this.parked === 'archived') acts.push({ label: t('Unarchive'), run: () => { this.store.commit(() => { unarchiveChannel(this.store.doc, this.store.channelId) }); this.focusInput() } })
      const next = this.store.doc.channels.find((c) => c.id !== this.store.channelId && !isArchived(c))
      if (next) acts.push({ label: t('Go to another channel'), run: () => this.store.openChannel(next.id) })
      this.goneMain.show(this.goneWords() + kept(input), acts)
    } else this.goneMain.hide()

    const reply = this.$<HTMLTextAreaElement>('tkThreadInput')
    if (this.threadId && (this.parked || this.threadGone)) {
      this.gonePane.show((this.goneWords() || t('The first message of this thread was deleted.')) + kept(reply),
        [...copy(reply), { label: t('Close thread'), run: () => this.closeThread() }])
    } else this.gonePane.hide()

    const ta = this.editArea()
    const words = !ta ? '' : this.goneWords() || (findMessage(this.store.doc, this.editing!) ? '' : t('This message was deleted.'))
    ta?.parentElement!.classList.toggle('gone', !!words)
    if (ta) ta.nextElementSibling!.textContent = t('Enter to save · Esc to cancel') // the box outlives a change of language
    if (ta && words) this.goneEdit.show(words + ' ' + t('What you wrote is kept here and cannot be sent.'), [...copy(ta), { label: t('Cancel'), run: () => this.endEdit(false) }])
    else this.goneEdit.hide()
  }

  private copyText(input: HTMLTextAreaElement): void {
    const fail = (): void => { this.status(t('The browser did not allow copying.')); input.select() }
    input.focus()
    try {
      const p = navigator.clipboard?.writeText(input.value)
      if (p) p.then(() => this.status(t('Text copied')), fail)
      else fail()
    } catch { fail() }
  }

  /** The message being edited is not in `rows`' list any more. Its text goes to
   *  `input`, the composer of the same conversation, when nothing is in it; else
   *  the row stays, and is returned. Decided once: it does not jump later. */
  private lostEdit(input: HTMLTextAreaElement, there: boolean): HTMLElement | null {
    const ta = this.editArea()
    const row = ta?.closest<HTMLElement>('.tk-msg') ?? null
    if (ta && (ta === this.composing || !there || this.editKept)) return row
    const had = !!ta && document.activeElement === ta
    const dirty = this.editDirty()
    if (dirty && (this.holds(input) || (this.replyTo && input.id === 'tkInput'))) { this.editKept = true; return row }
    const [from, to] = ta ? [ta.selectionStart, ta.selectionEnd] : [0, 0]
    this.editing = null
    this.editingPane = false
    if (ta && dirty) {
      input.value = ta.value
      input.setSelectionRange(from, to)
      this.grow(input)
      this.picks.set(input, this.editPeople)
      if (input.id === 'tkInput') setDraft(this.store.doc.docId, this.store.channelId, input.value)
      this.status(t('The message you were editing was deleted. Your text is in the message box.'))
    } else this.status(t('This message was deleted.'))
    if (had) input.focus()
    return null
  }

  /** Keep `row` in `want`, after the nearest row before it that is still there. */
  private keepRow(want: HTMLElement[], row: HTMLElement): void {
    let p = row.previousElementSibling as HTMLElement | null
    while (p && !want.includes(p)) p = p.previousElementSibling as HTMLElement | null
    want.splice(p ? want.indexOf(p) + 1 : 0, 0, row)
  }

  /** The focus, when no field may have it: the messages, where letters do nothing. */
  private focusList(): void {
    const s = this.$('tkScroll')
    s.tabIndex = -1
    s.focus({ preventScroll: true })
  }

  private atEnd(): boolean {
    const s = this.$('tkScroll')
    return s.scrollHeight - s.scrollTop - s.clientHeight < 48
  }

  private scrollToEnd(): void {
    const s = this.$('tkScroll')
    s.scrollTop = s.scrollHeight
    noteEnd(s)
  }

  private clearNewPill(): void { this.pendingNew = 0; this.$('tkNew').hidden = true }

  private maybeRead(): void {
    // under the Activity pane the channel is not being read
    if (document.hidden || this.query || !this.atEnd() || this.activity?.open) return
    markRead(this.store.doc, this.store.channelId)
    this.paintChannels()
    this.receipts?.read(this.store.channelId)
  }

  /** The newest message of the channel as last painted, and how many it had. */
  private drawn = { last: '', n: 0 }
  /** Did this copy's change add a message of this reader's at the end? Only
   *  that is followed there. Every other change made here (a reaction, a pin,
   *  an edit, a delete, a vote, an expired message swept away) leaves someone
   *  reading further up where they are. */
  private justPosted(): boolean {
    const msgs = channelOf(this.store.doc, this.store.channelId)?.messages ?? []
    const last = msgs.at(-1)
    return !!last && last.by === authorId() && last.id !== this.drawn.last && msgs.length > this.drawn.n
  }

  /** `mine`: this person just posted here (follow it to the end). */
  paint(mine: boolean): void {
    const msgs = channelOf(this.store.doc, this.store.channelId)?.messages ?? []
    this.drawn = { last: msgs.at(-1)?.id ?? '', n: msgs.length }
    sweepFiles(this.store.doc)
    this.settleGone()
    this.paintChrome()
    labelPollButtons(this.root)
    this.paintList(mine)
    this.paintThread(mine)
    this.paintGone()
    this.paintChannels()
    this.paintPeople()
    this.paintTyping()
    this.afterPaint?.()
    this.receipts?.paint()
    // the message being answered is gone: the bar must not go on quoting it
    // (not while its whole channel is gone: that can come back)
    if (this.replyTo && this.parked !== 'deleted' && !findMessage(this.store.doc, this.replyTo)) this.setReply(null, false)
  }

  /** "Show earlier messages": one button, kept, so that a paint moves nothing */
  private earlier = this.earlierButton()
  private earlierButton(): HTMLButtonElement {
    const more = el('button', 'tk-earlier')
    more.type = 'button'
    more.onclick = () => {
      const s = this.$('tkScroll')
      const fromEnd = s.scrollHeight - s.scrollTop
      this.shown += WINDOW
      this.paintList(false)
      s.scrollTop = s.scrollHeight - fromEnd
    }
    return more
  }

  private paintList(mine: boolean): void {
    const doc = this.store.doc
    const ch = channelOf(doc, this.store.channelId)
    const list = this.$('tkList')
    const name = this.$('tkChName')
    name.textContent = ch || this.here ? '#' + (ch ?? this.here!).name : ''
    name.title = this.store.readOnly ? '' : t('Double-click to rename')
    const topic = this.$<HTMLButtonElement>('tkTopic')
    topic.textContent = ch?.topic || (this.store.readOnly ? '' : t('Add a topic'))
    topic.classList.toggle('empty', !ch?.topic)
    topic.disabled = this.store.readOnly
    topic.hidden = !ch
    this.paintHeadTools(ch)

    if (this.query.trim()) { this.paintSearch(); return }
    const lost = this.editing && !this.editingPane && !ch?.messages.some((m) => m.id === this.editing)
      ? this.lostEdit(this.$('tkInput'), !this.parked) : null
    if (!ch) {
      for (const id of [...this.rows.keys()]) if (!lost || id !== this.editing) this.rows.delete(id)
      place(list, lost ? [lost] : [])
      return
    }

    const wasAtEnd = this.atEnd()
    const before = ch.messages.length
    // the message being edited is always drawn, however many came after it
    const inEdit = this.editing && !this.editingPane ? ch.messages.findIndex((m) => m.id === this.editing) : -1
    const start = Math.max(0, Math.min(ch.messages.length - this.shown, inEdit < 0 ? Infinity : inEdit))
    const visible = ch.messages.slice(start)
    const self = authorId()

    const want: HTMLElement[] = []
    if (start > 0) {
      this.earlier.textContent = t('Show earlier messages')
      want.push(this.earlier)
    }
    if (!visible.length) want.push(el('div', 'tk-empty', t('Nothing here yet. Say something.')))

    const live = new Set<string>()
    let prev: Message | undefined
    let newDrawn = false
    const markAt = this.newFrom === undefined ? -1 : ch.messages.findIndex((m) => m.id === this.newFrom)
    const threads = this.threadsOf(ch)
    const known = this.known()
    // one pass each, not one walk a row (model.ts reactionIndex)
    const reactIdx = reactionIndex(doc)
    const byId = messageIndex(ch)
    const sharing = this.receipts?.sharing() ?? false
    visible.forEach((m, i) => {
      const day = dayKey(m.at)
      if (!prev || dayKey(prev.at) !== day) want.push(this.divider(dayLabel(m.at), 'd' + day))
      const index = start + i
      if (!newDrawn && markAt >= 0 && index > markAt && m.by !== self) {
        want.push(this.divider(t('New'), 'new', 'tk-new'))
        newDrawn = true
      }
      const cont = !!prev && prev.by === m.by && prev.name === m.name && !m.re
        && dayKey(prev.at) === day && timeOf(m.at) - timeOf(prev.at) < 5 * 60_000
        && want[want.length - 1]?.classList.contains('tk-msg')
      const reacts = reactionsIn(reactIdx, m.id)
      const parent = m.re ? byId.get(m.re) : undefined
      const editing = this.editing === m.id && !this.editingPane
      const opts: RowOpts = { names: this.namesFor(m, known), thread: threads.get(m.id), pinned: isPinned(doc, m.id), seen: (sharing && m.by === self) || undefined, ...this.fwdOpts(m) }
      const sig = JSON.stringify([m.text, m.name, m.at, m.edited ?? 0, cont, reacts, m.re ?? '', parent ? [parent.name, parent.text] : m.re ? 'gone' : '', editing, m.by === self, this.store.readOnly, opts, mentionsOf(m).includes(self), fileStamp(doc, filesOf(m)), pollSig(doc, m)])
      let row = this.rows.get(m.id)
      if (!row || row.sig !== sig) {
        // a row being edited keeps its node, or the caret would be thrown away
        if (row && editing && row.el.querySelector('.tk-editbox')) row.sig = sig
        else {
          const old = row?.el
          row = { el: this.row(ch, m, cont, reacts, parent, editing, opts), sig }
          this.carryPicker(old, row.el, m.id)
          this.rows.set(m.id, row)
        }
      }
      live.add(m.id)
      want.push(row.el)
      prev = m
    })
    if (lost) { this.keepRow(want, lost); live.add(this.editing!) }
    for (const id of [...this.rows.keys()]) if (!live.has(id)) this.rows.delete(id)
    // who has read this reader's newest message, under it (read receipts)
    const seen = this.receipts?.line(ch, visible)
    const seenAt = seen ? want.indexOf(this.rows.get(seen.after)?.el as HTMLElement) : -1
    if (seen && seenAt >= 0) want.splice(seenAt + 1, 0, seen.el)
    // a replaced or moved row drops the focus on <body>: hold it (focuskeep.ts)
    const held = holdFocus(list)
    placeTtlLine(want, ch, doc) // who turned disappearing messages on or off

    place(list, want)
    rove(list)
    restoreFocus(list, held, () => this.focusInput())
    if (mine || wasAtEnd) this.scrollToEnd()
    else if (before > Number(list.dataset.count ?? before)) {
      this.pendingNew += before - Number(list.dataset.count)
      const pill = this.$('tkNew')
      pill.textContent = t('{n} new ↓', { n: this.pendingNew })
      pill.hidden = false
    }
    list.dataset.count = String(before)
    if (wasAtEnd) this.maybeRead()
  }

  /** The channel header's own buttons: the pinned list and the reader's mute. */
  private paintHeadTools(ch: Channel | undefined): void {
    paintTtlBadge(this.$<HTMLButtonElement>('tkTtl'), ch, this.store)
    const pins = this.$('tkPins')
    const n = ch ? pinsOf(this.store.doc, ch.id).length : 0
    pins.hidden = !n
    const icon = el('span', 'tk-pins-icon')
    icon.innerHTML = ICON.pin // a constant
    pins.replaceChildren(icon, el('span', 'tk-pins-word', t('Pinned')), el('span', 'tk-pins-n', String(n)))
    pins.title = t('Pinned messages')
    pins.setAttribute('aria-label', t('Pinned messages: {n}', { n }))
    pins.setAttribute('aria-haspopup', 'dialog')

    const mute = this.$('tkMute')
    const on = !!ch && isMuted(this.store.doc.docId, ch.id)
    mute.hidden = !ch
    mute.innerHTML = on ? ICON.mute : ICON.bell // constants
    mute.classList.toggle('on', on)
    mute.setAttribute('aria-pressed', String(on))
    mute.setAttribute('aria-label', t('Mute this channel'))
    mute.title = on
      ? t('Muted: no unread count for this channel, only mentions of you. Press to unmute.')
      : t('Mute this channel: no unread count, only mentions of you')
  }

  /** The pinned messages of the open channel, newest pin first. */
  private openPins(): void {
    const ch = channelOf(this.store.doc, this.store.channelId)
    if (!ch) return
    const body = el('div', 'tk-pinlist')
    const done = el('button', 'tk-btn tk-primary', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Pinned in #{name}', { name: ch.name }), content: body, actions: [done] })
    done.onclick = () => d.close()
    const fill = (): void => {
      body.replaceChildren()
      for (const { message } of pinsOf(this.store.doc, ch.id)) {
        const b = el('button', 'tk-hit')
        b.type = 'button'
        const top = el('div', 'tk-meta')
        top.appendChild(el('b', 'tk-name', claimedName(message.name) || t('Someone')))
        top.appendChild(el('span', 'tk-time', stamp(message.at)))
        b.appendChild(top)
        b.appendChild(el('div', 'tk-text', gist(message, 240)))
        b.onclick = () => {
          d.close()
          if (this.query) { this.query = ''; this.$<HTMLInputElement>('tkSearch').value = ''; this.paintList(false) }
          this.jumpTo(message.id)
        }
        body.appendChild(b)
      }
      if (!body.childElementCount) body.appendChild(el('p', 'tk-dim', t('Nothing is pinned in this channel.')))
    }
    fill()
    d.open()
    ;(body.querySelector<HTMLElement>('.tk-hit') ?? done).focus()
    whileOpen(this.store, body, () => {
      const had = body.contains(document.activeElement)
      fill()
      if (had) (body.querySelector<HTMLElement>('.tk-hit') ?? done).focus()
    })
  }

  private pin(id: string): void {
    let res = ''
    this.store.commit(() => { res = togglePin(this.store.doc, id, authorId()) })
    if (res === 'full') this.status(t('This channel already has {n} pinned messages. Unpin one first.', { n: MAX_PINS }))
  }

  /** What a module outside the view adds to every message row and after
   *  every paint (saved.ts). Set with `extend`, which redraws the rows. */
  private rowExtra: ((art: HTMLElement, m: Message, editing: boolean) => void) | null = null
  private afterPaint: (() => void) | null = null
  extend(rowExtra: (art: HTMLElement, m: Message, editing: boolean) => void, afterPaint: () => void): void {
    this.rowExtra = rowExtra
    this.afterPaint = afterPaint
    this.rows.clear()
    this.paneRows.clear()
    this.paint(false)
  }

  // ───────────────────────────────────────────────────────────── forwards
  //
  // The dialog, the card and the #channel links are forwardui.ts; the format
  // is forward.ts. These are the View's ends of them.

  /** What a row needs beyond the message for its #links and its card. */
  private fwdOpts(m: Message): Pick<RowOpts, 'chans' | 'fwd'> {
    const names = this.store.doc.channels.map((c) => c.name)
    const f = fwdView(this.store.doc, m)
    const chans = channelRefs(f ? commentOf(m) + '\n' + f.text : m.text, names)
    return { ...(chans.length ? { chans } : {}), ...(f ? { fwd: f } : {}) }
  }

  private fwdCardOf(f: FwdView): HTMLElement {
    const when = f.at ? (dayLabel(f.at) + ' ' + clock(f.at)).trim() : ''
    const chans = channelRefs(f.text, this.store.doc.channels.map((c) => c.name))
    return fwdCard(f, (into) => renderBlocks(into, parse(f.text), [], chans), (id) => this.openMessage(id), when)
  }

  private forward(id: string): void {
    if (!authorName()) { this.askName(() => this.forward(id)); return }
    openForward({ store: this.store, status: (s) => this.status(s) }, id)
  }

  /** Bring a message on screen, in whichever channel it is. */
  private openMessage(id: string): void {
    const hit = findMessage(this.store.doc, id)
    if (!hit) return
    if (hit.channel.id !== this.store.channelId) this.store.openChannel(hit.channel.id)
    else if (this.query) { this.query = ''; this.$<HTMLInputElement>('tkSearch').value = ''; this.paintList(false) }
    this.jumpTo(id)
  }

  private dividers = new Map<string, HTMLElement>()
  private divider(label: string, key: string, cls = ''): HTMLElement {
    let d = this.dividers.get(key)
    if (!d) {
      d = el('div', 'tk-day ' + cls)
      d.appendChild(el('span'))
      this.dividers.set(key, d)
    }
    d.firstElementChild!.textContent = label
    return d
  }

  private row(ch: Channel, m: Message, cont: boolean, reacts: Array<{ emoji: string; by: string[] }>, parent: Message | undefined, editing: boolean, opts: RowOpts): HTMLElement {
    const self = authorId()
    const own = m.by === self
    const art = el('article', 'tk-msg' + (cont ? ' cont' : '') + (own ? ' own' : '') + (mentionsOf(m).includes(self) ? ' mention-me' : ''))
    art.dataset.id = m.id
    // reachable from the keyboard: one message in a list takes Tab, the
    // arrows move between them (rove), and a focused message shows its
    // controls, as a hovered one does
    art.tabIndex = -1
    const gutter = el('div', 'tk-gutter')
    if (cont) {
      const tm = el('time', 'tk-time-mini', clock(m.at))
      gutter.appendChild(tm)
      // a follow-on message draws no name; a screen reader still says whose it is
      gutter.appendChild(el('span', 'tk-sr', claimedName(m.name) || t('Someone')))
    } else gutter.appendChild(this.avatar(m.by, m.name))
    art.appendChild(gutter)

    const body = el('div', 'tk-body')
    if (opts.pinned) {
      art.classList.add('pinned')
      const mark = el('div', 'tk-pinned')
      mark.innerHTML = ICON.pin // a constant
      mark.appendChild(el('span', '', t('Pinned')))
      body.appendChild(mark)
    }
    if (!cont) {
      const meta = el('div', 'tk-meta')
      // tick marks removed (vouchstate.ts claimedName): a ✓ beside this name
      // is people.ts's alone, never one a typed name draws
      meta.appendChild(el('b', 'tk-name', claimedName(m.name) || t('Someone')))
      meta.appendChild(timeEl(m.at, 'tk-time'))
      const imported = importBadge(m)
      if (imported) meta.appendChild(imported)
      body.appendChild(meta)
    }
    if (m.re && !opts.noQuote) {
      const re = el('button', 'tk-re')
      re.type = 'button'
      if (parent) {
        re.appendChild(el('b', '', claimedName(parent.name) || t('Someone')))
        re.appendChild(el('span', '', gist(parent, 90)))
        re.onclick = () => this.jumpTo(parent.id)
        re.dataset.ctl = 'quote'
      } else {
        re.appendChild(el('span', '', t('a message that was deleted')))
        re.disabled = true
      }
      body.appendChild(re)
    }

    // a forward shows its sender's comment, then the card (forwardui.ts)
    const said = opts.fwd ? commentOf(m) : m.text
    if (editing) body.appendChild(this.editBox(m))
    else if (opts.fwd ? said.trim() : !textIsQuestion(m)) {
      const text = el('div', 'tk-text')
      renderBlocks(text, parse(said), opts.names, opts.chans)
      if (m.edited) text.appendChild(el('span', 'tk-edited', ' ' + t('(edited)')))
      body.appendChild(text)
    }
    const card = opts.fwd && body.appendChild(this.fwdCardOf(opts.fwd))
    const files = filesOf(m)
    if (files.length) (card || body).appendChild(fileList(this.store.doc, files, (url, name, save) => this.zoom(url, name, save)))
    const poll = pollCard(this.store.doc, m, {
      self, readOnly: this.store.readOnly, vote: (i) => this.store.commit(() => { vote(this.store.doc, m.id, i, self) }),
      nameOf: (by) => (by === self ? authorName() || t('You') : this.known().get(by)?.at(-1)) || t('Someone'),
    })
    if (poll) body.appendChild(poll)

    if (reacts.length) {
      const bar = el('div', 'tk-reacts')
      for (const r of reacts) {
        const chip = el('button', 'tk-chip' + (r.by.includes(self) ? ' mine' : ''))
        chip.type = 'button'
        chip.appendChild(el('span', '', r.emoji))
        chip.appendChild(el('span', 'tk-chip-n', String(r.by.length)))
        chip.disabled = this.store.readOnly
        chip.onclick = () => this.react(m.id, r.emoji)
        chip.dataset.ctl = 'react:' + r.emoji // compared as a string, never a selector
        this.emo.who(chip, r.emoji, r.by)
        bar.appendChild(chip)
      }
      body.appendChild(bar)
    }
    if (opts.thread) {
      const { n, last } = opts.thread
      const when = dayKey(last) && dayKey(last) === dayKey(Date.now()) ? clock(last) : stamp(last)
      const open = el('button', 'tk-thread-link', n === 1
        ? t('1 reply · last reply {time}', { time: when })
        : t('{n} replies · last reply {time}', { n, time: when }))
      open.type = 'button'
      open.title = t('Open thread')
      open.onclick = () => this.openThread(m.id)
      open.dataset.ctl = 'thread'
      body.appendChild(open)
    }
    art.appendChild(body)

    if (!this.store.readOnly && !editing) {
      const acts = el('div', 'tk-acts')
      // each control names what it does (data-ctl), so the focus finds it
      // again when the row is redrawn (focuskeep.ts)
      const act = (icon: string, tip: string, run: () => void, ctl: string): HTMLButtonElement => {
        const b = el('button', 'tk-act')
        b.type = 'button'
        b.dataset.ctl = ctl
        b.innerHTML = icon // a constant from ICON
        b.title = tip
        b.setAttribute('aria-label', tip)
        b.onclick = run
        acts.appendChild(b)
        return b
      }
      const smile = act(ICON.smile, t('React'), () => {
        const open = acts.querySelector('.tk-picker')
        if (open) open.remove()
        else acts.appendChild(this.quickReactions(m.id))
      }, 'react')
      smile.classList.add('tk-act-react')
      // in the pane every reply answers the thread: Reply is its composer
      act(ICON.reply, t('Reply'), () => (opts.pane ? this.$<HTMLTextAreaElement>('tkThreadInput').focus() : this.setReply(m.id)), 'reply')
      act(FWD_ICON, t('Forward…'), () => this.forward(m.id), 'forward').classList.add('tk-act-fwd')
      const pin = act(ICON.pin, t('Pin'), () => this.pin(m.id), 'pin')
      pin.classList.add('tk-act-pin')
      pin.setAttribute('aria-pressed', String(!!opts.pinned))
      if (opts.pinned) pin.title = t('Unpin')
      if (own) {
        act(ICON.edit, t('Edit'), () => this.startEdit(m.id, !!opts.pane), 'edit')
        act(ICON.bin, t('Delete'), () => this.confirmDelete(ch, m), 'delete')
      }
      if (own && opts.seen) act(EYE, t('Seen by'), () => this.receipts?.openList(ch.id, m.id), 'seen').classList.add('tk-act-seen')
      art.appendChild(acts)
    }
    this.rowExtra?.(art, m, editing)
    return art
  }

  /** A message's quick row of reactions. */
  private quickReactions(id: string): HTMLElement {
    const pick = el('div', 'tk-picker')
    // chosen: a row drawn again for this very reaction does not open it again
    const done = (): void => { pick.classList.add('done') }
    for (const e of REACTIONS) {
      const b = el('button', '', e)
      b.type = 'button'
      // react first: the repaint finds the focus here, on the emoji, and
      // puts it on the reaction's chip (removing the picker first drops it)
      b.onclick = () => { done(); this.react(id, e); pick.remove() }
      b.dataset.ctl = 'pick:' + e
      pick.appendChild(b)
    }
    pick.appendChild(this.moreReactions(id, () => pick.remove()))
    return pick
  }

  /** `next` takes the place of `old`, the same message drawn again: quick
   *  reactions that were open stay open (somebody else reacted, meanwhile). */
  private carryPicker(old: HTMLElement | undefined, next: HTMLElement, id: string): void {
    if (old?.querySelector('.tk-acts > .tk-picker:not(.done)')) next.querySelector('.tk-acts')?.appendChild(this.quickReactions(id))
  }

  /** ends the edit under way, saved or not */
  private endEdit: (save: boolean) => void = () => {}
  private editPeople: Author[] = []
  private editBox(m: Message): HTMLElement {
    const wrap = el('div', 'tk-editbox')
    const ta = el('textarea')
    // a forward's comment is edited; what it forwarded stays (forward.ts)
    ta.defaultValue = commentOf(m) // what it was, to tell whether anything was written
    ta.value = this.editDrafts.get(m.id) ?? ta.defaultValue
    this.editDrafts.delete(m.id)
    ta.rows = 1
    // whom it mentions, should its text go on in a composer
    const names = this.known()
    this.editPeople = mentionsOf(m).flatMap((by) => (names.get(by) ?? []).map((name) => ({ by, name })))
    this.editKept = false
    this.goneEdit.hide()
    const done = this.endEdit = (save: boolean): void => {
      const text = ta.value
      const inPane = this.editingPane
      if (save && (this.parked || !findMessage(this.store.doc, m.id))) return
      this.editing = null
      this.editingPane = false
      if (save && text.trim() && withComment(m, text) !== m.text) {
        // a mention stays while its @Name is still in the text. An id nobody
        // here has a name for cannot be checked, and is kept.
        const known = this.known()
        const had = mentionsOf(m)
        const keep = had.filter((id) => !known.get(id)?.length
          || mentionIds(text, known.get(id)!.map((name) => ({ by: id, name }))).length)
        this.store.commit(() => { editMessage(this.store.doc, m.id, withComment(m, text), undefined, had.length ? keep : undefined) })
      } else { this.paintList(false); this.paintThread(false) }
      if (inPane && this.threadId) this.$<HTMLTextAreaElement>('tkThreadInput').focus()
      else this.focusInput()
    }
    ta.addEventListener('compositionstart', () => { this.composing = ta })
    ta.addEventListener('compositionend', () => {
      this.composing = null
      // its message went meanwhile: what waited for the word to be finished
      window.setTimeout(() => { if (this.editing === m.id && !findMessage(this.store.doc, m.id)) this.paint(false) })
    })
    ta.onkeydown = (e) => {
      if (e.key === 'Enter' && wrap.classList.contains('gone')) return // a new line: it cannot be saved
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); done(true) }
      else if (e.key === 'Escape') { e.preventDefault(); done(false) }
    }
    ta.oninput = () => this.grow(ta)
    wireFormatKeys(ta)
    wrap.appendChild(ta)
    wrap.appendChild(el('span', 'tk-edit-hint', t('Enter to save · Esc to cancel')))
    wrap.appendChild(this.goneEdit.el)
    queueMicrotask(() => { this.grow(ta); ta.focus(); ta.setSelectionRange(ta.value.length, ta.value.length) })
    return wrap
  }

  private paintSearch(): void {
    // (an edit under way is still there when the search is over)
    this.clearRows(this.rows)
    paintSearchResults(this.$('tkList'), {
      doc: this.store.doc,
      query: this.query,
      me: authorId(),
      pick: (channelId, messageId) => {
        this.store.openChannel(channelId)
        this.query = ''
        this.$<HTMLInputElement>('tkSearch').value = ''
        this.paintList(false)
        this.jumpTo(messageId)
      },
    })
  }

  private jumpTo(id: string): void {
    const ch = channelOf(this.store.doc, this.store.channelId)
    if (!ch) return
    const at = ch.messages.findIndex((m) => m.id === id)
    if (at < 0) return
    if (ch.messages.length - at > this.shown) { this.shown = ch.messages.length - at + 20; this.paintList(false) }
    const row = this.rows.get(id)?.el
    if (!row) return
    row.scrollIntoView({ block: 'center' })
    noteEnd(this.$('tkScroll'))
    row.classList.add('flash')
    window.setTimeout(() => row.classList.remove('flash'), 1400)
  }

  /** What the command registry and the ⌘K switcher may ask of the view
   *  (commands.ts, palette.ts): the actions behind its own buttons, nothing new. */
  actions(): ViewActions {
    const searchBox = (): HTMLInputElement => this.$<HTMLInputElement>('tkSearch')
    return {
      host: this.host,
      shortcuts: () => this.openShortcuts(),
      newChannel: () => this.askChannelName(),
      renameChannel: () => this.askRename(),
      setTopic: () => this.askTopic(),
      openPins: () => this.openPins(),
      pinCount: () => pinsOf(this.store.doc, this.store.channelId).length,
      exportMarkdown: () => this.openExport(),
      setName: () => this.askName(),
      muted: () => isMuted(this.store.doc.docId, this.store.channelId),
      toggleMute: () => this.$('tkMute').click(),
      search: (query) => {
        const box = searchBox()
        if (query !== undefined) { box.value = query; this.query = query; this.paintList(false) }
        box.focus()
        box.select()
      },
      openChannel: (id) => { this.store.openChannel(id); this.root.classList.remove('tk-side-open') },
      show: (channelId, messageId) => {
        this.store.openChannel(channelId)
        this.root.classList.remove('tk-side-open')
        if (this.query) { this.query = ''; searchBox().value = ''; this.paintList(false) }
        this.jumpTo(messageId)
      },
      status: (text) => this.status(text),
    }
  }

  /** Open a channel at one of its messages (a notification was clicked). */
  reveal(channelId: string, id: string): void {
    if (!channelOf(this.store.doc, channelId)) return
    if (this.store.channelId !== channelId) this.store.openChannel(channelId)
    else if (this.query) { this.query = ''; this.$<HTMLInputElement>('tkSearch').value = ''; this.paintList(false) }
    this.jumpTo(id)
  }

  /** Shift+Esc: every channel is read, and the "New" line goes. */
  private markAllRead(): void {
    markAllRead(this.store.doc)
    this.newFrom = readMark(this.store.doc, this.store.channelId)
    this.clearNewPill()
    this.paintList(false)
    this.paintChannels()
    this.status(t('Everything is marked as read'))
  }

  /** Open the channel a message is in and bring it into view (saved.ts: the
   *  Saved list, a reminder, a `#m=` link). False if it is not in this talk. */
  revealMessage(id: string): boolean {
    const ch = this.store.doc.channels.find((c) => c.messages.some((m) => m.id === id))
    if (!ch) return false
    this.store.openChannel(ch.id)
    if (this.query) { this.query = ''; this.$<HTMLInputElement>('tkSearch').value = ''; this.paintList(false) }
    this.jumpTo(id)
    return true
  }

  // ───────────────────────────────────────────────────────────── actions

  private send(): void {
    const input = this.$<HTMLTextAreaElement>('tkInput')
    const text = input.value
    if ((!text.trim() && !this.pend.get(input)?.length) || this.store.readOnly || this.parked) return
    if (!authorName()) { this.askName(() => this.send()); return }
    const re = this.replyTo ?? undefined
    const cmd = parsePollCommand(text)
    if (cmd) { this.sendPoll(cmd, re, input); return }
    const mentions = this.takeMentions(input, text)
    const files = this.takeFiles(input)
    this.store.commit(() => { post(this.store.doc, this.store.channelId, me(), text, re, undefined, mentions, files) })
    input.value = ''
    this.grow(input)
    setDraft(this.store.doc.docId, this.store.channelId, '')
    this.noteTyping(false)
    this.setReply(null, false)
    // what I just wrote is read, and so is everything above it
    markRead(this.store.doc, this.store.channelId)
    this.newFrom = readMark(this.store.doc, this.store.channelId)
    this.paintList(true)
    this.paintChannels()
  }

  /** Post a poll from the composer's command or its dialog. A command that
   *  is not a poll is said so and kept in the composer, never sent as text. */
  private sendPoll(poll: Poll | 'bad' | 'long', re?: string, input?: HTMLTextAreaElement): void {
    if (this.store.readOnly || this.parked) return
    if (poll === 'bad') { this.status(t('A poll needs a question and at least 2 different options: /poll Question? | Option A | Option B')); return }
    if (poll === 'long') { this.status(t('A poll has at most {n} options of {max} characters each.', { n: MAX_POLL_OPTIONS, max: MAX_POLL_OPTION })); return }
    if (!authorName()) { this.askName(() => this.sendPoll(poll, re, input)); return }
    this.store.commit(() => { createPoll(this.store.doc, this.store.channelId, me(), poll.q, poll.options, !!poll.multi, re) })
    if (input) {
      input.value = ''
      this.grow(input)
      if (input.id === 'tkInput') { setDraft(this.store.doc.docId, this.store.channelId, ''); this.setReply(null, false) }
      this.noteTyping(false)
    }
    markRead(this.store.doc, this.store.channelId)
    this.paintList(true)
  }

  // ───────────────────────────────────────────────────────────── threads

  /** root id → how many replies and when the last one was written, for the
   *  roots of a channel that have any. */
  private threadsOf(ch: Channel): Map<string, { n: number; last: number }> {
    const out = new Map<string, { n: number; last: number }>()
    const roots = threadRoots(ch)
    for (const m of ch.messages) {
      const root = roots.get(m.id)!
      if (root === m.id) continue
      const th = out.get(root) ?? { n: 0, last: 0 }
      th.n++
      th.last = m.at
      out.set(root, th)
    }
    return out
  }

  private buildThread(): void {
    const pane = this.$('tkThread')
    const head = el('header', 'tk-chan-head')
    const back = el('button', 'tk-btn tk-icon tk-thread-back', '←')
    back.type = 'button'
    back.id = 'tkThreadBack'
    const close = el('button', 'tk-btn tk-icon tk-thread-close', '×')
    close.type = 'button'
    close.id = 'tkThreadClose'
    back.onclick = close.onclick = () => this.closeThread()
    const title = el('h2', 'tk-chan-name')
    title.id = 'tkThreadTitle'
    const where = el('span', 'tk-thread-where')
    where.id = 'tkThreadWhere'
    head.append(back, title, where, close)
    const scroll = el('div', 'tk-scroll')
    scroll.id = 'tkThreadScroll'
    const list = el('div', 'tk-list')
    list.id = 'tkThreadList'
    this.wireRove(list)
    scroll.appendChild(list)
    const form = el('form', 'tk-composer')
    form.id = 'tkThreadComposer'
    const input = el('textarea')
    input.id = 'tkThreadInput'
    input.rows = 1
    const send = el('button', 'tk-btn tk-primary tk-icon')
    send.type = 'submit'
    send.id = 'tkThreadSend'
    send.innerHTML = ICON.send // a constant
    form.append(input, send)
    form.onsubmit = (e) => { e.preventDefault(); this.sendThread() }
    input.onkeydown = (e) => {
      if (this.atKey(e) || this.emo.key(e) || this.parked || this.threadGone) return
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) { e.preventDefault(); this.sendThread() }
      else if (e.key === 'ArrowUp' && !input.value) { this.editLastOwn(true); e.preventDefault() }
    }
    input.oninput = () => {
      this.grow(input)
      this.noteTyping(!!input.value)
      this.atInput(input)
      this.emo.input(input)
      if (this.parked || this.threadGone) this.paintGone()
    }
    input.onblur = () => { this.atClose(); this.emo.acClose() }
    const pending = el('div', 'tk-pending')
    pending.id = 'tkThreadPending'
    pending.hidden = true
    this.wireAttach(form, input, pending, 'tkThread')
    this.emo.composerButton(form, input, 'tkThread')
    wireComposer(form, input)
    wireChannelPicker(input, () => this.store.doc, () => this.store.readOnly)
    followImages(scroll)
    const reach = el('p', 'tk-reach tk-reach-thread')
    reach.id = 'tkThreadReach'
    reach.setAttribute('aria-hidden', 'true') // the field is described by tkReach, which says the same
    pane.append(head, scroll, this.gonePane.el, pending, reach, form)
    this.$('tkGoneAt').replaceWith(this.goneMain.el)
  }

  /** What is written in the open thread leaves the field with the thread, or it
   *  would be sent to the next one opened; it is there again with this one. */
  private stowReply(): void {
    const input = this.$<HTMLTextAreaElement>('tkThreadInput')
    if (this.threadId && input.value) this.threadDrafts.set(this.threadId, input.value)
    else if (this.threadId) this.threadDrafts.delete(this.threadId)
    input.value = ''
    this.grow(input)
  }

  private openThread(id: string): void {
    if (id !== this.threadId) {
      this.stowReply()
      if (this.editingPane) this.stowEdit()
      this.takeFiles(this.$<HTMLTextAreaElement>('tkThreadInput'))
      this.threadGone = false
      this.threadId = id
      const input = this.$<HTMLTextAreaElement>('tkThreadInput')
      input.value = this.threadDrafts.get(id) ?? ''
    }
    this.clearRows(this.paneRows)
    this.paintThread(true)
    this.grow(this.$('tkThreadInput'))
    this.paintGone()
    if (this.threadId && !this.store.readOnly) this.$<HTMLTextAreaElement>('tkThreadInput').focus()
  }

  private closeThread(focus = true): void {
    if (!this.threadId) return
    const inside = this.$('tkThread').contains(document.activeElement)
    this.stowReply()
    this.threadId = null
    this.threadGone = false
    if (this.editingPane) this.stowEdit()
    this.takeFiles(this.$<HTMLTextAreaElement>('tkThreadInput'))
    this.atClose()
    this.paintThread(false)
    this.paintGone()
    if (focus && inside) this.focusInput()
  }

  private paintThread(mine: boolean): void {
    const pane = this.$('tkThread')
    const doc = this.store.doc
    const ch = channelOf(doc, this.store.channelId)
    const msgs = this.threadId && ch ? threadOf(doc, this.threadId) : []
    // the root is gone (deleted, or its channel is): there is no thread to show
    if (!ch || !msgs.length || msgs[0].id !== this.threadId || !ch.messages.includes(msgs[0])) {
      const list = this.$('tkThreadList')
      const inEdit = !!this.editing && this.editingPane
      if (inEdit && !this.editDirty()) { this.editing = null; this.editingPane = false }
      // something is being written in it: it stays, and says so ("gone")
      if (this.threadId && (this.threadGone || this.editDirtyIn(true) || this.holds(this.$('tkThreadInput')))) {
        this.threadGone = true
        const row = this.editing && this.editingPane ? this.paneRows.get(this.editing)?.el : undefined
    for (const id of [...this.paneRows.keys()]) if (!row || id !== this.editing) this.paneRows.delete(id)
        place(list, row ? [row] : [])
        return
      }
      const lost = !!this.threadId && pane.contains(document.activeElement)
      if (this.threadId) this.threadDrafts.delete(this.threadId) // (nothing is in it)
      if (lost && !this.parked) this.status(t('The first message of this thread was deleted.'))
      this.threadId = null
      this.threadGone = false
      this.paneRows.clear()
      pane.hidden = true
      this.root.classList.remove('tk-thread-open')
      list.replaceChildren()
      // not to the channel's composer: what is typed on would be posted there
      if (lost) this.focusList()
      return
    }
    this.threadGone = false
    pane.hidden = false
    this.root.classList.add('tk-thread-open')
    pane.setAttribute('aria-label', t('Thread'))
    this.$('tkThreadTitle').textContent = t('Thread')
    this.$('tkThreadWhere').textContent = '#' + ch.name
    for (const [id, label] of [['tkThreadBack', t('Back')], ['tkThreadClose', t('Close thread')]]) {
      this.$(id).title = label
      this.$(id).setAttribute('aria-label', label)
    }
    const input = this.$<HTMLTextAreaElement>('tkThreadInput')
    input.placeholder = t('Reply in thread')
    input.setAttribute('aria-label', input.placeholder)
    input.setAttribute('aria-describedby', 'tkReach')
    this.$('tkThreadSend').title = t('Send (Enter)')
    this.$('tkThreadSend').setAttribute('aria-label', t('Send'))
    this.$('tkThreadComposer').hidden = this.store.readOnly

    const scroll = this.$('tkThreadScroll')
    const wasAtEnd = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48
    const self = authorId()
    const known = this.known()
    const rootId = msgs[0].id
    const edited = this.editing && this.editingPane && !msgs.some((m) => m.id === this.editing)
      ? this.lostEdit(this.$('tkThreadInput'), !this.parked) : null
    const want: HTMLElement[] = []
    const live = new Set<string>()
    const reactIdx = reactionIndex(doc)
    const byId = messageIndex(ch)
    msgs.forEach((m, i) => {
      const reacts = reactionsIn(reactIdx, m.id)
      const parent = m.re ? byId.get(m.re) : undefined
      const editing = this.editing === m.id && this.editingPane
      const opts: RowOpts = { names: this.namesFor(m, known), pane: true, noQuote: i === 0 || m.re === rootId, pinned: isPinned(doc, m.id), ...this.fwdOpts(m) }
      const sig = JSON.stringify([m.text, m.name, m.at, m.edited ?? 0, reacts, opts.noQuote ? '' : parent ? [parent.name, parent.text] : m.re ? 'gone' : '', editing, m.by === self, this.store.readOnly, opts, mentionsOf(m).includes(self), fileStamp(doc, filesOf(m)), pollSig(doc, m)])
      let row = this.paneRows.get(m.id)
      if (!row || row.sig !== sig) {
        if (row && editing && row.el.querySelector('.tk-editbox')) row.sig = sig
        else {
          const old = row?.el
          row = { el: this.row(ch, m, false, reacts, parent, editing, opts), sig }
          this.carryPicker(old, row.el, m.id)
          this.paneRows.set(m.id, row)
        }
      }
      live.add(m.id)
      want.push(row.el)
      if (i === 0) {
        const n = msgs.length - 1
        want.push(this.divider(n === 1 ? t('1 reply') : t('{n} replies', { n }), 'thread', 'tk-thread-count'))
      }
    })
    if (edited) { this.keepRow(want, edited); live.add(this.editing!) }
    for (const id of [...this.paneRows.keys()]) if (!live.has(id)) this.paneRows.delete(id)
    const held = holdFocus(this.$('tkThreadList'))
    place(this.$('tkThreadList'), want)
    rove(this.$('tkThreadList'))
    if (mine || wasAtEnd) { scroll.scrollTop = scroll.scrollHeight; noteEnd(scroll) }
    restoreFocus(this.$('tkThreadList'), held, () => this.focusThreadInput())
  }

  private sendThread(): void {
    const input = this.$<HTMLTextAreaElement>('tkThreadInput')
    const text = input.value
    const root = this.threadId
    if ((!text.trim() && !this.pend.get(input)?.length) || this.store.readOnly || !root || this.parked || this.threadGone) return
    if (!authorName()) { this.askName(() => this.sendThread()); return }
    const cmd = parsePollCommand(text)
    if (cmd) { this.sendPoll(cmd, root, input); return }
    const mentions = this.takeMentions(input, text)
    const files = this.takeFiles(input)
    this.store.commit(() => { post(this.store.doc, this.store.channelId, me(), text, root, undefined, mentions, files) })
    this.threadDrafts.delete(root)
    input.value = ''
    this.grow(input)
    this.noteTyping(false)
  }

  // ───────────────────────────────────────────────────────────── mentions
  //
  // A name in the list, and a name in a highlighted mention, is something a
  // peer wrote: it is put on screen with textContent, like every other name.

  /** Everyone this copy has a name for: author id → names, the newest last.
   *  From the messages in the talk, the people here now, and this reader. */
  private known(): Map<string, string[]> {
    if (this.peopleMemo?.rev !== this.store.revision) this.peopleMemo = { rev: this.store.revision, map: people(this.store.doc) }
    const out = new Map(this.peopleMemo.map)
    const add = (by: string | undefined, name: string): void => {
      if (!by || !name) return
      out.set(by, [...(out.get(by) ?? []).filter((n) => n !== name), name])
    }
    for (const p of this.host.peers()) add(p.by, p.name)
    add(authorId(), authorName())
    return out
  }

  private namesFor(m: Message, known: Map<string, string[]>): string[] {
    return mentionsOf(m).flatMap((id) => known.get(id) ?? [])
  }

  /** The mentions to store with `text`, from what was picked in `input`. */
  private takeMentions(input: HTMLTextAreaElement, text: string): string[] {
    const ids = mentionIds(text, this.picks.get(input) ?? [])
    this.picks.delete(input)
    return ids
  }

  /** Called as a composer's text changes: open, refill or close the @ list. */
  private atInput(input: HTMLTextAreaElement): void {
    const before = input.value.slice(0, input.selectionStart)
    const m = /(?:^|[^\p{L}\p{N}_@])@([^\s@]{0,40})$/u.exec(before)
    if (!m || this.store.readOnly) { this.atClose(); return }
    const q = m[1].toLowerCase()
    const self = authorId()
    const items = [...this.known()]
      .filter(([by]) => by !== self)
      .map(([by, names]) => ({ by, name: names.at(-1)! }))
      .filter((p) => p.name.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name))
      .slice(0, 8)
    if (!items.length) { this.atClose(); return }
    let box = this.at?.input === input ? this.at.box : null
    if (!box) {
      this.atClose()
      box = el('div', 'tk-mentions')
      box.setAttribute('role', 'listbox')
      box.setAttribute('aria-label', t('People to mention'))
      input.parentElement!.appendChild(box)
    }
    const on = Math.min(this.at?.input === input ? this.at.on : 0, items.length - 1)
    this.at = { input, box, items, on }
    box.replaceChildren(...items.map((p, i) => {
      const b = el('button', 'tk-mention' + (i === on ? ' on' : ''))
      b.type = 'button'
      b.setAttribute('role', 'option')
      b.setAttribute('aria-selected', String(i === on))
      b.appendChild(this.avatar(p.by, p.name))
      b.appendChild(el('span', '', p.name))
      b.onmousedown = (e) => e.preventDefault() // the composer keeps its focus
      b.onclick = () => this.atPick(i)
      return b
    }))
  }

  /** A key pressed in a composer while the @ list is open. True: it was the list's. */
  private atKey(e: KeyboardEvent): boolean {
    const at = this.at
    if (!at || e.isComposing) return false
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      at.on = (at.on + (e.key === 'ArrowDown' ? 1 : at.items.length - 1)) % at.items.length
      ;[...at.box.children].forEach((b, i) => {
        b.classList.toggle('on', i === at.on)
        b.setAttribute('aria-selected', String(i === at.on))
      })
    } else if (e.key === 'Enter' || e.key === 'Tab') this.atPick(at.on)
    else if (e.key === 'Escape') this.atClose()
    else return false
    e.preventDefault()
    return true
  }

  private atPick(i: number): void {
    const at = this.at
    const p = at?.items[i]
    if (!at || !p) return
    const { input } = at
    const caret = input.selectionStart
    const start = input.value.lastIndexOf('@', caret - 1)
    this.atClose()
    if (start < 0) return
    const put = '@' + p.name + ' '
    input.value = input.value.slice(0, start) + put + input.value.slice(caret)
    input.setSelectionRange(start + put.length, start + put.length)
    this.picks.set(input, [...(this.picks.get(input) ?? []), p])
    input.focus()
    input.dispatchEvent(new Event('input')) // grow, draft: as if it had been typed
  }

  private atClose(): void {
    this.at?.box.remove()
    this.at = null
  }

  /** Any emoji, the picker, the :shortcode: list and "who reacted" (emoji.ts). */
  private emo = new EmojiUi({
    docId: () => this.store.doc.docId,
    readOnly: () => this.store.readOnly,
    nameOf: (id) => this.known().get(id)?.at(-1) ?? '',
    self: () => authorId(),
  })

  /** The quick row's last button: every other emoji, in the picker. */
  private moreReactions(id: string, done: () => void): HTMLButtonElement {
    const b = el('button', 'tk-picker-more', '+')
    b.type = 'button'
    b.dataset.ctl = 'pick-more' // focuskeep.ts
    b.title = t('More reactions')
    b.setAttribute('aria-label', t('More reactions'))
    b.setAttribute('aria-haspopup', 'dialog')
    b.onclick = () => {
      const anchor = b.closest('.tk-msg')?.querySelector<HTMLElement>('.tk-act-react') ?? b
      done()
      this.emo.open(anchor, (emoji) => this.react(id, emoji))
    }
    return b
  }

  private react(id: string, emoji: string): void {
    let done = false
    this.store.commit(() => { done = toggleReact(this.store.doc, id, emoji, authorId()) })
    if (!done && reactionsOf(this.store.doc, id).length >= MAX_REACTIONS) this.status(t('A message holds at most {n} different reactions.', { n: MAX_REACTIONS }))
  }

  /** ↑ in an empty composer: edit your own last message there, the
   *  channel's or (pane) the open thread's. Someone else's is never offered. */
  private editLastOwn(pane = false): void {
    const ch = channelOf(this.store.doc, this.store.channelId)
    const self = authorId()
    const msgs = pane ? (this.threadId && ch ? threadOf(this.store.doc, this.threadId) : []) : ch?.messages ?? []
    const last = msgs.slice().reverse().find((m) => m.by === self)
    if (!last) return
    this.startEdit(last.id, pane)
  }

  private setReply(id: string | null, focus = true): void {
    this.replyTo = id
    const bar = this.$('tkReplying')
    bar.replaceChildren()
    const ch = channelOf(this.store.doc, this.store.channelId)
    const m = id ? ch?.messages.find((x) => x.id === id) : undefined
    bar.hidden = !m
    if (m) {
      bar.appendChild(el('span', '', t('Replying to {name}', { name: claimedName(m.name) || t('Someone') })))
      bar.appendChild(el('span', 'tk-replying-text', gist(m, 80)))
      const x = el('button', 'tk-btn tk-icon', '×')
      x.type = 'button'
      x.title = t('Cancel reply')
      x.setAttribute('aria-label', t('Cancel reply'))
      x.onclick = () => this.setReply(null)
      bar.appendChild(x)
    }
    if (focus) this.focusInput()
  }

  // ───────────────────────────────────────────────────────────── dialogs

  private prompt(title: string, label: string, value: string, okLabel: string, run: (v: string) => void, extra?: (close: () => void) => HTMLElement): void {
    const body = el('div', 'tk-form')
    const lab = el('label', '', label)
    const input = el('input')
    input.type = 'text'
    input.value = value
    input.maxLength = 200
    lab.appendChild(input)
    body.appendChild(lab)
    const cancel = el('button', 'tk-btn', t('Cancel'))
    cancel.type = 'button'
    const ok = el('button', 'tk-btn tk-primary', okLabel)
    ok.type = 'button'
    if (extra) body.appendChild(extra(() => d.close()))
    const d = createDialog({ title, content: body, actions: [cancel, ok] })
    const go = (): void => { d.close(); run(input.value) }
    cancel.onclick = () => d.close()
    ok.onclick = go
    input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
    d.open()
    input.focus()
    input.select()
  }

  private askName(then?: () => void): void {
    this.prompt(t('Your name'), t('Shown beside your messages and to people here now'), authorName(), t('Save'), (v) => {
      if (!v.trim()) return
      setAuthorName(v)
      this.host.nameChanged()
      then?.()
    })
  }

  private askChannelName(): void {
    this.prompt(t('New channel'), t('Name'), '', t('Create'), (v) => {
      let made: Channel | null = null
      this.store.commit(() => { made = addChannel(this.store.doc, v) })
      const ch = made as Channel | null
      if (ch) { this.store.openChannel(ch.id); this.setDrawer(false) }
    })
  }

  private askRename(): void {
    if (this.store.readOnly) return
    const ch = channelOf(this.store.doc, this.store.channelId)
    if (!ch) return
    const removal = (close: () => void): HTMLElement => {
      const del = el('button', 'tk-btn tk-danger', t('Delete this channel…'))
      del.type = 'button'
      del.hidden = this.store.doc.channels.length <= 1
      del.onclick = () => {
        close()
        this.confirm(
          t('Delete #{name}?', { name: ch.name }),
          t('Its {n} message(s) are deleted for everyone in this talk.', { n: ch.messages.length }),
          t('Delete channel'),
          () => this.store.commit(() => { deleteChannel(this.store.doc, ch.id) }),
        )
      }
      return del
    }
    this.prompt(t('Rename channel'), t('Name'), ch.name, t('Rename'), (v) => {
      if (!channelOf(this.store.doc, ch.id)) { this.status(t('This channel was deleted.')); return }
      this.store.commit(() => { renameChannel(this.store.doc, ch.id, v) })
    }, removal)
  }

  private askTopic(): void {
    const ch = channelOf(this.store.doc, this.store.channelId)
    if (!ch || this.store.readOnly) return
    this.prompt(t('Topic of #{name}', { name: ch.name }), t('What this channel is for'), ch.topic ?? '', t('Save'), (v) => {
      if (!channelOf(this.store.doc, ch.id)) { this.status(t('This channel was deleted.')); return }
      this.store.commit(() => { setTopic(this.store.doc, ch.id, v) })
    }, (close) => {
      // the channel's other setting: its disappearing messages (disappear.ts)
      const ttl = el('button', 'tk-btn tk-ttl-open', t('Disappearing messages…'))
      ttl.type = 'button'
      ttl.onclick = () => { close(); openTtl(this.store, ch.id) }
      return ttl
    })
  }

  /** `still`: what it asks about is still here; once it is not, it closes. */
  private confirm(title: string, text: string, okLabel: string, run: () => void, onClose?: () => void, still?: () => boolean): void {
    const body = el('div', 'tk-form')
    body.appendChild(el('p', '', text))
    const cancel = el('button', 'tk-btn', t('Cancel'))
    cancel.type = 'button'
    const ok = el('button', 'tk-btn tk-danger', okLabel)
    ok.type = 'button'
    const d = createDialog({ title, content: body, actions: [cancel, ok], dismissOnBackdrop: false, onClose })
    cancel.onclick = () => d.close()
    ok.onclick = () => { d.close(); run() }
    d.open()
    ok.focus()
    if (still) whileOpen(this.store, body, () => { if (!still()) d.close() })
  }

  /** "Message deleted · Undo" (undotoast.ts), made on the first delete */
  private undoBar?: MessageUndo

  private confirmDelete(_ch: Channel, m: Message): void {
    // the focus is on this message's Delete button: the dialog hands it back
    // there, and the delete then moves it to a neighbouring row (focuskeep.ts)
    const from = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const list = from?.closest<HTMLElement>('#tkList, #tkThreadList') ?? null
    const held = list ? holdFocus(list) : null
    if (from && held) keepDrawn(from)
    const back = (): void => { if (list) restoreFocus(list, held, () => (list.id === 'tkThreadList' ? this.focusThreadInput() : this.focusInput())) }
    // cancelled after a peer redrew the row, the dialog cannot hand the focus
    // back (its opener is gone): `back` puts it on the new row's Delete
    this.confirm(t('Delete this message?'), gist(m, 160), t('Delete'), () => {
      this.undoBar ??= new MessageUndo(this.store, this.root.querySelector<HTMLElement>('.tk-chan')!, (s) => this.status(s))
      this.undoBar.remove(m.id)
      back()
    }, back, () => !!findMessage(this.store.doc, m.id))
  }

  private openExport(): void {
    const body = el('div', 'tk-form')
    body.appendChild(el('p', '', t('A Markdown file of the conversation. Dates and times are written in UTC, so it reads the same for everyone.')))
    const cancel = el('button', 'tk-btn', t('Cancel'))
    cancel.type = 'button'
    const one = el('button', 'tk-btn', t('This channel'))
    one.type = 'button'
    const all = el('button', 'tk-btn tk-primary', t('Every channel'))
    all.type = 'button'
    const d = createDialog({ title: t('Export as Markdown'), content: body, actions: [cancel, one, all] })
    cancel.onclick = () => d.close()
    one.onclick = () => { d.close(); this.host.exportMarkdown('channel') }
    all.onclick = () => { d.close(); this.host.exportMarkdown('all') }
    d.open()
  }
}

// ─────────────────────────────────────────────────────────────── rendering

/** Build the nodes for a message's blocks. Text only, node by node. */
export function renderBlocks(into: HTMLElement, blocks: Block[], names: string[] = [], chans: string[] = []): void {
  let list: HTMLElement | null = null
  for (const b of blocks) {
    if (b.t === 'li') {
      if (!list) { list = el('ul'); into.appendChild(list) }
      const li = el('li')
      renderInline(li, b.c, names, chans)
      list.appendChild(li)
      continue
    }
    list = null
    if (b.t === 'pre') {
      const pre = el('pre')
      pre.appendChild(el('code', '', b.v))
      into.appendChild(pre)
    } else {
      const p = el(b.t === 'quote' ? 'blockquote' : 'p')
      renderInline(p, b.c, names, chans)
      into.appendChild(p)
    }
  }
}

function renderInline(into: HTMLElement, nodes: Inline[], names: string[], chans: string[] = []): void {
  for (const n of nodes) {
    if (n.t === 'text') {
      // line breaks inside a paragraph are kept as the author typed them
      const parts = n.v.split('\n')
      parts.forEach((part, i) => {
        if (i) into.appendChild(document.createElement('br'))
        // an `@Name` this message mentions is marked; it is still only text
        for (const run of splitMentions(part, names)) {
          // and a `#name` of a channel here is a link to it (forwardui.ts)
          if (run.name === undefined) appendChannelRuns(into, run.v, chans)
          else into.appendChild(el('span', 'tk-at', run.v))
        }
      })
    } else if (n.t === 'code') {
      into.appendChild(el('code', '', n.v))
    } else if (n.t === 'link') {
      const a = el('a', '', n.v)
      a.href = n.href
      a.target = '_blank'
      a.rel = 'noopener noreferrer nofollow'
      into.appendChild(a)
    } else {
      const tag = n.t === 'b' ? 'strong' : n.t === 'i' ? 'em' : 's'
      const node = el(tag)
      renderInline(node, n.c, names, chans)
      into.appendChild(node)
    }
  }
}

/** A message in a few words: its text, or the name of what it carries. */
const gist = (m: Message, max: number): string => plain(m.text, max) || shownFileName(filesOf(m)[0]?.name).slice(0, max)
