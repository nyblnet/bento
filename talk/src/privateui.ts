// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// "Start a private talk…": the sidebar entry, "Message <name> privately…" on a
// person's name (in a message row and in the list of who is here), and the two
// dialogs that make the private talk and hand out its files.
//
// What a private talk is, and why it is another file, is private.ts. This
// module only asks, mints and writes, and it holds one rule above the rest:
// THE OPEN TALK IS NOT TOUCHED. Nothing here commits to its store, marks it
// unsaved or saves it, unless the person ticks "post a note", and that note is
// a plain message with no link, room or key in it. The private talk's
// credentials are minted fresh by the kernel (mintCollab), its invite is
// signed by its OWN owner key (mintInvite), and both files are written through
// the kernel's copy writer (writeUpdatedFileAs), as every other copy is.
//
// It hooks into the view from outside (delegated listeners and one inserted
// button), so view.ts is not edited for it.
//
// Every name here was typed by somebody else: it reaches the screen through
// textContent and t() placeholders only, and the title through the store's
// own value, never markup.

import { createDialog } from '../../kernel/src/ui/dialog.ts'
import { mintCollab, mintInvite } from '../../kernel/src/sync/online.ts'
import { serializeFile, writeUpdatedFileAs } from '../../kernel/src/save.ts'
import { t } from './i18n.ts'
import { leaveDrawer } from './sidebar.ts'
import { channelOf, post, type TalkDoc } from './model.ts'
import { STARTER_AUTHOR } from './starter.ts'
import type { Store } from './store.ts'
import { authorId, authorName, me, setAuthorName } from './viewer.ts'
import { asText, oneLine, privateTitle, privateTalk, privateInvite, privateFileName, MAX_NAME, MAX_TITLE } from './private.ts'
import './private.css'

export interface PrivateHost {
  store: Store
  status(text: string): void
  /** the reader's name changed (a presence event) */
  nameChanged(): void
}

const el = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}
const button = (label: string, cls = 'tk-btn'): HTMLButtonElement => {
  const b = el('button', cls, label)
  b.type = 'button'
  return b
}

/** Wire the entry points into the view under `root`; returns `open`, which is
 *  also what the scripting surface and the rig can call. */
