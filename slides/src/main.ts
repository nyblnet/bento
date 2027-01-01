// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Boot sequence. Order matters: capture the pristine document BEFORE any DOM
// mutation — the captured copy is what gets re-serialized on save.

import './styles.css'
import { derive, deriveMemory } from './derive'
import { anim } from './anim'
import { configureApp } from '../../kernel/src/app.ts'
import { deckWindowTitle } from './wintitle'
import { startTheme } from '../../kernel/src/theme.ts'
import { allowHostRelay, onOfflineSwitch, relayReachable, startNetGuard } from '../../kernel/src/net.ts'
import {
  capturePristine, readEmbeddedDoc, serializeFile, serializeAuto, downloadFile,
  suggestedFileName, parseEnvelope, decryptEnvelope, setEncryptionPassword,
  registerPreview, canWriteInPlace, hostCan,
} from './save'
import { maybeShowReturnGate } from './editor/returngate'
import { buildSlidePreview } from './preview'
import { APP_VERSION, checkForUpdates, buildUpdatedFile, applyUpdate, sandboxed } from './update'
import { i18nApi, t, applyDirection } from './i18n'
import { isTemplate, parseDoc, type BentoDoc, type TextElement } from './model'
import { compactDoc, compactJson } from './compact'
import { agentCopy } from './envelope'
import { parseDocInputReport, fitAutoHeights, restack, type LoadReport } from './compactload'
import { guardOpenedDoc } from './restoregate'
import type { Dropped } from './untrusted'

/** Say on the console what the open-file guard neutralised, if anything. */
function reportGuard(dropped: Dropped[]) {
  if (dropped.length) console.info('[bento] opened file: neutralised', dropped)
}
import { validateDoc, type ValidateOpts } from './validate'
import { buildSchema } from './schema'
import { measureText, measureElement, type TextMeasureSpec } from './measure'
import { starterDoc } from './starterdeck'
import { injectFonts } from './fonts'
import { Store } from './store'
import { Editor } from './editor/editor'
import { startPresentation } from './present'
import { SyncSession } from './sync/session'
import { DEFAULT_SYNC_HOST, onlineTransport, startSharing, stopSharing, disconnectOnline, joinFromDoc } from './sync/online'

// Tell the kernel who this app is — must precede any kernel module use
// (window title suffix, save-picker label, update manifest + its `app` check).
configureApp({
  appId: 'bento-slides',
  appName: 'bento/slides',
  manifestUrl: 'https://bento.page/releases/slides/manifest.json',
})

// Every save writes a static rendering of page one into the shell, so file
// managers thumbnail the deck instead of the boot splash (src/preview.ts).
// Registered before capturePristine only for tidiness — nothing serializes
// this early — but it must be registered before the first save.
registerPreview((doc) => buildSlidePreview(doc as BentoDoc))

capturePristine()

// Theme: after capturePristine, before the first paint.
//
// AFTER, because capturePristine clones the LIVE document and saves
// re-serialize that clone — so `data-theme` and `color-scheme` on <html> must
// not exist yet, or a viewer's preference would travel inside every file they
// save. Same rule applyDirection follows two lines below for dir/lang.
//
// BEFORE the paint, because applying it later renders the interface light and
// then flips it, which reads as a bug rather than a preference. Nothing here
// lays anything out — it sets two attributes on the root element.
startTheme()

// Watch the offline switch in OTHER tabs. `storage` fires only in the tabs
// that did not make the change — which is precisely the set that has an open
// socket it does not yet know to close (GHSA-5c3x-xqp6-g94r).
startNetGuard()

// A host that bounds its embedded view's network itself may declare one relay
// (kernel net.ts hostRelay). Slides opts in: its relay socket and relay blob
// requests may then reach that relay, and nothing else. Without a declaration
// this changes nothing.
allowHostRelay()

// Chrome direction follows the VIEWER's language (Arabic/Hebrew/… get an RTL
// interface). Deliberately AFTER capturePristine: saves re-serialize the
// pristine clone, so the dir/lang attributes never reach a saved file — the
// same viewer-scoped rule as 'bento-lang' and reduced motion. The DOCUMENT
// never mirrors; styles.css pins every slide surface back to direction: ltr.
applyDirection()

