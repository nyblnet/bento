// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Sharing a drawing live: the Share button (which is also the connection's
// state and the head count), the faces of who else is here, and the Share
// dialog. The session and its rules are live.ts; the copies are share.ts; the
// pointers and selections on the canvas are presence.ts.
//
// THE FILE IS THE CAPABILITY. There is no account and no link: "Start sharing"
// arms this drawing, and a copy of the file is what brings somebody in. The
// relay sees ciphertext only; the whole drawing stays in each person's file.
//
// Everything a peer says about themselves (a name above all) reaches the page
// through textContent and nothing else.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { serializeAuto, writeUpdatedFileAs } from '../../kernel/src/save.ts'
import { mintInvite } from '../../kernel/src/sync/online.ts'
import { lsGet, lsSet } from '../../kernel/src/storage.ts'
import { t } from './i18n.ts'
import type { Live, LiveState } from './live.ts'
import { Presence, initial, peerColor, people, type Person } from './presence.ts'
import { copyCanWrite, inviteCopy, isOwner, readerCopy } from './share.ts'
import { OwnTabs } from './tabs.ts'
import type { Canvas } from './canvas.ts'
import type { Store } from './store.ts'
import type { DrawDoc } from './model.ts'
import './collab.css'
// presence.ts stays free of CSS so the node rigs can load it
import './presence.css'

const ICON_PEOPLE = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="9" cy="8" r="3.2"/><path d="M3.5 19c.6-3.2 3-5 5.5-5s4.9 1.8 5.5 5"/><circle cx="17" cy="9" r="2.4"/><path d="M15.5 14.2c2.4.1 4.3 1.7 4.9 4.8"/></svg>'

function el<K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

export interface CollabHost {
  store: Store
  canvas: Canvas
  live: Live
  toast(msg: string): void
}

export interface Collab {
  /** the Share button and the faces, for the bar */
  root: HTMLElement
  presence: Presence | null
  openDialog(): void
  /** say it all again, in the reader's language of now */
  repaint(): void
}

const myName = (): string => { try { return lsGet('bento-author') || '' } catch { return '' } }