export function wirePrivate(root: HTMLElement, host: PrivateHost): { open(name?: string): void } {
  const { store } = host

  // ───────────────────────────────────────────── the sidebar entry
  // Below the channels: the list is repainted (and re-said, on a language
  // change) by the view, so this entry is re-said whenever it is.
  const channels = root.querySelector<HTMLElement>('#tkChannels')
  const entry = button('', 'tk-private-start')
  entry.id = 'tkPrivate'
  const sayEntry = (): void => { entry.textContent = t('Start a private talk…') }
  sayEntry()
  entry.onclick = () => { leaveDrawer(root); open() }
  if (channels) {
    channels.after(entry)
    new MutationObserver(sayEntry).observe(channels, { childList: true })
  }

  // ───────────────────────────────────────────── a person's name
  let pop: { box: HTMLElement; anchor: HTMLElement; off: () => void } | null = null
  const closePop = (focus = false): void => {
    if (!pop) return
    const { box, anchor, off } = pop
    pop = null
    off()
    box.remove()
    if (focus && anchor.isConnected) anchor.focus()
  }
  const showPop = (anchor: HTMLElement, name: string): void => {
    closePop()
    const box = el('div', 'tk-pop')
    box.setAttribute('role', 'menu')
    const item = button(t('Message {name} privately…', { name: oneLine(name) || t('Someone') }), 'tk-pop-item')
    item.setAttribute('role', 'menuitem')
    item.onclick = () => { closePop(); open(name) }
    box.append(item)
    document.body.append(box)
    const r = anchor.getBoundingClientRect()
    const w = box.offsetWidth, h = box.offsetHeight
    box.style.left = Math.max(8, Math.min(r.left, innerWidth - w - 8)) + 'px'
    box.style.top = (r.bottom + 4 + h > innerHeight - 8 ? Math.max(8, r.top - h - 4) : r.bottom + 4) + 'px'
    const away = (e: Event): void => { if (!box.contains(e.target as Node) && e.target !== anchor) closePop() }
    const key = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePop(true) }
    }
    const scroller = root.querySelector('#tkScroll')
    const gone = (): void => closePop()
    document.addEventListener('mousedown', away, true)
    box.addEventListener('keydown', key)
    scroller?.addEventListener('scroll', gone, { passive: true })
    window.addEventListener('resize', gone)
    pop = {
      box, anchor,
      off: () => {
        document.removeEventListener('mousedown', away, true)
        scroller?.removeEventListener('scroll', gone)
        window.removeEventListener('resize', gone)
      },
    }
    item.focus()
  }

  /** The person a click on `target` names, unless it is this reader or the app. */
  const personAt = (target: EventTarget | null): { anchor: HTMLElement; name: string } | null => {
    const node = target instanceof Element ? target : null
    const nameEl = node?.closest<HTMLElement>('.tk-msg .tk-name')
    if (nameEl) {
      const id = nameEl.closest<HTMLElement>('.tk-msg')?.dataset.id
      const m = id ? findMessage(store.doc, id) : undefined
      if (!m || m.by === authorId() || m.by === STARTER_AUTHOR) return null
      return { anchor: nameEl, name: m.name }
    }
    const person = node?.closest<HTMLElement>('#tkPeople .tk-person')
    if (person && person.previousElementSibling) { // the first is the reader
      return { anchor: person, name: person.querySelector('.tk-person-name')?.textContent ?? '' }
    }
    return null
  }
  root.addEventListener('click', (e) => {
    const who = personAt(e.target)
    if (!who) return
    if (pop?.anchor === who.anchor) { closePop(); return }
    showPop(who.anchor, who.name)
  })
  // the people here are reachable from the keyboard too
  const people = root.querySelector<HTMLElement>('#tkPeople')
  if (people) {
    const reach = (): void => {
      for (const li of people.querySelectorAll<HTMLElement>('.tk-person + .tk-person')) {
        if (li.tabIndex === 0) continue
        li.tabIndex = 0
        li.setAttribute('aria-haspopup', 'menu')
      }
    }
    reach()
    new MutationObserver(reach).observe(people, { childList: true })
    people.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter' && e.key !== ' ') return
      const who = personAt(e.target)
      if (!who || who.anchor !== e.target) return
      e.preventDefault()
      showPop(who.anchor, who.name)
    })
  }

  // ───────────────────────────────────────────── making it

  function open(name = ''): void {
    closePop()
    const body = el('div', 'tk-form tk-private')
    body.append(el('p', '', t('A private talk is a new talk file with its own key. Only people holding that file or its invite copy can read it; the members of this talk can’t join it.')))
    const field = (label: string, input: HTMLInputElement | HTMLTextAreaElement): typeof input => {
      const lab = el('label', '', label)
      lab.append(input)
      body.append(lab)
      return input
    }
    const text = (value: string, max: number): HTMLInputElement => {
      const i = el('input')
      i.type = 'text'
      i.maxLength = max
      i.value = value
      i.spellcheck = false
      return i
    }
    const mine = authorName() ? null : field(t('Your name'), text('', MAX_NAME)) as HTMLInputElement
    const other = field(t('With'), text(oneLine(name), MAX_NAME)) as HTMLInputElement
    other.placeholder = t('Their name')
    const title = field(t('Title'), text('', MAX_TITLE)) as HTMLInputElement
    let titled = false
    const autoTitle = (): void => {
      if (!titled) title.value = privateTitle(mine ? mine.value : authorName(), other.value, t('Private talk'))
    }
    autoTitle()
    title.oninput = () => { titled = !!title.value.trim() }
    other.oninput = autoTitle
    if (mine) mine.oninput = autoTitle
    const first = field(t('First message (optional)'), el('textarea')) as HTMLTextAreaElement
    first.rows = 3

    // the one way anything about it reaches this talk: asked for, and no link
    const ch = channelOf(store.doc, store.channelId)
    let note: HTMLInputElement | null = null
    if (!store.readOnly && ch) {
      const lab = el('label', 'tk-private-check')
      note = el('input')
      note.type = 'checkbox'
      lab.append(note, el('span', '', t('Post a note in #{channel} that you started it (no link and no key)', { channel: ch.name })))
      body.append(lab)
    }
    body.append(el('p', 'tk-dim', t('Nothing about it is written into this talk.')))

    const cancel = button(t('Cancel'))
    const create = button(t('Create private talk'), 'tk-btn tk-primary')
    const d = createDialog({ title: t('Start a private talk'), content: body, actions: [cancel, create], dismissOnBackdrop: false })
    cancel.onclick = () => d.close()
    let busy = false
    create.onclick = async () => {
      if (busy) return
      busy = true
      create.disabled = true
      if (mine && oneLine(mine.value)) { setAuthorName(oneLine(mine.value)); host.nameChanged() }
      const who = oneLine(other.value)
      const doc = privateTalk({
        title: oneLine(title.value, MAX_TITLE) || privateTitle(authorName(), who, t('Private talk')),
        creds: await mintCollab(),
        note: [
          who
            ? t('This is a private talk with {name}. It is its own file with its own key: only people holding this file or its invite copy can read it, and the members of any other talk can’t join it.', { name: asText(who) })
            : t('This is a private talk. It is its own file with its own key: only people holding this file or its invite copy can read it, and the members of any other talk can’t join it.'),
          t('To bring someone in, send them the invite copy. To add a password, choose Save ▾ → Set a password… here.'),
        ],
        author: me(),
        first: first.value,
      }, t('Private talk'))
      if (note?.checked && ch && !store.readOnly) {
        // the name as words, never a link or a mark (private.ts asText)
        const said = who ? t('I started a private talk with {name}.', { name: asText(who) }) : t('I started a private talk.')
        store.commit(() => { post(store.doc, ch.id, me(), said) })
      }
      d.close()
      ready(doc, who)
    }
    d.open()
    ;(mine ?? (other.value ? title : other)).focus()
  }

  /** The private talk exists only in this tab until it is written: save it,
   *  then save the other person's way in. */
  function ready(doc: TalkDoc, who: string): void {
    const body = el('div', 'tk-form tk-private')
    body.append(el('p', '', t('“{title}” has its own key. Only people holding its file or its invite copy can read it; the members of this talk can’t join it.', { title: doc.title })))
    const steps = el('ol', 'tk-private-steps')
    const step = (label: string, run: () => Promise<boolean>): { li: HTMLElement; done: () => boolean } => {
      const li = el('li')
      const go = button(label)
      const said = el('span', 'tk-private-done')
      said.setAttribute('role', 'status')
      let ok = false
      go.onclick = async () => {
        go.disabled = true
        try {
          if (await run()) { ok = true; said.textContent = t('Saved') }
        } catch (err) {
          said.textContent = t('Could not save: {why}', { why: (err as Error)?.message ?? String(err) })
        } finally {
          go.disabled = false
        }
      }
      li.append(go, said)
      steps.append(li)
      return { li, done: () => ok }
    }
    const own = step(t('Save the private talk…'), () =>
      // PLAIN, whatever seals the open talk: its password is this talk's, not
      // the private one's, and none of this talk is in it
      writeUpdatedFileAs(serializeFile(doc), doc, { suggestedName: privateFileName(doc.title) }))
    step(who ? t('Save an invite copy for {name}…', { name: who }) : t('Save an invite copy…'), async () => {
      const copy = privateInvite(doc, await mintInvite(doc.collab!.ownerPriv!, 'writer'))
      if (!copy) return false
      return writeUpdatedFileAs(serializeFile(copy), copy, { suggestedName: privateFileName(doc.title, 'invite') })
    })
    body.append(steps)
    body.append(el('p', 'tk-dim', t('Open the private talk to write in it. It and its invite copy go live when they are opened, end-to-end encrypted. It is saved without a password; set one from its About.')))
    const warn = el('p', 'tk-gate-err')
    warn.setAttribute('role', 'alert')
    body.append(warn)

    const done = button(t('Done'), 'tk-btn tk-primary')
    const d = createDialog({ title: t('Private talk ready'), content: body, actions: [done], dismissOnBackdrop: false })
    let warned = false
    done.onclick = () => {
      if (!own.done() && !warned) {
        warned = true
        warn.textContent = t('The private talk has not been saved. Press Done again to discard it.')
        return
      }
      d.close()
      if (own.done()) host.status(t('Private talk saved — open that file to use it'))
    }
    d.open()
  }

  return { open }
}

function findMessage(doc: TalkDoc, id: string) {
  for (const c of doc.channels) for (const m of c.messages) if (m.id === id) return m
  return undefined
}