// --- boot gates: password-encrypted files, read-only player files -----------

const embedded = readEmbeddedDoc()
const envelope = embedded ? parseEnvelope(embedded) : null
if (envelope) {
  // Published BEFORE the gate, synchronously: the shell's loader decides the
  // app mounted by reading window.bento as soon as this script returns, and an
  // app waiting for a password has no doc yet. Without this stub every loader
  // path read as refused, re-ran the app (one gate per path) and painted
  // "every loader path was refused" over the gates (1.2.4–1.2.8). bootWith
  // replaces it wholesale after unlock.
  ;(window as any).bento = { format: 'bento/slides', locked: true }
  void passwordGate()
} else {
  const parsed = embedded ? parseDoc(embedded) : null
  // the file's own document, guarded by value, keys and identity kept
  // (restoregate.ts guardOpenedDoc — a file may be from a newer Bento)
  if (parsed) reportGuard(guardOpenedDoc(parsed))
  // Whether this is OUR starter or someone's document is knowable only here —
  // downstream the two are indistinguishable, and the difference is what stops
  // the return gate appearing over real work.
  // (a deck that cannot be read is no example: only a file without one is)
  bootWith(parsed || starterDoc(), !parsed, !!parsed && isTemplate(embedded!), !embedded?.trim())
}

/** Encrypted file: ask for the password (looping on failure), then boot. */
async function passwordGate() {
  const gate = document.createElement('div')
  gate.className = 'ed-pwgate'
  gate.innerHTML =
    `<div class="ed-pwcard"><div class="ed-pwmark">🔒</div>` +
    `<h1>${t('This file is encrypted.')}</h1>` +
    `<p>${t('Enter password to open this deck')}</p>` +
    `<input type="password" autocomplete="current-password">` +
    `<button>${t('Unlock')}</button><div class="ed-pwerr"></div></div>`
  document.body.appendChild(gate)
  document.getElementById('bento-splash')?.remove()
  const input = gate.querySelector('input')!
  const button = gate.querySelector('button')!
  const err = gate.querySelector<HTMLElement>('.ed-pwerr')!
  const tryUnlock = async () => {
    const pass = input.value
    if (!pass) return
    button.setAttribute('disabled', '')
    const json = await decryptEnvelope(envelope!, pass)
    button.removeAttribute('disabled')
    if (json === null) {
      err.textContent = t('Wrong password — try again')
      input.select()
      return
    }
    const doc = parseDoc(json)
    if (!doc) {
      err.textContent = t('Wrong password — try again')
      return
    }
    reportGuard(guardOpenedDoc(doc)) // the password proves who can read it, not what it holds
    setEncryptionPassword(pass) // saves + updates keep writing encrypted
    gate.remove()
    bootWith(doc, false, isTemplate(json))
  }
  button.addEventListener('click', () => void tryUnlock())
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void tryUnlock()
  })
  input.focus()
}

function bootWith(doc: BentoDoc, docIsFresh = false, fromTemplate = false, example = false) {
  // Every derived value once, before anything renders (derive.ts): palette
  // and token literals, component copies, frame layout, connector endpoints,
  // stack fallbacks. A file saved by this app already carries them, so this
  // is normally a no-op — it matters for a deck written by hand or by an
  // agent (refs right, literals stale; connectors with placeholder endpoints,
  // #493), for a file an older shell edited, and for a player or audience
  // file, which never meets the editor at all. Derived, not an edit: it does
  // not dirty the deck or make an undo step.
  derive(doc, deriveMemory(doc))
  if (doc.collab?.role === 'audience') audienceMode(doc)
  else if (doc.readonly) playerMode(doc)
  else editorMode(doc, docIsFresh, fromTemplate, example)
}

