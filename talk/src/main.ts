// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Boot. Read the embedded talk, build the store, the session and the view, and
// wire the file: save, recovery, the live session, the copies.
//
// bento/talk is a messenger that is a FILE (docs/PLATFORM.md §1): this HTML
// file holds the conversation and the app, opens with no network, and joins a
// live, end-to-end encrypted session only when its holder asks or the file
// arrived already shared.

import './styles.css'
import { configureApp } from '../../kernel/src/app.ts'
import {
  capturePristine, readEmbeddedDoc, parseEnvelope, saveFile, serializeAuto, serializeFile,
  writeUpdatedFileAs, hasFileHandle, canWriteInPlace, isBodySealed, downloadFile, suggestedFileName,
  decryptEnvelope, setEncryptionPassword, isEncryptionActive, type EncEnvelope,
} from '../../kernel/src/save.ts'
import { SaveQueue } from '../../kernel/src/savequeue.ts'
import { startTheme, setTheme, themeChoice, THEME_CHOICES, type ThemeChoice } from '../../kernel/src/theme.ts'
import { putRecovery, getRecovery, clearRecovery, pruneOld, noticeRecovery, onLateRecovery, type Snapshot } from '../../kernel/src/autosave.ts'
import { APP_VERSION, checkForUpdates, applyUpdate, offlineEnabled } from '../../kernel/src/update.ts'
import { docContentKey, FROM_LIVE } from '../../kernel/src/docfields.ts'
import { joinFromDoc, startSharing, stopSharing, switchOff, shareMark, sharingOn, neverShared, onlineTransport, mintInvite, nextKeys, withKeys, type NextKeys } from '../../kernel/src/sync/online.ts'
import { i18nApi } from '../../kernel/src/i18n.ts'
import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { t, locale, setLocale, localeChoices } from './i18n.ts'
import { notifyRow } from './attentionui.ts'
import { BAR_ICONS } from './icons.ts'
import {
  FORMAT, parseDoc, dropDanglingPins, post, editMessage, deleteMessage, toggleReact, addChannel, messageCount, threadOf, channelOf,
  type TalkDoc,
} from './model.ts'
import { forwardMessage } from './forward.ts'
import { toMarkdown, type ExportOpts } from './export.ts'
import { starterDoc } from './starter.ts'
import { TALK_FIELDS } from './docclass.ts'
import { Store } from './store.ts'
import { SyncSession, type SyncNotice } from './sync/session.ts'
import { messageGone } from './sync/crdt.ts'
import { FileKeeper, applyPlan, missingKeys } from './keep.ts'
import { TabFiles, adoptFile } from './tabfiles.ts'
import { inviteCopy, readerCopy, readingCopy, duplicateAsNew, forClipboard, isOwner, isReaderCopy, stampSync } from './share.ts'
import { archiveChannel, unarchiveChannel } from './model.ts'
import { View, type CopyKind, type LiveState, type PeerInfo } from './view.ts'
import { installPalette } from './palette.ts'
import { me, authorId } from './viewer.ts'
import { Saved } from './saved.ts'
import { createPoll, vote } from './model.ts'
import { startDisappearing, sweepRecovered } from './disappear.ts'
import { importHistory } from './importui.ts'
import { installPreview, previewSetting } from './preview.ts'
import { attachPeople } from './people.ts'
import { wirePrivate } from './privateui.ts'
import { Receipts } from './seenui.ts'
import { dropDanglingSeen } from './receipts.ts'

// Tell the kernel who this app is — before any kernel module is used.
configureApp({
  appId: 'bento-talk',
  appName: 'bento/talk',
  manifestUrl: 'https://bento.page/releases/talk/manifest.json',
})

// The pristine capture comes BEFORE any DOM change: saves re-serialise the
// captured clone, so nothing the app draws afterwards reaches a saved file.
capturePristine()
// The theme AFTER it, for exactly that reason: a reader's preference must not
// travel inside a file they save.
startTheme()
// The still a file manager shows for the saved file (preview.ts).
installPreview()

type BentoWindow = { bento?: unknown }
const publish = (api: unknown): void => { (window as unknown as BentoWindow).bento = api }

const embedded = readEmbeddedDoc() ?? ''

const envelope = parseEnvelope(embedded)
if (envelope) {
  // A password-protected talk (docs/PLATFORM.md §4). MOUNTED, though locked:
  // the shell's loader decides whether the app started by looking for
  // `window.bento`, and a talk waiting at its gate has no document to publish
  // yet. `locked` is the suite's shape; the real object replaces it on unlock.
  publish({ format: FORMAT, locked: true })
  passwordGate(envelope)
} else {
  const res = parseDoc(embedded)
  if (res.ok) boot(res.doc, res.repaired, res.frozen)
  // THE ONLY path to the starter: a shell with nothing in it.
  else if (res.err === 'empty') boot(starterDoc(), [], undefined)
  else refuse(res.detail)
}

/** Say why the file was not opened, and stop. Built from text nodes: `detail`
 *  can quote the file. */
function refuse(detail: string): void {
  const card = document.createElement('div')
  card.className = 'tk-refusal'
  const line = (tag: string, text: string): void => {
    const n = document.createElement(tag)
    n.textContent = text
    card.append(n)
  }
  line('h1', t('This file could not be opened'))
  line('p', detail)
  line('p', t('Nothing has been changed. Close this tab rather than saving over it.'))
  document.body.replaceChildren(card)
  document.title = 'bento/talk'
  // the loader's contract: a deliberate refusal is a started app
  publish({ format: FORMAT, refused: true })
}

