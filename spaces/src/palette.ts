// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// THE COMMAND PALETTE — every command the app offers (commands.ts), by name,
// from the keyboard. ⇧⌘P opens it; so does `>` typed at the start of ⌘K's
// search, as in VS Code, and deleting the `>` goes back to searching pages.
//
// Slides' palette (slides/src/editor/commands.ts openPalette) is the model:
// one input over one list, ↑↓ to choose, ⏎ to run, Esc to close and hand the
// focus back. What this one adds, each for a reason:
//
//   · the kernel dialog underneath (focus trap, scrim, Escape that wins over
//     the editor, focus returned to the opener), like every modal here;
//   · the CARET comes back too, not just the focus — Esc after ⇧⌘P puts you
//     back mid-word, where you were typing, not at the start of the block;
//   · matched characters are marked, so a fuzzy hit shows WHY it matched;
//   · a command that is off is listed (dimmed, with the reason) when the
//     query finds it, never run — "why can't I?" gets an answer;
//   · a second step for commands that need one more choice — Go to page…,
//     Move page to…, Language — in the same box, Backspace to step back.
//
// THE COMBOBOX PATTERN (WAI-ARIA 1.2): focus stays in the input (role
// combobox) and the list is a listbox whose active option is named by
// aria-activedescendant, so a screen reader announces each row as the arrows
// move, and a polite live region says how many matched.
//
// Recently used commands are READER-LOCAL: this browser's localStorage,
// through the kernel's guarded accessors, never the document — a mailed file
// does not carry what its last reader did.

import { createDialog, type Dialog } from '../../kernel/src/ui/dialog.ts'
import '../../kernel/src/ui/dialog.css'
import { lsJson, lsSetJson } from '../../kernel/src/storage.ts'
import { resolvedTheme, setTheme } from '../../kernel/src/theme.ts'
import { isEncryptionActive } from '../../kernel/src/save.ts'
import { t, localeChoices } from './i18n'
import { ICONS } from './icons'
import { keys } from './menus.ts'
import { downloadMarkdown } from './about'
import { openPageExport, type ExportHost } from './exportui.ts'
import {
  duplicate, copyJson, openPassword, openRemovePassword, openHistory, openFileHistory, openReplaceJson,
  type DocHost,
} from './doccmds.ts'
import {
  allCommands, rank, rankItems, sectionLabel, shownSection, offLabel, offReason,
  type Command, type CommandHost, type PickOpts, type Ranked, type PickItem,
} from './commands.ts'
import './palette.css'

// THE ENTRY THIS DOCUMENT OPENED ON, tagged at load, so "Back" can tell an
// entry of this space from the page before the file (commands.ts go:back).
// Every later in-space entry is the store's pushState(null) or a fragment
// link, so an untagged state is always one of ours. Only the state is
// replaced, never the URL — legal from an opaque file:// origin. A reload on a
// later entry tags THAT one: Back is then off a step early, never late.
const OPENED_ON = 'bento-sp-opened-on'
let tagged = false
try {
  if (history.state == null) history.replaceState({ [OPENED_ON]: true }, '')
  tagged = (history.state as Record<string, unknown> | null)?.[OPENED_ON] === true
} catch { /* no history to tag: Back stays off */ }
function canGoBack(): boolean {
  try { return tagged && !(history.state as Record<string, unknown> | null)?.[OPENED_ON] } catch { return false }
}

/** What the editor hands over: the commands' host, less what is built here. */
export type EditorHost = Omit<CommandHost, 'doc' | 'pick' | 't' | 'toggleDark' | 'languages' | 'canGoBack'> & {
  docHost(): DocHost
  exportHost(): ExportHost
  exportDeck(): void
  /** take down whatever overlay the editor has up (a menu, a popover) */
  closeOverlay(): void
}

const PICK_ROWS = 200
const RECENT_KEY = 'bento-sp-recent-commands'
const RECENT_MAX = 8
let recentMem: string[] | null = null

/** In memory first; localStorage when the browser allows it. */
function recent(): string[] {
  recentMem ??= lsJson<string[]>(RECENT_KEY, []).filter((x) => typeof x === 'string').slice(0, RECENT_MAX)
  return recentMem
}
function remember(id: string): void {
  recentMem = [id, ...recent().filter((x) => x !== id)].slice(0, RECENT_MAX)
  lsSetJson(RECENT_KEY, recentMem)
}