/**
 * An AUDIENCE copy boots straight into the show and follows the presenter
 * while they are live. It is a collaborator holding a ticket: `collab.key` is
 * the per-show key, the invite is the owner-signed audience one, and the
 * session's transport connects receive-only on that role — it never mints or
 * joins a session of its own, never sends a frame. The projected deck (no
 * notes, no comments) streams in through the ordinary reader path, so the
 * slides update live as the presenter edits; the three verbs (nav, black,
 * laser) reach the overlay through the session's show events. Between shows
 * the file is a plain, working deck — leaving the show lands on a card, never
 * the editor. (docs/DECISIONS.md, the broadcast entry.)
 */
function audienceMode(doc: BentoDoc) {
  document.title = deckWindowTitle(doc.title)
  if (doc.fonts?.length) injectFonts(doc)
  document.getElementById('bento-splash')?.remove()

  const store = new Store(doc)
  const session = new SyncSession(store)
  let ended = false // access to the deck was reset in this browser: this copy follows no show any more
  session.onOldKeys(() => { ended = true })
  joinFromDoc(session, store)
  // opened while offline mode was on: it joins once that is off
  const unSwitch = onOfflineSwitch((offline) => { if (!offline) joinFromDoc(session, store) })

  let exited = false
  let unsubscribeDoc: (() => void) | null = null
  const exitCard = () => {
    if (exited) return
    exited = true
    unSwitch()
    disconnectOnline(session)
    unsubscribeDoc?.()
    const card = document.createElement('div')
    card.className = 'ed-player'
    card.innerHTML =
      `<div class="ed-playercard"><h1>${doc.title.replace(/</g, '&lt;')}</h1>` +
      `<p>${ended ? t('This copy was made before access was reset, so it is not shared any more. Ask for a new one.') : t('You left the show — reopen this file to rejoin')}</p></div>`
    document.body.appendChild(card)
  }

  const looks = () => ({
    ids: doc.slides.map((s) => s.id),
    shared: JSON.stringify([doc.theme, doc.size, Object.keys(doc.assets ?? {})]), // what every slide is drawn with
    slides: doc.slides.map((s) => JSON.stringify(s)),
  })
  let drawn = looks() // as startPresentation draws it now; the first snapshot can come before onDocChange
  const show = startPresentation(doc, 0, exitCard, {
    broadcast: { audience: true, onShow: (fn) => session.onShow(fn) },
    onDocChange: ({ slidesEl, deck, buildSection, redrawn }) => {
      const applyDoc = () => {
        const cur = deck.getIndices().h
        const was = drawn, curId = was.ids[cur]
        drawn = looks()
        if (drawn.ids.join('\n') !== was.ids.join('\n')) {
          // structural change: rebuild the section list and re-settle on the
          // same slide BY ID (an insert before it must not move the audience)
          slidesEl.replaceChildren(...doc.slides.map(buildSection))
          deck.sync()
          const back = doc.slides.findIndex((sl) => sl.id === curId)
          show.goTo(back >= 0 ? back : Math.min(cur, doc.slides.length - 1))
        } else {
          // content change: re-render each changed slide in place, shown or not (no
          // fx replay — entrance fx run on slidechange only).
          // The CONTENTS of a fresh section, not the section itself: a
          // <section> nested inside a <section> is a vertical slide to Reveal,
          // and the next arrow would descend into it instead of advancing.
          doc.slides.forEach((slide, i) => {
            if (drawn.slides[i] !== was.slides[i] || drawn.shared !== was.shared) slidesEl.children[i]?.replaceChildren(...buildSection(slide, i).childNodes)
          })
        }
        redrawn()
      }
      applyDoc()
      unsubscribeDoc = store.on('doc', applyDoc)
    },
  })

  ;(window as any).bento = { format: doc.format, doc }
}

/**
 * Read-only files are PLAYER files: they open straight into the show and
 * never expose the editor. Leaving the presentation lands on a minimal card.
 */
