// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Who else is in this space, and how to let them in.
//
// The engine has been wired since sync/session.ts; what was missing is any way
// to SEE it. A live session nobody can observe is indistinguishable from a
// broken one — you cannot tell "nobody is here" from "sync is down", and the
// first thing anyone does when a colleague's edit does not appear is save a
// copy, which is how two files start.
//
// Three surfaces, in the order they matter:
//
//  1. THE PAGE TREE. This is the one that is not a copy of slides. A deck is a
//     single canvas, so slides paints cursors on it; a space is a TREE, and
//     the useful question is not "where is your caret" but "which page is
//     everyone in". A dot on the page in the sidebar answers it at a glance,
//     costs one span per person, and is the thing that makes a shared space
//     feel inhabited rather than merely synced.
//
//  2. A LIVE BUTTON that reports state honestly, including "off".
//
//  3. A PANEL behind it: your name, who is here, and the way to invite someone.
//
// Notices and arrivals go through the topbar's existing status line rather
// than a new toast system — it already exists, it already clears itself, and a
// second transient-message mechanism in one app is one too many.

import { t, locale } from './i18n.ts'
import { ICONS } from './icons.ts'
import type { Store } from './store.ts'
import type { SyncSession } from './sync/session.ts'
import { sharingOn, neverShared, onlineTransport, joinFromDoc, stopSharing, rotateKeys, cachedMemberPub, DEFAULT_SYNC_HOST } from '../../kernel/src/sync/online.ts'
import { offlineEnabled, onOfflineSwitch, relayReachable } from '../../kernel/src/net.ts'
import { setTypedName, typedName } from '../../kernel/src/author.ts'
import { decoratePeer, decorateSelf, vouchAgent, vouchOpen } from '../../kernel/src/ui/vouch.ts'
import { shownName } from '../../kernel/src/ui/vouchstate.ts'
import { canWrite, fingerprint, isOwner, isReaderCopy, type ShareKind } from './share.ts'

export interface Peerish {
  actor: string
  name: string
  color: string
  /** the page this person is on — `slide` on the wire, for the reason the kernel records */
  slide: string
  /**
   * The public key this person's copy SIGNS with, when it has one.
   *
   * A name is a claim (localStorage, typed by its owner), and so is a `pub` as
   * it arrives: ask `session.keyProven(actor, pub)` before treating it as this
   * person's. It is what Remove revokes: an actor is one tab, a key is one device.
   */
  pub?: string
  role?: 'owner' | 'editor' | 'viewer'
  /** `name` is their bento/id address: they typed none (kernel PresenceInfo) */
  unnamed?: true
}

const el = (tag: string, cls = '', text = ''): HTMLElement => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** First letter of a name, for the dot. Grapheme-safe enough for one glyph. */
export const initial = (name: string): string => [...(name || '?').trim()][0] ?? '?'

/**
 * The people on a given page, for the sidebar.
 *
 * Exported and pure so it can be tested without a DOM: this is the only piece
 * of the UI with logic worth pinning.
 */
export function peersOnPage(peers: Peerish[], pageId: string): Peerish[] {
  return peers.filter((p) => p.slide === pageId)
}

/** Host hooks the editor provides; keeps this module out of editor internals. */
export interface CollabUiHost {
  store: Store
  session: SyncSession
  /** the topbar's transient message line */
  status(msg: string): void
  /** repaint the page tree (presence dots live there) */
  paintTree(): void
  /** open a popover anchored to a control */
  popover(anchor: HTMLElement, build: (pop: HTMLElement, close: () => void) => void): void
  /** navigate, for "click a person to go where they are" */
  goToPage(id: string): void
  /**
   * Save a copy that carries a SCOPED capability — an owner-signed invite, or
   * a view-only follower. Never the open document: see share.ts.
   */
  shareCopy(kind: ShareKind): void
  /**
   * Connect to the live session WITHOUT saving a new copy.
   *
   * The editor owns it rather than this module because sharing a copy has to
   * do it first, and two call sites arming the same session from two places is
   * how "Start" and "Invite" end up disagreeing about whether it is on.
   */
  goLive(): Promise<void>
  /** the connection to the relay is there, or not */
  linked?(on: boolean): void
}

export class CollabUi {
  private static descSeq = 0
  private host: CollabUiHost
  private btn: HTMLButtonElement | null = null
  private known = new Map<string, string>()