export function createCollab(host: CollabHost): Collab {
  const { store, canvas, live } = host
  const session = live.session
  // this browser's own other tabs are you, not somebody else (tabs.ts)
  const tabs = session ? new OwnTabs(session.actor) : null
  const mine = (actor: string): boolean => !!tabs?.has(actor)
  const peersNow = (): Person[] => people(session?.peers() ?? [], mine)

  const presence = session ? new Presence({
    store, canvas, mine,
    peers: () => session.peers(),
    push: () => store.emit('presence'),
    say: { following: (name) => t('Following {name}', { name }), stop: t('Stop') },
  }) : null
  if (presence) live.where = () => presence.where()

  // ── the bar: faces, then the button
  const root = el('div', 'd-share')
  const faces = el('div', 'd-faces')
  const button = el('button', 'd-btn d-share-btn')
  button.type = 'button'
  button.innerHTML = ICON_PEOPLE
  const word = el('span', 'd-label')
  const count = el('span', 'd-share-n')
  button.append(word, count)
  button.addEventListener('click', () => openDialog())
  root.append(faces, button)

  const title = (st: LiveState, n: number): string => {
    switch (st) {
      case 'offline': return t('Offline mode is on in this browser. Nothing leaves this computer.')
      case 'viewer': return t('This copy follows a live drawing and cannot change it.')
      case 'connecting': return t('Connecting…')
      case 'live': return n ? t('Live: {n} other people here', { n: String(n) }) : t('Live: nobody else is here yet')
      default: return n ? t('Also open in another tab on this computer. Not shared.') : t('Not shared. Click to share this drawing.')
    }
  }

  let known = new Map<string, string>()
  function paintBar(): void {
    const st = live.state()
    const all = peersNow()
    // the head count, the faces and the arrivals are OTHER PEOPLE
    const ps = all.filter((p) => !p.self)
    word.textContent = t('Share')
    count.textContent = ps.length ? String(ps.length) : ''
    root.dataset.state = st
    const tip = title(st, st === 'off' ? all.length : ps.length)
    // the name is the word; the state is its description (the tooltip)
    button.title = tip
    button.setAttribute('aria-label', t('Share'))
    faces.replaceChildren()
    for (const p of ps.slice(0, 4)) {
      const f = el('button', 'd-face', initial(p.name))
      f.type = 'button'
      f.style.background = peerColor(p.actor)
      f.classList.toggle('on', presence?.following === p.actor)
      f.classList.toggle('away', p.away)
      const name = p.name || t('Guest')
      f.title = presence?.following === p.actor ? t('Stop following {name}', { name }) : t('Follow {name}', { name })
      f.setAttribute('aria-label', f.title)
      f.setAttribute('aria-pressed', String(presence?.following === p.actor))
      f.addEventListener('click', () => presence?.follow(presence.following === p.actor ? null : p.actor))
      faces.append(f)
    }
    if (ps.length > 4) faces.append(el('span', 'd-face more', `+${ps.length - 4}`))
    // arrivals and departures, said once each; quiet in a crowd
    const now = new Map(ps.map((p) => [p.actor, p.name || t('Guest')]))
    if (now.size <= 8) {
      for (const [a, n] of now) if (!known.has(a) && st !== 'off') host.toast(t('{name} joined', { name: n }))
      for (const [a, n] of known) if (!now.has(a) && st !== 'off') host.toast(t('{name} left', { name: n }))
    }
    known = now
  }
  if (presence) presence.onFollow = () => paintBar()

  const repaintPeople = (): void => { paintBar(); presence?.peersChanged(); if (dlg?.isOpen) fill() }
  live.onSharing((on) => host.toast(on ? t('Sharing was started in another tab of this file') : t('Sharing was stopped in another tab of this file')))
  live.onChange(() => { tabs?.refresh(); repaintPeople() })
  if (tabs) tabs.onChange = repaintPeople
  paintBar()

  // ── the dialog
  const body = el('div', 'd-form d-share-dlg')
  let dlg: ReturnType<typeof createDialog> | null = null

  async function writeCopy(copy: DrawDoc | null, suffix: string, done: string): Promise<void> {
    if (!copy) return
    try {
      const ok = await writeUpdatedFileAs(await serializeAuto(copy), copy, { suffix })
      if (ok) host.toast(done)
    } catch (e) {
      host.toast(t('Could not save: {why}', { why: (e as Error).message }))
    }
  }

  function action(label: string, hint: string, run: () => void, primary = false): HTMLButtonElement {
    const b = el('button', primary ? 'd-btn d-primary' : 'd-btn d-share-act', label)
    b.type = 'button'
    if (hint) b.title = hint
    b.addEventListener('click', run)
    return b
  }

  function fill(): void {
    const st = live.state()
    const doc = store.doc
    const ps = peersNow()
    body.replaceChildren()

    // your name: it is what everybody else sees beside your pointer
    const nameRow = el('label', 'd-share-name')
    nameRow.append(el('span', '', t('Your name')))
    const name = el('input')
    name.type = 'text'
    name.maxLength = 60
    name.value = myName()
    name.placeholder = t('Guest')
    name.setAttribute('autocomplete', 'nickname')
    name.addEventListener('input', () => { try { lsSet('bento-author', name.value.trim()) } catch { /* no storage */ } })
    name.addEventListener('change', () => session?.hello())
    nameRow.append(name)
    body.append(nameRow, el('p', 'd-hint', t('Shown next to your pointer, and kept only in this browser.')))

    const status = el('p', 'd-share-status')
    status.dataset.state = st
    status.textContent = st === 'live' ? t('Live: {n} connected', { n: String(ps.length + 1) })
      : st === 'connecting' ? t('Connecting…')
        : st === 'viewer' ? t('This copy follows a live drawing and cannot change it.')
          : st === 'offline' ? t('Offline mode is on in this browser. Nothing leaves this computer.')
            : ps.length ? t('Not shared. Other tabs of this file on this computer stay in step.') : t('Not shared.')
    body.append(status)

    // people, with where they are; a click follows them
    if (ps.length) {
      body.append(el('div', 'd-caption', t('People')))
      const list = el('div', 'd-people')
      const me = el('div', 'd-person me')
      me.append(el('span', 'd-face', initial(myName() || t('Guest'))), el('span', 'd-person-name', t('{name} (you)', { name: myName() || t('Guest') })))
      list.append(me)
      for (const p of ps) {
        if (p.self) {
          // you, in another tab of this browser: neutral, and nobody to follow
          const row = el('div', 'd-person me self')
          row.append(el('span', 'd-face', initial(myName() || t('Guest'))), el('span', 'd-person-name', t('You (another tab)')))
          list.append(row)
          continue
        }
        const row = el('button', 'd-person')
        row.type = 'button'
        const f = el('span', 'd-face', initial(p.name))
        f.style.background = peerColor(p.actor)
        const page = store.doc.pages.find((x) => x.id === p.page)
        row.append(f, el('span', 'd-person-name', p.name || t('Guest')), el('span', 'd-person-where', page?.name ?? ''))
        row.title = t('Follow {name}', { name: p.name || t('Guest') })
        row.addEventListener('click', () => { dlg?.close(); presence?.follow(p.actor) })
        list.append(row)
      }
      body.append(list)
    }

    if (st === 'offline' || st === 'viewer' || !session) return
    const acts = el('div', 'd-share-acts')
    if (st === 'off') {
      if (store.readOnly || !copyCanWrite(doc)) return
      body.append(
        el('p', 'd-hint', t('The file is the key. Start sharing, then send a copy of the file: whoever opens it draws with you, live.')),
        el('p', 'd-hint', t('Changes travel end-to-end encrypted. The relay that passes them on sees only scrambled data, and the whole drawing stays in your file.')),
      )
      acts.append(action(t('Start sharing'), '', () => {
        void live.start().then((started) => {
          if (!started) { host.toast(t('Could not start sharing.')); return }
          host.toast(t('Live. Send someone a copy to bring them in.'))
          fill()
        })
      }, true))
      body.append(acts)
      return
    }
    // live, or connecting
    body.append(el('div', 'd-caption', t('Share a copy')))
    if (isOwner(doc)) {
      acts.append(action(t('Save an invite copy…'), t('Whoever opens it draws with you live. You stay the owner.'), () => {
        void mintInvite(doc.collab!.ownerPriv!, 'writer').then((inv) => writeCopy(inviteCopy(store.doc, inv), 'invite', t('Invite copy saved. Send it to bring someone in.')))
      }, true))
    }
    acts.append(action(t('Save a view-only copy…'), t('Whoever opens it follows every change and can change nothing.'), () => {
      void writeCopy(readerCopy(store.doc), 'view-only', t('View-only copy saved'))
    }))
    body.append(acts)
    body.append(el('p', 'd-hint', isOwner(doc)
      ? t('Send the copy any way you like. Whoever opens it joins you here.')
      : t('Only the copy that started sharing can make invite copies.')))
    if (store.dirty) body.append(el('p', 'd-hint', t('Save this drawing to keep it shared: the saved file joins again when it is opened.')))
    const stop = el('div', 'd-share-acts end')
    stop.append(action(t('Stop sharing'), t('This copy goes offline. The others carry on.'), () => {
      live.stop()
      host.toast(t('Stopped sharing'))
      fill()
    }))
    body.append(stop)
  }

  function openDialog(): void {
    dlg?.close()
    fill()
    // made again each time: its words are in the reader's language of now
    const done = el('button', 'd-btn', t('Done'))
    done.type = 'button'
    const d = createDialog({ title: t('Share this drawing'), content: body, actions: [done] })
    done.addEventListener('click', () => d.close())
    dlg = d
    d.open()
  }

  return { root, presence, openDialog, repaint: () => { paintBar(); if (dlg?.isOpen) openDialog() } }
}