function playerMode(doc: BentoDoc) {
  document.title = deckWindowTitle(doc.title)
  if (doc.fonts?.length) injectFonts(doc)
  document.getElementById('bento-splash')?.remove()
  const card = document.createElement('div')
  card.className = 'ed-player'
  card.innerHTML =
    `<div class="ed-playercard"><h1>${doc.title.replace(/</g, '&lt;')}</h1>` +
    `<p>${t('This is a presentation package — view and present only.')}</p>` +
    `<button class="ed-playgo">▶&nbsp; ${t('Present')}</button>` +
    `<button class="ed-playcopy">⤓&nbsp; ${t('Save a copy')}</button></div>`
  document.body.appendChild(card)
  const start = () => {
    card.style.display = 'none'
    startPresentation(doc, 0, () => {
      card.style.display = ''
    })
  }
  card.querySelector('.ed-playgo')!.addEventListener('click', start)
  card.querySelector('.ed-playcopy')!.addEventListener('click', () => {
    void serializeAuto(doc).then((html) => downloadFile(html, suggestedFileName(doc)))
  })
  ;(window as any).bento = { format: doc.format, doc, readonly: true }
  start()
}

function editorMode(doc: BentoDoc, docIsFresh = false, fromTemplate = false, example = false) {

document.title = deckWindowTitle(doc.title)

// Embedded fonts: register @font-face rules from the asset table so text
// elements can use bundled families in the editor, presenter and thumbnails.
if (doc.fonts?.length) injectFonts(doc)

const store = new Store(doc)
const editor = new Editor(document.getElementById('app')!, store, fromTemplate, example)

// A returning visitor who saved from this origin before is told so, rather
// than handed a silent blank starter that reads as lost work. No-ops off the
// web, for a first-time visitor, and over any real document.
maybeShowReturnGate({ docIsFresh, fsAccess: canWriteInPlace(), canWrite: hostCan('write') })

// Live collaboration (bento-sync): same-machine tabs sync automatically over
// BroadcastChannel; the online relay transport joins via the Share UI.
const session = new SyncSession(store)
editor.connectSync(session)

// Opening a link ending in #present starts the show immediately (player mode).
if (location.hash === '#present') {
  editor.present(true)
}

// Dismiss the boot splash (inline in index.html so it paints before this
// bundle parses). The pristine capture ran before this, so saved files keep
// the splash for their own next boot. Visible, it is held briefly so the
// assemble animation reads as a brand moment instead of a flicker — but
// the hold is a capped timer that a visibility change cuts short, and
// removal never waits on an animation or transition: a HIDDEN document
// (a background tab; a viewer rendering the file off-screen for a preview
// card) freezes CSS animations at their first frame, delivers no frames,
// and throttles timers to a wakeup a second or none at all — so a splash
// that waited for its own fade to end stayed over the mounted editor for
// as long as nobody looked, and Teams' preview card showed the splash with
// the mark still at opacity 0 (measured: identical bytes previewed on one
// upload and not the next, the race being the pane's capture against a
// throttled timer). Hidden, the splash goes the moment the editor exists.
dismissSplash()


// Small scripting surface for tooling and automation: read/replace the
// document model and serialize the full .bento.html file.
;(window as any).bento = {
  format: doc.format,
  /**
   * The LIVE document object, exactly as stored — including `collab`, the
   * deck's sharing keys when it has a live session. For tooling that needs
   * the whole file. An agent reading the deck uses read() instead: the same
   * document, with the sharing keys left out.
   */
  get doc() {
    return store.doc
  },
  /**
   * Agent-safe read: a detached copy of the document with the sharing keys
   * left out (the whole `collab` block, and the envelope of every embedded
   * document) — the same copy "Copy document JSON" puts on the clipboard.
   * `{ compact: true }` returns the compact form (defaults omitted). Nothing
   * an agent does needs the keys: loadDoc keeps the open deck's session.
   */
  read(opts?: { compact?: boolean }) {
    const copy = agentCopy(store.doc)
    return opts?.compact ? compactDoc(copy) : copy
  },
  /** The whole .bento.html file — it carries the deck's sharing keys (see doc). */
  serialize: () => {
    session.stampInto(store.doc)
    return serializeFile(store.doc)
  },
  undo: () => store.undo(),
  redo: () => store.redo(),
  get selection() {
    return store.selection.slice()
  },
  /** animation engine, exposed for scripting/diagnostics */
  anim,
  /** i18n: t/locale/setLocale/choices — setLocale('x-pseudo') audits the sweep */
  i18n: i18nApi,
  /** live-collaboration session: actor id, connected peers, force a diff-flush */
  sync: {
    get actor() {
      return session.actor
    },
    peers: () => session.peers(),
    flush: () => session.flush(),
    transports: () => session.transportKinds,
    /**
     * Start an online session (mints doc.collab, connects the relay). Returns
     * status only — `{ started, online }` — never the session block: the keys
     * stay in the document, where the share copies take them from. The first share
     * gives the deck its keys, which takes a moment: wait until `online()` is not
     * 'off' before you serialize a copy to send.
     */
    share: () => {
      // same guard as editor.goLive(): an audience copy never mints a session
      // …and a view that reaches no relay of this deck starts none
      const started = store.doc.collab?.role !== 'audience' && relayReachable(store.doc.collab?.room ?? DEFAULT_SYNC_HOST)
      if (started) void startSharing(session, store).then(() => session.tellTabs())
      return { started, online: onlineTransport()?.status ?? 'off' }
    },
    unshare: () => stopSharing(session, store),
    online: () => onlineTransport()?.status ?? 'off',
  },
  /**
   * AI/tooling round-trip: replace the whole document from a JSON string
   * (the contents of #bento-doc, or a COMPACT document — `"compact": true`
   * with defaults omitted, nested element arrays and missing ids allowed; see
   * src/compact.ts). The input passes the untrusted document gate (unknown or
   * malformed fields are dropped and listed in the report) and keeps the open
   * deck's docId, live session and file mode; returns false and changes
   * nothing on invalid input. Undoable in the editor.
   *
   * On success returns the LOAD REPORT (truthy, so `if (loadDoc(j))` still
   * reads as before): `{ ok: true, compact, dropped: [{path, reason}],
   * expanded, fitted, findings, refit }` — what the gate discarded and why,
   * how many fields the compact expansion filled, how many text boxes were
   * fitted to their text, and validate()'s findings on the loaded document.
   * An agent's loop: load → read dropped/findings → fix → load again.
   */
  loadDoc(json: string): LoadReport | false {
    // foreign input, gated like "Replace from JSON…"; it replaces the OPEN
    // deck's content, so the open deck's identity (docId, collab, readonly)
    // is kept — see compactload.ts
    const parsed = parseDocInputReport(json, { live: store.doc })
    if (!parsed) return false
    store.replaceDoc(parsed.doc)
    // Heights measured while a deck font was still downloading are measured
    // against the fallback face. Once the fonts settle, fit those boxes
    // again as one undoable step — the report says which they were.
    if (parsed.report.refit.length) {
      void document.fonts.ready.then(() => {
        if (store.doc !== parsed.doc) return // the deck moved on
        const n = fitAutoHeights(store.doc, { autoHeight: parsed.report.refit })
        if (n) { restack(store.doc, { stacks: parsed.report.stacks }); store.commit(() => {}) }
      })
    }
    return parsed.report
  },
  /**
   * The document as compact JSON: every field equal to what the editor would
   * have inserted left out. The shape an agent should write; loadDoc and
   * "Replace from JSON…" take it back. The FILE is always saved full.
   * Agent-safe like read(): the sharing keys are left out, as in "Copy
   * compact JSON".
   */
  compact: () => compactJson(agentCopy(store.doc)),
  /**
   * Report what the runtime would otherwise swallow: unknown keys, text that
   * overflows its box, elements off the canvas, effects that can never run,
   * broken links and asset refs, chart options charts-lite ignores. Read-only
   * — it never changes the document. Pass a doc to check one you have not
   * loaded; defaults to the open one.
   */
  validate(target?: BentoDoc, opts?: ValidateOpts) {
    return validateDoc(target ?? store.doc, opts)
  },
  /**
   * How tall does this text need to be? The format is absolute pixels, so
   * without a screen the height of a string is a guess — this answers it by
   * rendering through the real renderer.
   *
   * Pass an element id to measure one that exists, or a spec
   * ({html, w, fontSize, …}) to size text BEFORE creating the element, which
   * is the point: an agent can lay a slide out correctly the first time
   * instead of writing it, checking, and correcting.
   *
   * Returns {height, width, lines} — plus {fits, overflow} when you supply `h`.
   */
  measure(target: string | TextMeasureSpec, opts?: { doc?: BentoDoc }) {
    const doc = opts?.doc ?? store.doc
    if (typeof target !== 'string') return measureText(target, doc)
    for (const s of doc.slides) {
      const el = s.elements.find((e) => e.id === target && e.type === 'text')
      if (el) return measureElement(el as TextElement, doc)
    }
    return null
  },
  /**
   * Self-update surface (all user/tooling-initiated, never automatic):
   * check() fetches + signature-verifies the release manifest; build()
   * returns the updated file's html (this doc inside the new shell);
   * apply() downloads it. check(url) accepts an override for testing.
   */
  /** true inside an embedded view (a sandboxed frame — Teams, SharePoint):
   *  no update check and no network from the app, except the one relay its
   *  host may declare (kernel net.ts hostRelay); storage does not persist.
   *  Decided once at boot by kernel net.ts sandboxed(). */
  sandboxed: sandboxed(),
  updates: {
    version: APP_VERSION,
    check: (url?: string) => checkForUpdates(url),
    build: (release: any) => {
      session.stampInto(store.doc)
      return buildUpdatedFile(release, store.doc)
    },
    apply: (release: any) => {
      session.stampInto(store.doc)
      return applyUpdate(release, store.doc)
    },
  },
  /**
   * Flat list of every review comment thread — the entry point for tooling
   * and AI agents processing the deck ("fix everything people flagged"):
   * each item carries the slide, a typed anchor (element / point / slide),
   * author, text, replies and resolved state.
   */
  /**
   * The document schema (JSON Schema 2020-12), built from the gate's own
   * tables — the same JSON as https://bento.page/schema/slides.json for
   * this version. For an agent driving the browser; a text reader takes
   * the URL from the Tooling comment or the deck's `$schema` key instead.
   */
  schema() {
    return buildSchema(APP_VERSION)
  },
  comments() {
    return store.doc.slides.flatMap((s, slideIndex) =>
      (s.comments ?? []).map((c) => ({
        slideId: s.id,
        slideIndex,
        id: c.id,
        anchor: c.elementId
          ? { type: 'element' as const, elementId: c.elementId }
          : typeof c.x === 'number'
            ? { type: 'point' as const, x: c.x, y: c.y }
            : { type: 'slide' as const },
        author: c.author,
        at: c.at,
        text: c.text,
        replies: c.replies ?? [],
        resolved: !!c.resolved,
      })),
    )
  },
}

} // editorMode

/**
 * Remove the boot splash: at once when the document is hidden, else after a
 * capped hold that a visibilitychange cuts short. The fade is a CSS
 * transition; removal follows it by a timer OR transitionend, whichever
 * comes first, and never depends on either alone.
 */
function dismissSplash() {
  const splash = document.getElementById('bento-splash')
  if (!splash) return
  let gone = false
  const remove = () => {
    if (gone) return
    gone = true
    document.removeEventListener('visibilitychange', onVisibility)
    splash.remove()
  }
  const fade = () => {
    if (gone) return
    if (document.hidden) { remove(); return }
    splash.classList.add('done')
    splash.addEventListener('transitionend', remove, { once: true })
    setTimeout(remove, 550)
  }
  const onVisibility = () => { if (document.hidden) remove() }
  document.addEventListener('visibilitychange', onVisibility)
  if (document.hidden) { remove(); return }
  // the brand hold, at most: 800 ms after navigation, visible only
  setTimeout(fade, Math.max(0, 800 - performance.now()))
}