  constructor(host: CollabUiHost) {
    this.host = host
  }

  /** every peer except this replica */
  peers(): Peerish[] {
    return this.host.session.peers() as unknown as Peerish[]
  }

  /** Presence dots for one page, or null when nobody is there. */
  dotsFor(pageId: string): HTMLElement | null {
    const here = peersOnPage(this.peers(), pageId)
    if (!here.length) return null
    // NOT `sp-here` — the tree already uses that class for the page you are
    // ON, and reusing it would style the wrong thing in the one place both
    // appear. (The same collision cost an afternoon with `sp-ghost`.)
    const wrap = el('span', 'sp-presence')
    // Three, then a count. A page everybody happens to be on must not push the
    // page title out of a 220px sidebar.
    for (const p of here.slice(0, 3)) {
      const name = shownName(p.name, t('Guest')), d = el('span', 'sp-dot', initial(name))
      d.style.backgroundColor = p.color
      d.title = name
      wrap.append(d)
    }
    if (here.length > 3) wrap.append(el('span', 'sp-dot sp-dot-more', `+${here.length - 3}`))
    return wrap
  }

  /** The topbar control. Its LOOK is the state; its label never lies. */
  button(): HTMLButtonElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sp-live'
    b.innerHTML = `<span class="sp-ico">${ICONS.share}</span><span class="sp-btnlabel"></span><span class="sp-live-n"></span>`
    // The word, as slides' "Share" carries it: an icon of two heads is not a
    // name for "share this space". It collapses with the bar's compact tier
    // like every other label; the tooltip still says the state.
    b.querySelector('.sp-btnlabel')!.textContent = t('Share')
    b.addEventListener('click', () => this.openPanel(b))
    this.btn = b
    this.sync()
    return b
  }

  /**
   * What this copy's connection actually is, in one word.
   *
   * FIVE states, not two, and every one of them is a different thing to do
   * next. The button used to answer "on or off", which merges "the relay
   * refused us" into "you have not shared yet" — the one case where the user
   * must act and the one where nothing is wrong.
   *
   *   offline    the hard no-network switch is on; nothing will connect
   *   viewer     this is a view-only copy: it follows, it never sends
   *   live       connected to the relay
   *   connecting dialling, or retrying after a drop — NOT a failure yet
   *   shut       an embedded view whose host lets it reach no relay of this space
   *   off        not shared (peers, if any, are windows on this computer)
   */
  state(): 'offline' | 'shut' | 'viewer' | 'live' | 'connecting' | 'off' {
    if (offlineEnabled()) return 'offline'
    if (!this.canConnect()) return 'shut'
    if (isReaderCopy(this.host.store.doc)) return 'viewer'
    const tr = onlineTransport()
    if (!tr || !sharingOn(this.host.store)) return 'off'
    return tr.status === 'open' ? 'live' : 'connecting'
  }

  /** Is there a way from here to this space's relay? (A space never shared has the suite's.) */
  canConnect(): boolean {
    return relayReachable(this.host.store.doc.collab?.room ?? DEFAULT_SYNC_HOST)
  }

  /** Offline mode turned here or in another tab: join if shared, and say what holds now.
   *  An open panel would go on saying Live. */
  followOfflineSwitch(): void {
    onOfflineSwitch((offline) => { this.closePanel?.(); if (offline) this.sync(); else this.tryJoin() })
  }

  /** Sharing was switched from another tab: an open panel would offer what no longer holds. */
  switched(): void {
    this.closePanel?.()
    this.watchStatus()
    this.sync()
  }
  private closePanel: (() => void) | null = null

  /** Reflect connection + population onto the button. Cheap; called often. */
  sync(): void {
    this.useIdentityHere()
    const b = this.btn
    if (!b) return
    const n = this.peers().length
    const st = this.state()
    // "has peers" and "is online" remain DIFFERENT FACTS: same-machine tabs
    // sync over BroadcastChannel with no relay at all. The first version of
    // this button reported a peer count of 1 under the words "Not sharing
    // yet", which is a control contradicting itself in one glance.
    this.host.linked?.(onlineTransport()?.status === 'open')
    const online = st === 'live' || st === 'connecting' || st === 'viewer'
    b.classList.toggle('sp-live-on', st === 'live' || st === 'viewer')
    b.classList.toggle('sp-live-off', !online)
    b.classList.toggle('sp-live-wait', st === 'connecting')
    const count = b.querySelector('.sp-live-n')
    if (count) count.textContent = n > 0 ? String(n) : ''
    b.title = this.buttonTitle(st, n)
  }

  private buttonTitle(st: ReturnType<CollabUi['state']>, n: number): string {
    switch (st) {
      case 'offline':
        return t('Offline mode is on — nothing leaves this computer.')
      case 'shut':
        return t('This view can’t connect to anyone. To work together, open the file itself.')
      case 'viewer':
        return t('View-only copy — it follows the live session but can’t change this space.')
      case 'connecting':
        return t('Connecting…')
      case 'live':
        return n > 0
          ? t('Live — {n} other people are here', { n: String(n) })
          : t('Live — nobody else is here yet')
      default:
        return n > 0
          ? t('Also open in another window on this computer — not shared online')
          : t('Share — invite people to edit, send view-only copies, see who’s here')
    }
  }

  /**
   * Announce arrivals and departures, and keep the tree honest.
   *
   * Silent past a crowd, for the reason slides found: joining a busy room makes
   * every existing peer look like a fresh arrival, and the announcements storm.
   */
  onPeersChanged(): void {
    this.sync()
    this.host.paintTree()
    this.repaintPeople?.()
    const now = new Map(this.peers().map((p) => [p.actor, shownName(p.name, t('Guest'))]))
    if (now.size <= 8) {
      for (const [actor, name] of now) {
        if (!this.known.has(actor)) this.host.status(t('{name} joined', { name }))
      }
      for (const [actor, name] of this.known) {
        if (!now.has(actor)) this.host.status(t('{name} left', { name }))
      }
    }
    this.known = now
  }

  /**
   * THIS device's identity in the room: the key it signs with, and its role.
   *
   * Per-device by design. The same person on a second machine mints a second
   * member key and shows up as a second entry the owner can admit or remove
   * independently — which is what makes Remove mean "this laptop" rather than
   * "this human, everywhere, until I re-key the room".
   */
  private me(): { role?: 'owner' | 'editor' | 'viewer'; pub?: string } {
    const doc = this.host.store.doc
    const c = doc.collab
    if (!c) return {}
    // Any copy that cannot write is a Viewer whatever else it carries — an
    // audience copy holds an owner-signed INVITE (its show ticket), and the
    // invite branch below would otherwise have called it an Editor.
    if (isReaderCopy(doc)) return { role: 'viewer' }
    if (isOwner(doc)) return { role: 'owner', pub: c.owner }
    if (c.v === 2 && c.invite) {
      let pub = cachedMemberPub(doc.docId)
      if (!pub) try { pub = JSON.parse(localStorage.getItem(`bento-member-${doc.docId}`) || 'null')?.pub } catch { /* no storage */ }
      return { role: 'editor', pub }
    }
    if (c.writerPriv) return { role: 'editor', pub: c.writerPub }
    return {}
  }

  private roleLabel(r?: string): string {
    return r === 'owner' ? t('Owner') : r === 'editor' ? t('Editor') : r === 'viewer' ? t('Viewer') : ''
  }

  private repaintPeople: (() => void) | null = null
  /** whose "?" or "!" is being explained in the open panel */
  private said: { actor: string; what: 'claimed' | 'incident' } | null = null
  private say(actor: string, what: 'claimed' | 'incident'): void {
    this.said = this.said?.actor === actor && this.said.what === what ? null : { actor, what }
    this.repaintPeople?.()
  }

  /** What the others see while this person has typed no name. */
  private standIn(): string {
    return this.host.session.addressAsName() ?? t('Guest')
  }

  private paintStatus(into: HTMLElement): void {
    const st = this.state()
    into.classList.toggle('ok', st === 'live' || st === 'viewer')
    into.textContent = st === 'live' ? `● ${t('Live')} — ${t('{n} connected', { n: String(this.peers().length + 1) })}`
      : st === 'connecting' ? `◐ ${t('Connecting…')}`
      : st === 'viewer' ? `● ${t('Following — view only')}`
      : `○ ${t('Not live — turns on when you share')}`
  }

  /**
   * All that the People part shows, as one text: the same text, nothing to
   * paint. Who vouches for a person can change without a beat that says so, so
   * with an agent the rows are also asked about anew every ten seconds.
   */
  private peopleKey(): string {
    const s = this.host.session, v2 = this.host.store.doc.collab?.v
    return JSON.stringify([this.me(), typedName(), this.said, this.identityOwn, v2, vouchAgent() ? Math.floor(Date.now() / 10_000) : 0, this.peers().map((p) =>
      [p.actor, p.name, p.color, p.role, p.pub, p.unnamed, !!p.pub && s.keyProven(p.actor, p.pub), s.peerIdentity(p.actor)?.pub, this.host.store.index.page.get(p.slide)?.title])])
  }

  /** the document this open has asked whoami for, or null */
  private identityDoc: string | null = null
  /** the document whose whoami answered with an identity: the host checks nobody before that consent */
  private identityOwn: string | null = null

  /**
   * Carry this person's bento/id in presence (session.useIdentity), once per
   * open and only while the space is live: whoami is the host's question to the
   * person, so it is not asked of a space nobody else can see. Without an agent
   * nothing is asked or sent. A reader carries its identity too.
   */
  private useIdentityHere(): void {
    const s = this.host.session, docId = this.host.store.doc.docId
    if (!sharingOn(this.host.store) || !onlineTransport()) {
      if (this.identityDoc !== null) { this.identityDoc = null; this.identityOwn = null; void s.useIdentity(null) }
      return
    }
    if (this.identityDoc === docId) return // another document is another open: the session cleared the old one
    const agent = vouchAgent()
    if (!agent) return
    this.identityDoc = docId
    this.identityOwn = null
    void s.useIdentity(agent).then((me) => {
      if (!me || this.identityDoc !== docId || this.host.store.doc.docId !== docId) return
      this.identityOwn = docId
      this.repaintPeople?.()
    })
  }

  /** The People part of the panel: this person, then who else is here. */
  private paintPeople(into: HTMLElement, close: () => void): void {
    const store = this.host.store
    const doc = store.doc
    const peers = this.peers()
    const mine = this.me()
    // bento/id (kernel ui/vouch.ts): null unless the host has an agent
    const agent = vouchAgent(), here = this.identityOwn === doc.docId
    const paint = { t, locale: locale(), incident: t('This sign-in was revoked after a security incident. What this key did in this space may not have been them: keep them, or remove this device with ✕.') }
    if (agent) vouchOpen(this.host.session, doc.docId, agent, peers.map((p) => p.actor), here)
    const claimed = t('This key is only claimed, so it cannot be removed here. To cut off a device you cannot confirm, use “Reset access…”.')
    let own: { who: HTMLElement; name: () => string } | null = null
    into.replaceChildren()
    if (mine.role || peers.length) into.append(el('div', 'sp-share-label', t('People')))
    if (mine.role) {
      const meRow = el('div', 'sp-pitem sp-pme')
      const myName = (): string => typedName() || this.standIn()
      const who = el('span', 'sp-pname', `${myName()} (${t('you')})`)
      own = { who, name: myName }
      meRow.append(who)
      meRow.append(el('span', 'sp-ppage', [this.roleLabel(mine.role), fingerprint(mine.pub)].filter(Boolean).join(' · ')))
      meRow.title = mine.pub
        ? t('Your key on THIS device: {fp}. Another device counts as a new person until the owner removes it.', { fp: fingerprint(mine.pub) })
        : t('View-only copy — it holds no signing key.')
      into.append(meRow)
    }
    const iAmOwner = isOwner(doc)
    const list = el('div', 'sp-plist')
    for (const p of peers) {
      // the row, and in it two controls: the person, who one goes to, and what can be done with the device
      const row = el('div', 'sp-prow')
      row.dataset.actor = p.actor
      const item = document.createElement('button')
      item.type = 'button'
      item.className = 'sp-pitem'
      const shown = shownName(p.name, t('Guest'))
      const d = el('span', 'sp-dot', initial(shown))
      d.style.backgroundColor = p.color
      const who = el('span', 'sp-pname', shown)
      item.append(d, who)
      row.append(item)
      const page = store.index.page.get(p.slide)
      // The key a person's presence names is verified once the session has seen
      // them prove it; until then it is what they say. A room without keys of
      // its own per person (not v2) has nothing to say about either.
      const keyed = !!p.pub && doc.collab?.v === 2
      const proven = keyed && this.host.session.keyProven(p.actor, p.pub!)
      if (keyed) item.title = `${proven ? t('Key-verified identity') : t('Claimed key')} · ${fingerprint(p.pub)}`
      // A role is what their copy says of itself until that key is proven. Where
      // a row can carry a ✓, which never vouches for a role, it says so.
      const said = this.roleLabel(p.role)
      const role = said && agent && !proven ? t('{role} (unconfirmed)', { role: said }) : said
      const where = [role, page ? (page.title || t('Untitled')) : ''].filter(Boolean).join(' · ')
      if (where) item.append(el('span', 'sp-ppage', where))
      // clicking a person GOES to them — the whole reason to list where
      // they are rather than merely that they exist
      item.addEventListener('click', () => { close(); if (page) this.host.goToPage(page.id) })
      // Remove is the OWNER's, and it is a signed revocation of ONE device
      // key: the relay drops that key's writes, refuses its reconnects and
      // tells it to stand down. Nobody else is disturbed and no file is
      // re-sent — the difference between this and Reset access. It is offered
      // once the key is proven; before that a "?" says what to use instead.
      if (iAmOwner && keyed && p.pub !== doc.collab!.owner) {
        if (proven) row.append(this.kick(p, () => who.querySelector('.vouch-name')?.textContent || shown, close))
        else {
          const q = document.createElement('button')
          q.type = 'button'
          q.className = 'sp-pclaimed'
          q.textContent = '?'
          q.title = claimed
          q.setAttribute('aria-label', claimed)
          q.addEventListener('click', () => this.say(p.actor, 'claimed'))
          row.append(q)
        }
      }
      // who vouches for this person, once the row is whole (the flag stands beside ✕)
      if (agent) decoratePeer(who, shown, p.actor, { ...paint, unnamed: () => !!p.unnamed, ownerRow: iAmOwner ? row : null, onFlag: () => this.say(p.actor, 'incident') })
      list.append(row)
      // what the "?" or the "!" means, in the panel itself: a tooltip is not there on a phone
      const q = row.querySelector('.sp-pclaimed')
      q?.setAttribute('aria-expanded', String(this.said?.actor === p.actor && this.said.what === 'claimed'))
      // only while it holds: the key may have been proven meanwhile
      if (this.said?.actor === p.actor && (this.said.what === 'claimed' ? q : /^(revoked|checking)$/.test(who.querySelector<HTMLElement>('.vouch')?.dataset.vouch ?? ''))) {
        const says = el('div', 'sp-pnote sp-psays', this.said.what === 'claimed' ? claimed : paint.incident)
        says.setAttribute('role', 'status')
        list.append(says)
      }
    }
    if (peers.length) into.append(list)
    // what the others see of this person, once they use their bento/id here
    if (own && agent && here) decorateSelf(own.who, own.name, () => this.host.session.ownIdentity(), { ...paint, unnamed: () => !typedName() && !!this.host.session.addressAsName() })
  }

  /** Remove one device. The question names who the ROW names, and the key: a typed name is the other person's to choose. */
  private kick(p: Peerish, shown: () => string, close: () => void): HTMLElement {
    const kick = document.createElement('button')
    kick.type = 'button'
    kick.className = 'sp-pkick kick'
    kick.textContent = '✕'
    const name = (): string => `${shown()} (${fingerprint(p.pub)})`
    const label = (): void => {
      kick.title = t('Remove {name} — revokes this device’s access; everyone else is unaffected', { name: name() })
      kick.setAttribute('aria-label', kick.title)
    }
    label()
    // who vouches for them may be known only after the row was painted
    for (const ev of ['focus', 'pointerenter']) kick.addEventListener(ev, label)
    kick.addEventListener('click', () => {
      const who = name()
      if (!confirm(t('Remove {name} from this space? Their copy drops to read-only.', { name: who }))) return
      close()
      const c = this.host.store.doc.collab, tr = onlineTransport()
      void Promise.resolve(tr && c ? tr.revokeKey(p.pub!, c.owner!, c.ownerPriv!) : false)
        .then((done) => this.host.status(done
          ? t('{name} was removed', { name: who })
          : t('Couldn’t reach the live session')))
    })
    return kick
  }

  private openPanel(anchor: HTMLElement): void {
    this.host.popover(anchor, (pop, close) => {
      this.closePanel = close
      // SLIDES' SHARE POPOVER, section for section (.ed-share-pop): your name
      // on one line, PEOPLE, the connection line, SHARE A COPY, the actions as
      // framed buttons with the first one primary, then — set apart — the
      // session controls. It hangs from the Share button's end, as slides'.
      pop.classList.add('sp-people', 'sp-pop-end')
      if (vouchAgent()) pop.classList.add('sp-people-wide') // the rows carry marks
      this.said = null
      const store = this.host.store
      const doc = store.doc
      const st = this.state()
      const iAmOwner = isOwner(doc)

      // The LIST follows who is actually here; the ACTIONS follow whether this
      // copy is on the relay. Gating the list on the relay too was the same
      // mistake as the button: another window of this file is a person in this
      // space, and the panel claimed there was nobody while their dot was
      // visible in the tree two inches away.
      // YOUR NAME, first — it is the thing that shows up on everyone else's
      // screen, and the only field here that is about you rather than them.
      const row = el('label', 'sp-share-name')
      row.append(el('span', '', t('Your name')))
      const name = document.createElement('input')
      name.type = 'text'
      name.className = 'sp-input'
      name.value = typedName()
      name.placeholder = this.standIn()
      name.title = t('Shown next to your cursor and in the People list — stored only in this browser.')
      name.addEventListener('input', () => setTypedName(name.value))
      // push the new name to peers right away, or it lands on their screens
      // only at the next heartbeat
      name.addEventListener('change', () => this.host.session.hello())
      row.append(name)
      pop.append(row)

      // YOU, with the key you sign with. A fingerprint is the only thing in
      // this panel two people can verify out of band, so it is rendered the
      // same way bento/slides renders it — a code grouped differently in each
      // app is a code they cannot compare over a call.
      //
      // A part of its own, painted again whenever somebody's presence changes:
      // a key is proven a moment after its first beat, and a panel left open
      // would go on saying what held when it was opened.
      const people = el('div', 'sp-pgroup')
      const paint = (): void => this.paintPeople(people, close)
      paint()
      pop.append(people)
      let status: HTMLElement | null = null
      // Somebody beats every few seconds, and most beats change nothing that is
      // shown. The rows are made anew only when something did, never under a
      // hand that is pressing one, and the list stays where it was scrolled to.
      let shown = this.peopleKey(), held = false
      let said: CollabUi['said'] = null
      const refresh = (): void => {
        if (!people.isConnected) { if (this.repaintPeople === refresh) this.repaintPeople = null; return }
        name.placeholder = this.standIn()
        if (status) this.paintStatus(status)
        const key = this.peopleKey()
        if (held || key === shown) return
        shown = key
        const on = document.activeElement as HTMLElement | null, at = on?.closest<HTMLElement>('.sp-prow')?.dataset.actor
        const part = ['sp-pitem', 'vouch-flag'].find((c) => on?.classList.contains(c)) ?? 'sp-pkick, .sp-pclaimed'
        const top = people.querySelector('.sp-plist')?.scrollTop ?? 0
        paint()
        const list = people.querySelector('.sp-plist')
        if (at) {
          const row = people.querySelector<HTMLElement>(`.sp-prow[data-actor="${CSS.escape(at)}"]`)
          ;(row?.querySelector<HTMLElement>(`.${part}`) ?? row?.querySelector<HTMLElement>('.sp-pitem'))?.focus({ preventScroll: true })
        }
        if (list) list.scrollTop = top
        if (this.said !== said) { said = this.said; list?.querySelector('.sp-psays')?.scrollIntoView({ block: 'nearest' }) }
      }
      this.repaintPeople = refresh
      let letGo = 0
      const hold = (): void => { clearTimeout(letGo); held = true }
      const release = (ms = 0): void => { clearTimeout(letGo); if (held) letGo = window.setTimeout(() => { held = false; refresh() }, ms) }
      // A press ends in its click. After a finger that comes a while later and is aimed anew, so the list waits for it.
      people.addEventListener('pointerdown', () => {
        hold()
        addEventListener('pointerup', () => release(400), { once: true })
        addEventListener('pointercancel', () => release(), { once: true })
      })
      people.addEventListener('click', () => release())
      people.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { hold(); addEventListener('keyup', () => release(), { once: true }) } })

      // ONE status line, and it says which of the five states this is. A
      // "connecting" that reads as "off" sends people to fix a session that is
      // already dialling; a view-only copy that reads as "off" sends them to
      // press Start, which is the one thing that cannot help.
      // THE ONE EXPORT EVERY COPY CAN MAKE, so it is built once and offered
      // in every branch below — offline included. A reading copy carries no
      // room and no read key (reading.ts, the kernel's `package` tier), so it
      // needs no capability this copy might not hold, and it starts no session.
      const readingAct = () => this.action(ICONS.book, t('Save a reading copy…'),
        t('A sealed file for someone who will only read it: the pages with no editing tools, no comment threads, and none of this space’s keys — it never joins the live session.'),
        () => { close(); this.host.shareCopy('reading') })

      if (st === 'offline') {
        pop.append(el('div', 'sp-pnote', t('Offline mode is on — nothing leaves this computer.')))
        pop.append(el('div', 'sp-pnote', t('Windows on this computer still sync; turn offline mode off in About to work with someone elsewhere.')))
        const only = el('div', 'sp-pacts')
        only.append(el('div', 'sp-share-label', t('Share a copy')), readingAct())
        pop.append(only)
        return
      }
      if (st === 'shut') {
        pop.append(el('div', 'sp-pnote', this.buttonTitle(st, 0)))
        const only = el('div', 'sp-pacts')
        only.append(el('div', 'sp-share-label', t('Share a copy')), readingAct())
        pop.append(only)
        return
      }
      status = el('div', 'sp-pstatus')
      this.paintStatus(status)
      pop.append(status)
      if (st === 'off' && neverShared(this.host.store)) {
        pop.append(el('div', 'sp-pnote', t('Sending this file as it is connects nobody. To work together, send a copy from “{invite}”.', { invite: t('Invite to edit…') })),
          el('div', 'sp-pnote', t('Nothing leaves this file until you share it.')))
      }

      // A view-only copy holds no signing key, so there is nothing else here
      // it could do. Saying why is the point: the relay refuses its writes, and
      // a person who does not know that will keep trying.
      if (!canWrite(doc)) {
        pop.append(el('div', 'sp-pnote', t('This is a view-only copy — it follows the live session but can’t change this space.')))
        const only = el('div', 'sp-pacts')
        only.append(el('div', 'sp-share-label', t('Share a copy')), readingAct())
        pop.append(only)
        return
      }

      // SHARING IS FILES. Each of these saves a copy to send; the two that make
      // a LIVE copy turn the session on as they go, so there is no separate
      // start-a-session step. The reading copy hands over nothing and starts
      // nothing. The order and the signs are the suite's (slides, spaces, dash).
      pop.append(el('div', 'sp-share-label', t('Share a copy')))
      const acts = el('div', 'sp-pacts')
      acts.append(this.action(ICONS.share, t('Invite to edit…'),
        t('Saves a copy to send. Whoever opens it edits this space live with you (end-to-end encrypted); you stay the owner and can remove them from the People list.'),
        () => { close(); this.host.shareCopy('invite') }))
      acts.append(this.action(ICONS.eye, t('View-only copy…'),
        t('A live viewer: follows every edit as it happens but can never change this space — the relay enforces it.'),
        () => { close(); this.host.shareCopy('viewonly') }))
      acts.append(readingAct())

      if (st === 'off') {
        // Reconnecting WITHOUT saving another copy. Without this the only way
        // back into a session you had stopped was to save a copy, which is how
        // one space becomes four files.
        acts.append(el('div', 'sp-paction-sep'))
        acts.append(this.action(ICONS.live, t('Go live'), neverShared(this.host.store)
          ? t('Turn on the live session for this file. A plain copy you saved before does not connect; send a new one.')
          : t('Connect to the live session without saving a new copy — copies you sent earlier will meet you there.'), () => {
          const first = neverShared(this.host.store)
          close()
          void this.host.goLive().then(() => {
            this.host.session.tellTabs()
            this.sync(); this.host.paintTree()
            if (this.host.session.staysOff() || !sharingOn(this.host.store)) return
            this.host.status(first ? t('Save this file too, so it is live the next time you open it.') : t('Live — send someone the file to bring them in'))
          })
        }))
      } else {
        acts.append(el('div', 'sp-paction-sep'))
        acts.append(this.action(ICONS.stop, t('Stop sharing'), t('This copy goes offline; the others carry on'), () => {
          close()
          stopSharing(this.host.session, store)
          this.sync(); this.host.paintTree()
          this.host.status(t('Stopped sharing'))
        }))
      }

      // Quiet at the bottom, because it is the nuclear option: rotation
      // re-mints the room, so every copy already sent stops syncing for good.
      // Remove (above) is the scalpel; this is the amputation.
      if (iAmOwner && !neverShared(store)) { // nobody has a copy to cut off before that
        // SET APART, not only last: on a phone this sheet's last row is where
        // the thumb lands, and a stray tap there asked a native confirm() to
        // stand between the reader and revoking every copy they had sent. A
        // rule and the danger ink make it read as what it is before the tap.
        acts.append(this.action(ICONS.key, t('Reset access…'),
          t('Mints brand-new keys. Every previously sent copy stops syncing for good; share fresh copies afterwards.'),
          () => {
            if (!confirm(t('Reset access? Every copy you’ve sent stops syncing; only copies saved after this can join.'))) return
            close()
            void rotateKeys(this.host.session, store).then(() => {
              this.sync(); this.host.paintTree()
              this.host.status(sharingOn(store) ? t('Access reset — only copies saved from now on can join') : t('Access reset — copies you sent before can no longer join'))
            })
          }))
      }
      pop.append(acts)
    })
  }

  /**
   * One share action: a plain menu row, as slides' (#573) — icon and name on
   * one line, a hover fill and nothing at rest, no filled primary. What it does is the hover tooltip (`title`) and the
   * button's accessible description through a visually hidden span — the Save
   * menu's row shape, extended to Share by the maintainer (DECISIONS
   * 2026-09-26).
   */
  private action(icon: string, label: string, hint: string, run: () => void): HTMLElement {
    const b = document.createElement('button')
    b.type = 'button'
    b.className = 'sp-paction'
    const ico = el('span', 'sp-paction-ico')
    ico.innerHTML = icon
    const body = el('span', 'sp-paction-body')
    body.append(el('span', 'sp-paction-name', label))
    if (hint) {
      const d = el('span', 'sp-vh', hint)
      d.id = `sp-pdesc-${++CollabUi.descSeq}`
      body.append(d)
      b.title = hint
      b.setAttribute('aria-label', label)
      b.setAttribute('aria-describedby', d.id)
    }
    b.append(ico, body)
    b.addEventListener('click', run)
    return b
  }

  /**
   * Join the relay if this document is live AND share-eligible.
   *
   * The eligibility test is the kernel's, and it is the whole of the "a space
   * does not phone home when it is opened" promise: a space nobody has
   * shared is switched off, saved or not (kernel mintCollab).
   */
  tryJoin(): void {
    const s = this.host.session
    // an embedded view blocks every connection: no socket and no retry loop,
    // unless its host declared this space's relay (kernel net.ts)
    if (this.canConnect() && sharingOn(this.host.store) && s.shareEligible() && !onlineTransport()) {
      joinFromDoc(s, this.host.store)
    }
    this.watchStatus()
    this.sync()
  }

  /**
   * Repaint the button when the CONNECTION changes, not only when the room's
   * population does.
   *
   * Measured in a browser on a real relay: the button read "Connecting…" while
   * the panel two inches under it read "Live — 1 connected". Both call
   * `state()`; the panel is rebuilt every time it opens and the button was not
   * — it was last painted at boot, before the socket opened, and nothing since
   * had touched it. `onPeersChanged` was the only thing that called `sync()`,
   * and in a room where nobody else has arrived yet that never fires.
   *
   * Which is the exact failure the five states exist to prevent: a control
   * saying one thing while the truth is elsewhere on the same screen. Honest
   * states are worth nothing if they are painted once.
   *
   * Also called from `goLive()` via the editor, because a transport created
   * after boot is a different object with its own callback slot.
   */
  watchStatus(): void {
    const tr = onlineTransport()
    if (!tr || tr === this.watched) return
    this.watched = tr
    const prev = tr.onStatus
    tr.onStatus = (s) => { prev?.(s); this.sync() }
  }

  /** the transport whose status we are already listening to */
  private watched: unknown = null
}