/**
 * A password-protected talk: ask, decrypt, then boot.
 *
 * The ONLY ways out of the gate are the document the password opens, or the
 * closed tab. A wrong password asks again, and so does an envelope nothing
 * opens: neither ever becomes an empty talk, which would sit one ⌘S away from
 * overwriting the encrypted one. Built from text nodes, like everything here.
 */
function passwordGate(env: EncEnvelope): void {
  // neutral title while sealed, matching the saved file's own <title>
  document.title = 'bento/talk'
  document.getElementById('bento-splash')?.remove()
  const wrap = document.createElement('div')
  wrap.className = 'tk-gate'
  const card = document.createElement('form')
  card.className = 'tk-gate-card tk-form'
  const text = (tag: string, s: string, cls = ''): HTMLElement => {
    const n = document.createElement(tag)
    n.textContent = s
    if (cls) n.className = cls
    return n
  }
  const input = document.createElement('input')
  input.type = 'password'
  input.autocomplete = 'current-password'
  const go = button('', 'tk-btn tk-primary')
  go.type = 'submit'
  const err = text('p', '', 'tk-gate-err')
  err.setAttribute('role', 'alert')
  const head = text('h1', '')
  const ask = text('p', '')
  /** what `err` is saying, kept as a function so it can be said again */
  let wrong: (() => string) | null = null
  // The gate's words are set HERE, not where its nodes are made, so they can
  // be said again: the reader's language can change while the gate is up.
  const say = (): void => {
    input.setAttribute('aria-label', t('Password'))
    go.textContent = t('Unlock')
    head.textContent = t('This talk is locked')
    ask.textContent = t('Enter the password to open it.')
    err.textContent = wrong ? wrong() : ''
  }
  say()
  card.append(head, ask, input, go, err)
  wrap.append(card)
  document.body.append(wrap)
  input.focus()
  // the locked shape, plus the one thing a reader may change before unlocking
  publish({ format: FORMAT, locked: true, i18n: { ...i18nApi, setLocale: (code: string) => { setLocale(code); say() } } })

  let busy = false
  card.addEventListener('submit', (e) => {
    e.preventDefault()
    const pass = input.value
    if (!pass || busy) return
    busy = true
    go.disabled = true
    void decryptEnvelope(env, pass).then((json) => {
      busy = false
      go.disabled = false
      if (json === null) { wrong = () => t('Wrong password — try again'); say(); input.select(); return }
      const res = parseDoc(json)
      // never the starter, whatever the envelope held: not even for 'empty'
      if (!res.ok) { wrong = () => t('Unlocked, but the talk inside could not be read.'); say(); return }
      // held by the kernel from here on, so every later write stays encrypted
      setEncryptionPassword(pass)
      wrap.remove()
      boot(res.doc, res.repaired, res.frozen)
    })
  })
}