let live: Dialog | null = null
let seq = 0

/** The full host: the editor's half, and the half that lives here. */
function fullHost(e: EditorHost): CommandHost {
  const dh = () => e.docHost()
  const h: CommandHost = Object.create(e)
  return Object.assign(h, {
    t: t as CommandHost['t'],
    toggleDark: () => { setTheme(resolvedTheme() === 'dark' ? 'light' : 'dark') },
    languages: () => localeChoices().map((c) => ({ code: c.code, label: c.label })),
    canGoBack,
    pick: (o: PickOpts) => open(e, { pick: o }),
    doc: {
      encrypted: () => isEncryptionActive(),
      saveCopy: () => dh().saveCopy(),
      duplicate: () => duplicate(dh()),
      exportMarkdown: () => dh().exportMarkdown(),
      exportSpace: () => dh().exportSpace(),
      exportPageMarkdown: () => { const id = e.store.page?.id; if (id) downloadMarkdown(e.store, id) },
      exportPage: (f: 'html' | 'docx') => openPageExport(e.exportHost(), f),
      exportDeck: () => e.exportDeck(),
      password: () => openPassword(dh()),
      removePassword: () => openRemovePassword(dh()),
      history: () => openHistory(dh()),
      fileHistory: () => openFileHistory(dh()),
      copyJson: () => copyJson(dh()),
      replaceJson: () => openReplaceJson(dh()),
      startEmpty: () => dh().startEmpty(),
      importMarkdown: () => dh().importMarkdown(),
    },
  })
}

/** ⇧⌘P: the palette, with `query` already typed (what followed ⌘K's `>`). */
export function openPalette(e: EditorHost, query = ''): void {
  open(e, { query })
}

/** Is the palette up? (The editor's ⇧⌘P must not stack a second one.) */
export function paletteOpen(): boolean { return !!live?.isOpen }