function boot(doc: TalkDoc, repaired: string[], frozen?: 'version'): void {
  document.getElementById('bento-splash')?.remove()
  const store = new Store(doc)
  // Three unrelated reasons to open locked: a build that does not understand
  // the file, a sealed reading copy, and a live copy that may only follow.
  const sealed = !!doc.readonly && !doc.collab
  if (frozen || doc.readonly || isReaderCopy(doc)) store.readOnly = true

  const saves = new SaveQueue<TalkDoc>({ getDocument: () => store.doc, getRevision: () => store.revision })

  // The session: same-machine tabs of one file sync at once (BroadcastChannel).
  // The RELAY is not dialled here — only when the file arrived shared or the
  // person starts a live session (shareEligible). A frozen or sealed copy has
  // no session at all: there is nothing it may send and no room it belongs to.
  const session = frozen || sealed ? null : new SyncSession(store)

  // A TALK GOES LIVE ONLY WHEN SOMEBODY SAYS SO. The kernel mints sharing
  // credentials at creation switched off (`on: false, shared: false`), and a
  // file joins the relay on opening only when they are on. "Start live
  // session" is what switches them on, after which every copy joins on open.
  // `collab.on` (sharingOn) is the ONE switch: read here every time and never
  // kept in a flag beside it, because the kernel also turns it when another tab
  // of this browser shares the talk. A flag of our own once made that other tab
  // stay off, and save the shared file as one that is not.
  //
  // sweep() runs before EVERY write of this talk: expired messages leave the
  // document first (disappear.ts; set once the store is up).
  let sweep = (): void => {}

  const tryJoin = (): void => {
    if (!session || offlineEnabled()) return
    if (sharingOn(store) && session.shareEligible() && !onlineTransport()) joinFromDoc(session, store)
    watchTransport()
  }
  /** Join, or let go of the relay, as the switch says now. This only follows it:
   *  nobody pressed Stop here, so the other tabs are told nothing (switchOff, not
   *  stopSharing). */
  const followSwitch = (): void => {
    if (session && !sharingOn(store) && onlineTransport()) {
      switchOff(session, store)
      watched = null
      view.refreshLive()
    }
    tryJoin()
  }
  let watched: unknown = null
  const watchTransport = (): void => {
    const tr = onlineTransport()
    if (!tr || tr === watched) return
    watched = tr
    const prev = tr.onStatus
    tr.onStatus = (s) => { prev?.(s); view.refreshLive() }
    view.refreshLive()
  }
  const liveState = (): LiveState => {
    const tr = session ? onlineTransport() : null
    if (!tr || !sharingOn(store)) return 'off'
    return tr.status
  }

  const peers = (): PeerInfo[] => (session?.peers() ?? []).map((p) => ({
    actor: p.actor, name: p.name, color: p.color, where: p.slide, typing: p.editing, away: p.away,
    by: typeof p.sel?.[0] === 'string' ? p.sel[0] : undefined,
  }))

  // ───────────────────────────────────────────────── files and their messages
  //
  // keep.ts says what is out of step, tabfiles.ts asks the other tabs.

  const keeper = new FileKeeper(store.doc, (m) => m.by === authorId())
  const tabFiles = session
    ? new TabFiles(() => store.doc, () => { store.setDirty(true); store.emit('remote') })
    : null
  if (session) store.tidy = (d) => { dropDanglingPins(d, (id) => messageGone(session.state, id)); dropDanglingSeen(d, (id) => session.state.dead(id)) }
  // Disappearing messages: swept now, before anything is drawn, then on every
  // change, every minute and before every write.
  const disappearing = startDisappearing(store, { frozen: !!frozen, gone: session ? (id) => messageGone(session.state, id) : undefined })
  sweep = () => { disappearing.sweep() }
  let planned = 0
  const reconcile = (local: boolean): void => {
    const plan = keeper.look(store.doc, local)
    for (const k of plan.forget) delete store.doc.assets?.[k]
    tabFiles?.ask()
    // a copy that cannot write sends nothing
    if (store.readOnly || (!plan.restore.length && !plan.drop.length && !plan.offer)) return
    // Not from inside the event: while the session applies a change it takes
    // no local one. Looked at afresh then, since more may have arrived.
    if (planned) return
    planned = window.setTimeout(() => {
      planned = 0
      const now = keeper.look(store.doc, false)
      // a local change makes the session look at the pool; `doc` alone asks it to
      if (now.restore.length || now.drop.length) store.commit(() => applyPlan(store.doc, now))
      else store.emit('doc')
    }, 0)
  }
  store.on('doc', () => reconcile(true))
  store.on('remote', () => reconcile(false))

  /** Get what is missing from the other tabs, and from what this browser kept.
   *  Resolves as soon as nothing is missing, or after a short wait. */
  const gatherFiles = async (): Promise<void> => {
    if (!missingKeys(store.doc).length) return
    // never out of, or into, a plaintext copy of a sealed talk
    if (!isBodySealed() && !store.readOnly) {
      const snap = await getRecovery(store.doc.docId).catch(() => null)
      const kept = snap && snap.docId === store.doc.docId ? parseDoc(snap.json) : null
      let n = 0
      if (kept?.ok) for (const k of missingKeys(store.doc)) if (await adoptFile(() => store.doc, k, kept.doc.assets?.[k])) n++
      if (n) { store.setDirty(true); store.emit('remote') }
    }
    tabFiles?.ask(true)
    for (let i = 0; tabFiles && i < 15 && missingKeys(store.doc).length; i++) await new Promise((r) => setTimeout(r, 100))
  }

  /** Thrown instead of writing a talk over a file that may hold more of it. */
  class WouldLoseFiles extends Error {
    readonly count: number
    constructor(count: number) { super('files'); this.count = count }
  }
  const lostText = (n: number): string =>
    t('Not saved. The contents of {n} file(s) in this talk are in another tab or copy, and not in this one, so saving over the file could remove them. Save from the tab that has them, or save a copy.', { n })
  const refuseSave = (n: number): void => {
    const body = document.createElement('div')
    body.className = 'tk-form'
    const p = document.createElement('p')
    p.textContent = lostText(n)
    body.append(p)
    const cancel = button(t('Cancel'))
    const copy = button(t('Save a copy…'), 'tk-btn tk-primary')
    const d = createDialog({ title: t('Files are missing from this tab'), content: body, actions: [cancel, copy] })
    cancel.onclick = () => d.close()
    copy.onclick = () => { d.close(); void saveCopy('copy') }
    d.open()
  }

  // ─────────────────────────────────────────────────────────── saving

  const doSave = async (quiet = false): Promise<void> => {
    if (frozen) { view.status(t('This file is open read-only; it is not saved over.')); return }
    await gatherFiles()
    let outcome
    try {
      outcome = await saves.run(
        () => { sweep(); stampSync(store, session); if (!quiet) view.status(t('Saving…')) },
        // judged on the very document being written, not on an earlier look
        (snapshot) => {
          const lost = keeper.wouldLose(snapshot).length
          if (lost) throw new WouldLoseFiles(lost)
          return saveFile(snapshot)
        },
      )
    } catch (err) {
      if (err instanceof WouldLoseFiles) {
        if (quiet) { view.status(lostText(err.count)); void keepRecovery() } else refuseSave(err.count)
        return
      }
      view.status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
      return
    }
    if (!outcome || outcome.value === 'cancelled') { if (!quiet) view.status(''); return }
    // Clear the unsaved mark only if the bytes written are still the talk: a
    // message that arrived while the write was in flight is not in the file.
    if (outcome.isCurrent()) store.setDirty(false)
    void clearRecovery(store.doc.docId)
    if (!quiet) {
      view.status(outcome.value === 'downloaded' ? t('Downloaded an updated copy') : t('Saved'))
    }
  }

  // Every copy goes through serializeAuto, the encryption-aware path: a copy
  // taken out of a password-protected talk is written under the same password.
  const writeCopy = async (copy: TalkDoc, suffix: string, done: string | (() => Promise<string>)): Promise<void> => {
    const html = await serializeAuto(copy)
    const ok = await writeUpdatedFileAs(html, copy, { suffix })
    const n = missingKeys(copy).length
    if (!ok) return
    const said = typeof done === 'string' ? done : await done()
    view.status(n ? said + ' · ' + t('It lacks the contents of {n} file(s) that are not in this tab.', { n }) : said)
  }

  /** Switch sharing on, here and in this browser's other tabs of the talk. */
  const goLive = async (next?: NextKeys | null): Promise<void> => {
    if (!session) return
    session.enableSharing()
    await startSharing(session, store, next)
    session.tellTabs()
    watchTransport()
    view.refreshLive()
  }

  /**
   * An invite copy, in one step: a talk that is not live goes live with it, and
   * the menu and the switcher say so beforehand.
   *
   * THE COPY FIRST, THEN LIVE. The copy is written switched on (inviteCopy), and
   * the talk itself is not touched until there is one. The other way round, a
   * talk is live while the save dialog is up: any tab opened then joins, ⌘S saves
   * it live, its messages reach the relay, and putting the switch back when the
   * dialog is cancelled takes none of that back.
   */
  let inviting = false
  const saveInvite = async (): Promise<void> => {
    if (!session || !isOwner(store.doc)) { view.status(t('Only the copy that started this talk can make invites.')); return }
    if (inviting) return
    const off = !sharingOn(store)
    if (off && offlineEnabled()) { view.status(t('Offline mode is on in this browser.')); return }
    inviting = true
    const since = shareMark()
    try {
      // the first share gives the talk its keys, and the copy has them already
      const next = await nextKeys(store.doc.collab)
      const from = next ? { ...store.doc, collab: withKeys(store.doc.collab!, next.creds) } : store.doc
      const copy = inviteCopy(from, await mintInvite(from.collab!.ownerPriv!, 'writer'))
      if (copy) await writeCopy(copy, 'invite', async () => {
        // what was pressed during the dialog stands, in this tab or another, also a
        // Stop that found this one off already
        const start = off && !session.cancelled(since)
        if (start) await goLive(next)
        else tryJoin() // it was on: only the connection may be missing
        if (start && !sharingOn(store)) return t('Offline mode is on in this browser.') + ' ' + t('Not live: what you write here reaches nobody else until you start a live session.')
        return off && sharingOn(store) ? t('Live now. Send the invite copy, and save this talk too.') : t('Invite copy saved — send it to bring someone in')
      })
    } catch (err) {
      view.status(t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) }))
    } finally {
      inviting = false
    }
  }

  const saveCopy = async (kind: CopyKind): Promise<void> => {
    if (kind !== 'fresh') await gatherFiles()
    sweep()
    if (kind === 'copy') {
      stampSync(store, session)
      await writeCopy(JSON.parse(JSON.stringify(store.doc)) as TalkDoc, 'copy', t('Copy saved — you are still in the original'))
    } else if (kind === 'invite') {
      await saveInvite()
    } else if (kind === 'viewonly') {
      const copy = readerCopy(store.doc)
      if (copy) await writeCopy(copy, 'view-only', t('View-only copy saved'))
    } else if (kind === 'reading') {
      await writeCopy(readingCopy(store.doc), 'reading', t('Reading copy saved'))
    } else {
      await writeCopy(duplicateAsNew(store.doc, false), 'fresh', t('Fresh talk saved — open that file to use it'))
    }
  }

  // ─────────────────────────────────────────────────────────── the view

  const view = new View(document.getElementById('app')!, {
    store,
    save: () => { void doSave() },
    saveCopy: (kind) => { void saveCopy(kind) },
    liveState,
    startLive: () => {
      if (!session) return
      if (offlineEnabled()) { view.status(t('Offline mode is on in this browser.')); return }
      void goLive().then(() => {
        view.status(t('Live — send someone an invite copy to bring them in'))
      })
    },
    stopLive: () => {
      if (!session) return
      stopSharing(session, store)
      watched = null
      view.refreshLive()
      view.status(t('Stopped sharing'))
    },
    canInvite: () => !!session && !store.readOnly && isOwner(store.doc),
    // (until the kernel has minted the credentials there are none, and nobody has them)
    reach: () => !store.doc.collab || neverShared(store) ? 'alone'
      : !sharingOn(store) ? 'stopped' : offlineEnabled() ? 'offline' : 'shared',
    peers,
    typing: (channelId) => session?.setEditing(channelId),
    nameChanged: () => store.emit('name'), // a presence event: peers see the new name
    copyJson: () => {
      sweep()
      const json = JSON.stringify(forClipboard(store.doc), null, 2)
      navigator.clipboard?.writeText(json).then(
        () => view.status(t('Talk JSON copied')),
        () => view.status(t('The browser did not allow copying.')),
      )
    },
    replaceFromJson: () => replaceFromJson(),
    exportMarkdown: (scope) => {
      sweep()
      // The file name follows the talk's (neutral while a password is set, so
      // a channel's name is not added to it then).
      const ch = scope === 'channel' ? channelOf(store.doc, store.channelId) : undefined
      // the open channel can be one that was deleted (view.ts, "gone"): never the whole talk instead
      if (scope === 'channel' && !ch) { view.status(t('This channel was deleted.')); return }
      const part = ch && !isBodySealed() ? ch.name.replace(/[^\p{L}\p{N}_-]+/gu, '_').replace(/^_+|_+$/g, '') : ''
      const base = suggestedFileName(store.doc).replace(/\.bento\.html$/i, '')
      downloadFile(toMarkdown(store.doc, ch ? { channelId: ch.id } : {}), `${base}${part ? `-${part}` : ''}.md`)
    },
    about: () => openAbout(),
    preferences: () => openPreferences(),
    offline: () => offlineEnabled(),
    passwordState: () => isEncryptionActive() ? 'on' : isBodySealed() ? 'sealed' : 'none',
    setPassword: (changing) => openPassword(changing),
    removePassword: () => openRemovePassword(),
  })

  // read receipts: off unless this reader turns them on (seenui.ts)
  view.receipts = new Receipts(store, { peers, repaint: () => view.paint(false), status: (s) => view.status(s) }, document.getElementById('tkNav')!)
  view.paint(false)

  // (functions, so a banner is said again when the reader changes language)
  if (frozen) view.banner(() => t('This file was written by a newer version of bento/talk. It is open read-only so nothing is lost.'))
  else if (isReaderCopy(doc)) view.banner(() => t('This is a view-only copy. It follows the talk live but cannot write to it.'))
  else if (doc.readonly) view.banner(() => t('This is a reading copy: the conversation as it was saved. Nothing you do here changes it.'))
  if (repaired.length) view.banner(() => t('{n} damaged item(s) in this file were repaired on opening.', { n: repaired.length }))

  // ⌘K: the quick switcher and the keys of the command list (palette.ts)
  view.commands = installPalette(store, view.actions()).commands

  if (session) {
    let here = 0
    session.onSharing((on) => {
      if (on) tryJoin()
      else watched = null
      view.refreshLive()
      view.status(on ? t('Sharing was started in another tab of this file') : t('Sharing was stopped in another tab of this file'))
    })
    session.onPeers(() => {
      view.refreshLive()
      const n = session.peers().length
      if (n > here) tabFiles?.ask(true) // whoever just came may hold what is missing
      here = n
    })
    tabFiles?.ask()
    session.onNotice((n) => view.banner(() => noticeText(n)))
    tryJoin()
    store.on('doc', followSwitch)
    // offline mode switched in another tab: connect if it was that, and say what is true now
    window.addEventListener('storage', (e) => {
      if (e.key !== null && e.key !== 'bento-offline') return
      followSwitch()
      view.refreshLive()
    })
  }

  // saved messages, reminders and `#m=` links: the reader's, never the file's
  new Saved(document.getElementById('app')!, view, store)

  // The People panel and "Ana joined" / "Ana left" (people.ts). No identity
  // agent: identityAgent() has one pinned caller, slides' People panel
  // (scripts/test-identity.ts), so talk asks none until that is ruled on, and a
  // proven identity reads "couldn't check", never a ✓ (vouch.ts).
  attachPeople({ session, store, liveState, agent: null, repaint: () => view.refreshLive(), joinsOnOpen: sharingOn(store) })

  // A private talk is ANOTHER talk, made and written from here; this one is
  // not touched (privateui.ts).
  wirePrivate(document.getElementById('app')!, { store, status: (s) => view.status(s), nameChanged: () => store.emit('name') })

  // ─────────────────────────────────────────────────────────── recovery
  //
  // A message that arrives while this tab is open is in memory and, until the
  // next save, nowhere else. The recovery snapshot (IndexedDB, keyed by docId)
  // is what keeps it across a closed tab — and where the browser can rewrite
  // the file itself, the file is quietly kept current instead.

  let autosaveTimer = 0
  /** the revision the recovery snapshot holds, when one was really stored */
  let keptRevision = -1
  const autosave = (): void => {
    window.clearTimeout(autosaveTimer)
    autosaveTimer = window.setTimeout(() => {
      if (store.readOnly || !store.dirty) return
      if (hasFileHandle()) { void doSave(true); return }
      void keepRecovery()
    }, 2500)
  }
  /** One snapshot per talk, shared by its tabs: gathering first is what keeps
   *  this one from dropping a file that only the last one held. */
  async function keepRecovery(): Promise<void> {
    // never a sealed talk's plaintext into IndexedDB (PLATFORM §4)
    if (isBodySealed()) return
    await gatherFiles()
    if (isBodySealed() || !store.dirty) return
    sweep() // first: it is a change of its own
    const revision = store.revision
    if (await putRecovery(store.doc)) keptRevision = revision
  }
  store.on('doc', autosave)
  store.on('remote', autosave)
  // this browser has no room for a recovery copy: said once, and it goes when one is kept
  let noCopy: HTMLElement | undefined
  noticeRecovery({
    docId: () => store.doc.docId,
    show: (kind) => { noCopy = view.banner(() => kind === 'too-large' ? t('This document is too large for a recovery copy in this browser. Save the file to keep your changes.') : t('There is no room for a recovery copy on this device. Save the file to keep your changes.')); noCopy.setAttribute('role', 'status') },
    hide: () => noCopy?.remove(),
  })
  // Ask before leaving only when something would really be lost: unsaved, and
  // not in the recovery snapshot either. A live talk is "unsaved" most of the
  // time, and a prompt on every close would teach people to ignore it.
  window.addEventListener('beforeunload', (e) => {
    if (store.dirty && !store.readOnly && (keptRevision !== store.revision || keysUnsaved())) e.preventDefault()
  })
  // The recovery snapshot holds no keys. The talk's own are made at its first share, so
  // until it is saved this tab may be the only one that has them.
  let savedRoom = store.doc.collab?.room
  const keysUnsaved = (): boolean => !!store.doc.collab && !neverShared(store) && savedRoom !== store.doc.collab.room
  store.on('dirty', () => { if (!store.dirty) savedRoom = store.doc.collab?.room })
  void pruneOld()
  // A SEALED TALK IS NEVER OFFERED A PLAINTEXT COPY, and one an unsealed
  // session left for this docId is deleted (this docId's only).
  if (isBodySealed()) void clearRecovery(store.doc.docId)
  else if (!store.readOnly) void checkRecovery()
  if (!store.readOnly) onLateRecovery((snap, opened) => { if (snap.docId === store.doc.docId) return checkRecovery(snap, opened as TalkDoc) })

  /** `late`: a copy that could not be read when the talk was opened, as `opened` */
  async function checkRecovery(late?: Snapshot, opened?: TalkDoc): Promise<void> {
    const snap = late ?? await getRecovery(store.doc.docId, store.doc)
    if (!snap) return
    const recovered = gate(snap.json)
    if (!recovered) return
    const file = opened ?? store.doc
    const swept = sweepRecovered(recovered, store.doc) > 0 && !late // (then a newer copy takes its place anyway)
    if (docContentKey(recovered, TALK_FIELDS) === docContentKey(file, TALK_FIELDS)) {
      if (swept) await clearRecovery(store.doc.docId)
      return
    }
    if (swept) await putRecovery(recovered)
    const extra = messageCount(recovered) - messageCount(file)
    view.banner(
      () => extra > 0
        ? t('This browser kept {n} message(s) that are not in this file.', { n: extra })
        : t('This browser kept a different version of this talk than the file holds.'),
      {
        label: () => t('Restore'),
        run: () => { store.replaceDoc(recovered); view.status(t('Restored — save to keep it in the file')) },
      },
    )
  }

  /**
   * A document from OUTSIDE the file — a recovery snapshot, pasted JSON — on
   * its way into the open talk. It must be a readable talk, and it never
   * brings its own identity or capability: `docId`, `collab` and the file's
   * modes stay the open file's (the kernel's FROM_LIVE list), so a pasted
   * document cannot repoint this file at another room or unlock it.
   */
  function gate(json: string): TalkDoc | null {
    const res = parseDoc(json)
    if (!res.ok || res.frozen) return null
    const out = res.doc as unknown as Record<string, unknown>
    const live = store.doc as unknown as Record<string, unknown>
    for (const k of FROM_LIVE) {
      if (live[k] !== undefined) out[k] = live[k]
      else delete out[k]
    }
    // a file it names and does not bring, and this talk holds, stays
    for (const k of missingKeys(res.doc)) {
      const held = store.doc.assets && Object.hasOwn(store.doc.assets, k) ? store.doc.assets[k] : undefined
      if (typeof held === 'string') (res.doc.assets ??= {})[k] = held
    }
    return res.doc
  }

  function replaceFromJson(): void {
    const body = document.createElement('div')
    body.className = 'tk-form'
    const ta = document.createElement('textarea')
    ta.rows = 10
    ta.placeholder = '{ "format": "bento/talk", … }'
    ta.setAttribute('aria-label', t('Talk JSON'))
    body.append(ta)
    const cancel = button(t('Cancel'))
    const ok = button(t('Replace'), 'tk-btn tk-danger')
    const d = createDialog({ title: t('Replace this talk from JSON'), content: body, actions: [cancel, ok] })
    cancel.onclick = () => d.close()
    ok.onclick = () => {
      const next = gate(ta.value)
      if (!next) { view.status(t('That is not a bento/talk document.')); return }
      d.close()
      store.replaceDoc(next)
      view.status(t('Talk replaced'))
    }
    d.open()
    ta.focus()
  }

  /** About is only about: the version, what is in this file, updates. */
  function openAbout(): void {
    const body = document.createElement('div')
    body.className = 'tk-form tk-about'
    const p = (text: string, cls = ''): HTMLElement => {
      const n = document.createElement('p')
      n.textContent = text
      if (cls) n.className = cls
      body.append(n)
      return n
    }
    p(t('bento/talk {v}', { v: APP_VERSION }), 'tk-about-v')
    p(t('This file is the conversation, the viewer and the composer. It opens with no network, and the messages in it are yours.'))
    body.append(previewSetting({
      doc: () => store.doc, readOnly: () => store.readOnly, sealed: () => isBodySealed(), commit: (fn) => store.commit(fn),
    }))
    p(t('{n} message(s) in {c} channel(s).', { n: messageCount(store.doc), c: store.doc.channels.length }), 'tk-dim')
    if (isEncryptionActive()) p(t('This talk is password-protected. Every save and every copy is written encrypted.'), 'tk-dim')

    const upd = button(t('Check for updates'))
    const result = p('', 'tk-dim')
    upd.onclick = async () => {
      upd.disabled = true
      result.textContent = t('Checking…')
      const res = await checkForUpdates()
      upd.disabled = false
      if (res.status === 'current') result.textContent = t('This is the latest version.')
      else if (res.status === 'error') result.textContent = t('Could not check: {why}', { why: res.message })
      else {
        result.textContent = t('Version {v} is available.', { v: res.release.version })
        const get = button(t('Download this talk in the new version'), 'tk-btn tk-primary')
        get.onclick = () => { sweep(); stampSync(store, session); void applyUpdate(res.release, store.doc) }
        body.append(get)
      }
    }
    body.insertBefore(upd, result)

    const close = button(t('Done'), 'tk-btn tk-primary')
    const d = createDialog({ title: t('About'), content: body, actions: [close] })
    close.onclick = () => d.close()
    d.open()
  }

  /** The reader's own settings for this browser: never written into the talk. */
  function openPreferences(atLanguage = false): void {
    const body = document.createElement('div')
    body.className = 'tk-form tk-prefs'

    // Appearance, as slides words and draws it: three choices in one row,
    // the system's first because it is what most people want
    const themeRow = document.createElement('div')
    themeRow.className = 'tk-pref-row'
    const themeCap = document.createElement('span')
    themeCap.id = 'tkThemeCap'
    themeCap.textContent = t('Appearance')
    const seg = document.createElement('div')
    seg.className = 'tk-seg'
    seg.setAttribute('role', 'radiogroup')
    seg.setAttribute('aria-labelledby', themeCap.id)
    const labels: Record<ThemeChoice, string> = { auto: t('Match my system'), light: t('Light mode'), dark: t('Dark mode') }
    const icons: Record<ThemeChoice, string> = { auto: BAR_ICONS.window, light: BAR_ICONS.sun, dark: BAR_ICONS.moon }
    const opts: HTMLButtonElement[] = []
    const mark = (): void => {
      for (const o of opts) {
        const on = o.dataset.v === themeChoice()
        o.setAttribute('aria-checked', String(on))
        o.tabIndex = on ? 0 : -1
      }
    }
    for (const c of THEME_CHOICES) {
      const o = document.createElement('button')
      o.type = 'button'
      o.className = 'tk-seg-opt'
      o.dataset.v = c
      o.setAttribute('role', 'radio')
      o.title = labels[c]
      o.setAttribute('aria-label', labels[c])
      o.innerHTML = icons[c] // a constant
      o.onclick = () => { setTheme(c); mark() }
      o.onkeydown = (e) => {
        const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
        if (!step) return
        e.preventDefault()
        const i = (opts.indexOf(o) + step + opts.length) % opts.length
        opts[i].click()
        opts[i].focus()
      }
      opts.push(o)
      seg.append(o)
    }
    mark()
    themeRow.append(themeCap, seg)
    body.append(themeRow)

    // The language is the READER's (this browser's), like the theme: it is
    // never written into the talk. Each choice is labelled in its own language.
    const langRow = document.createElement('div')
    langRow.className = 'tk-pref-row'
    const langCap = document.createElement('span')
    langCap.id = 'tkLangCap'
    langCap.textContent = t('Language')
    const lang = document.createElement('select')
    lang.id = 'tkLang'
    lang.setAttribute('aria-labelledby', langCap.id)
    for (const c of localeChoices()) {
      const o = document.createElement('option')
      o.value = c.code
      o.lang = c.code
      o.textContent = c.label
      o.selected = c.code === locale()
      lang.append(o)
    }
    lang.onchange = () => {
      setLocale(lang.value)
      view.relabel()
      // this dialog's own words are rebuilt by opening it again
      d.close()
      openPreferences(true)
    }
    langRow.append(langCap, lang)
    body.append(langRow)
    // desktop notifications: the reader's, like the theme (attentionui.ts)
    body.append(notifyRow(store.doc.docId))

    const close = button(t('Done'), 'tk-btn tk-primary')
    const d = createDialog({ title: t('Preferences'), content: body, actions: [close] })
    close.onclick = () => d.close()
    d.open()
    if (atLanguage) lang.focus()
  }

  /** Set or change the password: two fields, and the one thing to know first. */
  function openPassword(changing: boolean): void {
    const body = document.createElement('div')
    body.className = 'tk-form'
    const note = document.createElement('p')
    note.textContent = t('A forgotten password cannot be recovered. Without it, nobody can open this file.')
    body.append(note)
    const field = (label: string): HTMLInputElement => {
      const lab = document.createElement('label')
      lab.textContent = label
      const i = document.createElement('input')
      i.type = 'password'
      i.autocomplete = 'new-password'
      lab.append(i)
      body.append(lab)
      return i
    }
    const a = field(t('Password'))
    const b = field(t('Confirm password'))
    const err = document.createElement('p')
    err.className = 'tk-gate-err'
    err.setAttribute('role', 'alert')
    body.append(err)
    const cancel = button(t('Cancel'))
    const ok = button(t('Set password'), 'tk-btn tk-primary')
    const d = createDialog({
      title: changing ? t('Change the password') : t('Set a password'),
      content: body, actions: [cancel, ok], dismissOnBackdrop: false,
    })
    const go = (): void => {
      if (!a.value) { err.textContent = t('Enter a password.'); a.focus(); return }
      if (a.value !== b.value) { err.textContent = t('The passwords do not match.'); b.focus(); return }
      setEncryptionPassword(a.value)
      // what an unsealed session kept in the browser is plaintext: delete it
      keptRevision = -1
      void clearRecovery(store.doc.docId)
      d.close()
      sealChanged(t('Password set. Save to write this talk encrypted.'))
    }
    cancel.onclick = () => d.close()
    ok.onclick = go
    for (const i of [a, b]) i.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); go() } }
    d.open()
    a.focus()
  }

  function openRemovePassword(): void {
    const body = document.createElement('div')
    body.className = 'tk-form'
    const note = document.createElement('p')
    note.textContent = t('The next save writes this talk unencrypted: anyone who has the file can read it.')
    body.append(note)
    const cancel = button(t('Cancel'))
    const ok = button(t('Remove password'), 'tk-btn tk-danger')
    const d = createDialog({ title: t('Remove the password?'), content: body, actions: [cancel, ok], dismissOnBackdrop: false })
    cancel.onclick = () => d.close()
    ok.onclick = () => {
      setEncryptionPassword(null)
      d.close()
      sealChanged(t('Password removed. Save to write this talk unencrypted.'))
    }
    d.open()
    cancel.focus()
  }

  /** The file on disk no longer matches what a save would write: mark the talk
   *  unsaved, repaint the bar (the tab's title follows the seal) and say so. */
  function sealChanged(say: string): void {
    store.setDirty(true)
    view.refreshLive()
    view.status(say)
  }

  // ─────────────────────────────────────────────────────────── scripting
  //
  // The AI round-trip surface (PLATFORM §7). `doc` is the live document;
  // `read()` leaves the sharing keys out, which is what a tool should be given.

  const act = <T>(fn: () => T): T | undefined => {
    let out: T | undefined
    store.commit(() => { out = fn() })
    return out
  }
  publish({
    format: FORMAT,
    version: APP_VERSION,
    get doc() { return store.doc },
    read: () => { sweep(); return forClipboard(store.doc) },
    // The bytes a save would write: dormant unless this talk has been live.
    // `serialize()` is the PLAIN path (kernel serializeFile), so on a
    // password-protected talk it throws rather than hand a script the
    // conversation unencrypted inside a file that looks saved; `serializeAuto()`
    // is the encryption-aware one, as in bento/spaces, and is what ⌘S writes.
    serialize: () => {
      if (isBodySealed()) throw new Error('bento/talk: this talk is password-protected, and serialize() is the unencrypted path. Use serializeAuto() for the bytes a save writes.')
      sweep(); stampSync(store, session); return serializeFile(store.doc)
    },
    serializeAuto: () => { sweep(); stampSync(store, session); return serializeAuto(store.doc) },
    get sealed() { return isBodySealed() },
    loadDoc: (json: string | object): boolean => {
      const next = gate(typeof json === 'string' ? json : JSON.stringify(json))
      if (!next || store.readOnly) return false
      store.replaceDoc(next)
      return true
    },
    post: (text: string, channelId = store.channelId, re?: string) => act(() => post(store.doc, channelId, me(), text, re))?.id ?? null,
    edit: (id: string, text: string) => !!act(() => editMessage(store.doc, id, text)),
    remove: (id: string) => !!act(() => deleteMessage(store.doc, id)),
    react: (id: string, emoji: string) => !!act(() => toggleReact(store.doc, id, emoji, me().by)),
    /** post a poll (model.ts createPoll); its id, or null when it is not one */
    poll: (q: string, options: string[], multi = false, channelId = store.channelId) => act(() => createPoll(store.doc, channelId, me(), q, options, multi))?.id ?? null,
    /** vote for option `option` of poll `id`, or take that vote back */
    vote: (id: string, option: number) => !!act(() => vote(store.doc, id, option, me().by)),
    /** forward message `id` into `channelId`, with an optional comment: the new message's id */
    forward: (id: string, channelId: string, comment = '') => act(() => forwardMessage(store.doc, id, channelId, me(), comment))?.id ?? null,
    addChannel: (name: string) => act(() => addChannel(store.doc, name))?.id ?? null,
    /** archive a channel for everyone (out of the list, read-only on screen,
     *  nothing deleted), or put it back. post() into one still works: model.ts */
    archive: (channelId: string) => !!act(() => archiveChannel(store.doc, channelId, me().by)),
    unarchive: (channelId: string) => !!act(() => unarchiveChannel(store.doc, channelId)),
    /** the message ids of the thread `id` is in, its root first */
    thread: (id: string): string[] => threadOf(store.doc, id).map((m) => m.id),
    /** the talk as Markdown, the string the menu's export downloads: UTC,
     *  English structure words, the same for everyone (export.ts) */
    markdown: (opts?: ExportOpts): string => { sweep(); return toMarkdown(store.doc, opts) },
    /** another messenger's export (Slack ZIP, DiscordChatExporter JSON,
     *  WhatsApp .txt/.zip, Telegram result.json) added as new channels, with
     *  no dialog; `{ dryRun: true }` only reads it (import.ts, importui.ts) */
    importHistory: (bytes: Uint8Array, name?: string, opts?: { dryRun?: boolean }) =>
      importHistory({ store, live: () => liveState() !== 'off', status: (s) => view.status(s) }, bytes, name, opts),
    open: (channelId: string) => store.openChannel(channelId),
    get channel() { return store.channelId },
    peers,
    live: liveState,
    // setLocale here repaints, as the picker in Preferences does
    i18n: { ...i18nApi, setLocale: (code: string) => { setLocale(code); view.relabel() } },
    canWriteInPlace,
  })
}

function button(label: string, cls = 'tk-btn'): HTMLButtonElement {
  const b = document.createElement('button')
  b.type = 'button'
  b.className = cls
  b.textContent = label
  return b
}

/** What the relay refused, in words somebody can act on. The wording is
 *  bento/slides', so the suite says one thing when live sync goes wrong. */
function noticeText(n: SyncNotice): string {
  switch (n.code) {
    case 'too-large':
      return t('That change is too large to share live (about 1 MB max). It’s saved in your copy, but collaborators won’t see it.')
    case 'room-full':
      return t('This live session has run out of room. Your change is saved in your copy, but collaborators won’t see it.')
    case 'storage-failed':
      return t('The live session couldn’t store that change. It’s saved in your copy, but collaborators won’t see it.')
    case 'rate-limited':
      return t('Too many changes at once — live sync is catching up.')
    default:
      return t('The live session refused a change. It’s saved in your copy.')
  }
}