function open(e: EditorHost, o: { query?: string; pick?: PickOpts }): void {
  live?.close()
  e.closeOverlay()
  const h = fullHost(e)
  const cmds = allCommands()
  const pick = o.pick ?? null
  const id = `sp-pal-${++seq}`

  // THE CARET, to hand back on close. The dialog returns FOCUS to the opener,
  // and focus() on a contenteditable puts the caret wherever the engine
  // likes — the start of the block, measured — not where it was.
  const sel = getSelection()
  const saved = sel && sel.rangeCount && (sel.anchorNode as Node | null)?.parentElement?.closest('[contenteditable="true"]')
    ? sel.getRangeAt(0).cloneRange() : null

  const body = document.createElement('div')
  body.className = 'sp-pal'
  const input = document.createElement('input')
  input.type = 'text'
  input.className = 'sp-pal-input'
  input.spellcheck = false
  input.autocomplete = 'off'
  input.setAttribute('role', 'combobox')
  input.setAttribute('aria-expanded', 'true')
  input.setAttribute('aria-autocomplete', 'list')
  input.setAttribute('aria-controls', `${id}-list`)
  input.setAttribute('aria-label', pick ? pick.placeholder : t('Type a command…'))
  input.placeholder = pick ? pick.placeholder : t('Type a command…')
  input.value = pick ? '' : '>' + (o.query ?? '')
  const list = document.createElement('ul')
  list.className = 'sp-pal-list'
  list.id = `${id}-list`
  list.setAttribute('role', 'listbox')
  list.setAttribute('aria-label', pick ? pick.placeholder : t('Command palette'))
  const status = document.createElement('div')
  status.className = 'sp-vh'
  status.setAttribute('role', 'status')
  status.setAttribute('aria-live', 'polite')
  const foot = document.createElement('div')
  foot.className = 'sp-pal-foot'
  foot.setAttribute('aria-hidden', 'true')
  for (const [k, what] of [['↑↓', t('to choose')], ['↵', t('to run')], ['esc', t('to close')]]) {
    const span = document.createElement('span')
    const kbd = document.createElement('kbd')
    kbd.textContent = k
    span.append(kbd, ' ' + what)
    foot.append(span)
  }
  // the input's row: in a second step, the command it belongs to sits before
  // the query, so "tr" is plainly a page to move TO rather than a command
  const head = document.createElement('div')
  head.className = 'sp-pal-head'
  if (pick?.title) {
    const step = document.createElement('span')
    step.className = 'sp-pal-step'
    step.textContent = pick.title
    step.id = `${id}-step`
    head.append(step)
    input.setAttribute('aria-describedby', step.id)
  }
  head.append(input)
  body.append(head, list, status, foot)

  const d = createDialog({
    label: t('Command palette'), content: body,
    onClose: () => {
      if (live === d) live = null
      // after the dialog has put the focus back on the opener
      if (saved && saved.startContainer.isConnected) {
        const host = (saved.startContainer as Node).parentElement?.closest<HTMLElement>('[contenteditable="true"]')
        if (host && (document.activeElement === host || document.activeElement === document.body)) {
          if (document.activeElement !== host) host.focus({ preventScroll: true })
          const s = getSelection()
          s?.removeAllRanges()
          s?.addRange(saved)
        }
      }
    },
  })
  d.card.classList.add('sp-dlg', 'sp-pal-card')
  d.root.classList.add('sp-dlg-top', 'sp-pal-overlay')

  type Row = { ranked?: Ranked; item?: PickItem; hits?: number[] }
  let rows: Row[] = []
  let at = 0

  const marked = (text: string, hits: number[]): DocumentFragment => {
    // textContent only: a page title is the document's, so it is untrusted
    const f = document.createDocumentFragment()
    const set = new Set(hits)
    let run = ''
    let inHit = false
    const flush = () => {
      if (!run) return
      if (inHit) { const m = document.createElement('mark'); m.className = 'sp-pal-hit'; m.textContent = run; f.append(m) }
      else f.append(run)
      run = ''
    }
    // hits are UTF-16 positions, as fuzzy() indexes the string
    for (let i = 0; i < text.length; i++) {
      const hit = set.has(i)
      if (hit !== inHit) { flush(); inHit = hit }
      run += text[i]
    }
    flush()
    return f
  }

  const option = (i: number, icon: string, sec: string, secHits: number[], name: string, nameHits: number[], end: HTMLElement | null, off: boolean): HTMLLIElement => {
    const li = document.createElement('li')
    li.id = `${id}-o${i}`
    li.className = 'sp-pal-row'
    li.setAttribute('role', 'option')
    li.setAttribute('aria-selected', 'false')
    if (off) { li.setAttribute('aria-disabled', 'true'); li.classList.add('sp-pal-off') }
    const ico = document.createElement('span')
    ico.className = 'sp-pal-ico'
    ico.setAttribute('aria-hidden', 'true')
    ico.innerHTML = icon // the app's own static SVG (icons.ts), never content
    const txt = document.createElement('span')
    txt.className = 'sp-pal-txt'
    if (sec) {
      const s = document.createElement('span')
      s.className = 'sp-pal-sec'
      s.append(marked(sec, secHits))
      txt.append(s, ' ')
    }
    const n = document.createElement('span')
    n.className = 'sp-pal-name'
    n.append(marked(name, nameHits))
    txt.append(n)
    li.append(ico, txt)
    if (end) li.append(end)
    li.addEventListener('mousedown', (ev) => ev.preventDefault()) // the input keeps the focus
    li.addEventListener('mousemove', () => { if (at !== i) { at = i; mark() } })
    li.addEventListener('click', () => { at = i; runAt(i) })
    return li
  }

  const caption = (text: string): HTMLLIElement => {
    const li = document.createElement('li')
    li.className = 'sp-pal-cap'
    li.setAttribute('role', 'presentation')
    li.textContent = text
    return li
  }

  const paint = () => {
    list.textContent = ''
    rows = []
    if (pick) {
      // the best PICK_ROWS: a space of ten thousand pages must not paint ten
      // thousand rows per keystroke, and the one you want is a few letters away
      for (const { item, hits } of rankItems(pick.items, input.value).slice(0, PICK_ROWS)) {
        const i = rows.length
        rows.push({ item, hits })
        const end = item.detail ? Object.assign(document.createElement('span'), { className: 'sp-pal-detail' }) : null
        if (end) end.append(marked(item.detail!, []))
        list.append(option(i, ICONS[item.icon ?? 'page'], '', [], item.label, hits, end, false))
      }
    } else {
      const q = input.value.slice(1)
      const ranked = rank(cmds, q, h, recent())
      const rec = new Set(recent())
      const recentRun = q.trim() ? 0 : ranked.findIndex((r) => !rec.has(r.cmd.id))
      if (recentRun > 0) list.append(caption(t('Recently used')))
      ranked.forEach((r, i) => {
        if (recentRun > 0 && i === recentRun) {
          const rule = document.createElement('li')
          rule.className = 'sp-pal-rule'
          rule.setAttribute('role', 'presentation')
          list.append(rule)
        }
        rows.push({ ranked: r })
        let end: HTMLElement | null = null
        if (r.off) {
          end = document.createElement('span')
          end.className = 'sp-pal-why'
          end.textContent = offLabel(r.off, t)
        } else if (r.cmd.keys) {
          end = document.createElement('kbd')
          end.className = 'sp-pal-kbd'
          end.textContent = keys(...r.cmd.keys)
        }
        const sec = shownSection(r.cmd.section) ? sectionLabel(r.cmd.section, t) : ''
        const li = option(i, ICONS[r.cmd.icon], sec, r.sectionHits, r.cmd.label(t), r.labelHits, end, !!r.off)
        li.dataset.cmd = r.cmd.id
        list.append(li)
      })
    }
    if (!rows.length) {
      const li = document.createElement('li')
      li.className = 'sp-pal-empty'
      li.setAttribute('role', 'presentation')
      li.textContent = pick ? t('Nothing found') : t('No matching command')
      list.append(li)
    }
    // the first row that RUNS, so ⏎ never lands on a dimmed one by default
    at = Math.max(0, rows.findIndex((r) => !r.ranked?.off))
    status.textContent = rows.length ? t('{n} results', { n: rows.length }) : list.textContent ?? ''
    mark()
  }

  const mark = () => {
    const opts = list.querySelectorAll<HTMLElement>('[role="option"]')
    opts.forEach((li, i) => {
      li.setAttribute('aria-selected', String(i === at))
      li.classList.toggle('sp-sel', i === at)
    })
    const cur = opts[at]
    if (cur) {
      input.setAttribute('aria-activedescendant', cur.id)
      cur.scrollIntoView?.({ block: 'nearest' })
    } else input.removeAttribute('aria-activedescendant')
  }

  const runAt = (i: number) => {
    const r = rows[i]
    if (!r) return
    if (r.ranked) {
      const cmd: Command = r.ranked.cmd
      // ASKED AGAIN AT ⏎, not trusted from the paint: a collaborator can
      // delete the caret's block, or the file turn read-only, while the list
      // sits open — and a command must not run on a world that has moved
      const off = r.ranked.off ?? offReason(cmd, h)
      if (off) { status.textContent = offLabel(off, t); return }
      remember(cmd.id)
      d.close()
      cmd.run(h)
      return
    }
    if (r.item && pick) {
      d.close()
      pick.onPick(r.item.id)
    }
  }

  input.addEventListener('input', () => {
    // `>` IS THE MODE. Delete it and this is ⌘K's page search again, with
    // whatever you had typed — VS Code's rule, both ways round.
    if (!pick && !input.value.startsWith('>')) {
      const q = input.value
      d.close()
      e.openSearch(q)
      return
    }
    paint()
  })
  input.addEventListener('keydown', (ev) => {
    if (ev.isComposing || ev.keyCode === 229) return // ⏎ ends an IME composition; it does not run
    const n = rows.length
    if (ev.key === 'ArrowDown' && n) { ev.preventDefault(); at = (at + 1) % n; mark() }
    else if (ev.key === 'ArrowUp' && n) { ev.preventDefault(); at = (at - 1 + n) % n; mark() }
    else if (ev.key === 'Home' && n && ev.ctrlKey) { ev.preventDefault(); at = 0; mark() }
    else if (ev.key === 'End' && n && ev.ctrlKey) { ev.preventDefault(); at = n - 1; mark() }
    else if (ev.key === 'PageDown' && n) { ev.preventDefault(); at = Math.min(n - 1, at + 8); mark() }
    else if (ev.key === 'PageUp' && n) { ev.preventDefault(); at = Math.max(0, at - 8); mark() }
    else if (ev.key === 'Enter') { ev.preventDefault(); runAt(at) }
    // one step back out of a second step: Backspace on an empty query
    else if (ev.key === 'Backspace' && pick && !input.value) { ev.preventDefault(); open(e, {}) }
  })

  live = d
  d.open()
  paint()
  input.focus()
  // the caret after the `>`, never selecting it
  input.setSelectionRange(input.value.length, input.value.length)
}
