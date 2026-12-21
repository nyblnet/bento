// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// Search results on screen, and the filter hints under the search box.
//
// What a person searches for and what they find are both someone else's text
// (a name, a channel name, a message). Every one of them reaches the page as a
// text node; a match is a <mark> whose ONLY child is a text node made here.
// No innerHTML, no attribute built from their text. The query language is
// query.ts's; what matches is model.ts searchTalk's.
//
// Results are grouped by channel (the one with the newest hit first) and by
// day (newest first), each day read top to bottom, and each hit has the
// message before and after it, dimmed, so it reads in its place.

import { t } from './i18n.ts'
import { plain } from './md.ts'
import { searchTalk, timeOf, isArchived, filesOf, shownFileName, type Message, type SearchHit, type TalkDoc } from './model.ts'
import { archivedTag } from './sidebar.ts'
import { matchRanges, snippet, dayOf } from './query.ts'

/** A string with its ranges wrapped in <mark>, as text nodes. */
export function marked(text: string, ranges: Array<[number, number]>): DocumentFragment {
  const f = document.createDocumentFragment()
  let at = 0
  for (const [a, b] of ranges) {
    if (a < at || b <= a || b > text.length) continue
    if (a > at) f.appendChild(document.createTextNode(text.slice(at, a)))
    const m = document.createElement('mark')
    m.className = 'tk-hl'
    m.appendChild(document.createTextNode(text.slice(a, b)))
    f.appendChild(m)
    at = b
  }
  if (at < text.length) f.appendChild(document.createTextNode(text.slice(at)))
  return f
}

const node = <K extends keyof HTMLElementTagNameMap>(tag: K, cls = '', text = ''): HTMLElementTagNameMap[K] => {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text) n.textContent = text
  return n
}

/** What a message shows in a result: its text with the markdown marks
 *  dropped, or the name of its first file. */
const shown = (m: Message): string =>
  plain(String(m.text ?? ''), 100_000) || shownFileName(filesOf(m)[0]?.name)

const clock = (at: number): string =>
  timeOf(at) ? new Date(at).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' }) : ''

function dayLabel(day: string, at: number): string {
  if (!day) return ''
  const now = Date.now()
  if (day === dayOf(now)) return t('Today')
  const y = new Date(now)
  if (day === dayOf(new Date(y.getFullYear(), y.getMonth(), y.getDate() - 1, 12).getTime())) return t('Yesterday')
  const d = new Date(at)
  return d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: d.getFullYear() === new Date(now).getFullYear() ? undefined : 'numeric' })
}

/** The filters offered as chips: what each inserts, and what it means. */
function filters(): Array<{ token: string; tip: string; date?: boolean }> {
  return [
    { token: 'from:', tip: t('From a person') },
    { token: 'in:#', tip: t('In a channel') },
    { token: 'has:file', tip: t('With a file') },
    { token: 'has:link', tip: t('With a link') },
    { token: 'has:pin', tip: t('Pinned') },
    { token: 'is:thread', tip: t('In a thread') },
    { token: 'mentions:me', tip: t('Mentions me') },
    { token: 'before:', tip: t('Before a day'), date: true },
    { token: 'after:', tip: t('After a day'), date: true },
    { token: 'on:', tip: t('On a day'), date: true },
  ]
}

/** Put a filter at the end of the box and let the view search again. A date
 *  filter comes with today's date, selected, to type over. */
function insert(box: HTMLInputElement, token: string, date: boolean): void {
  const base = box.value.replace(/\s+$/, '')
  const sep = base ? ' ' : ''
  const value = date ? dayOf(Date.now()) : ''
  const at = base.length + sep.length + token.length
  const open = !date && (token.endsWith(':') || token.endsWith('#'))
  box.value = base + sep + token + value + (open ? '' : ' ')
  box.focus()
  if (date) box.setSelectionRange(at, at + value.length)
  else box.setSelectionRange(box.value.length, box.value.length)
  box.dispatchEvent(new Event('input', { bubbles: true }))
}

/** The row of filter chips. Pressing one does not take focus from the box. */
function chipRow(box: HTMLInputElement): HTMLElement {
  const row = node('div', 'tk-search-chips')
  row.setAttribute('role', 'group')
  row.setAttribute('aria-label', t('Search filters'))
  for (const f of filters()) {
    const b = node('button', 'tk-search-chip', f.token)
    b.type = 'button'
    b.title = f.tip
    b.setAttribute('aria-label', `${f.token} ${f.tip}`)
    b.onmousedown = (e) => e.preventDefault()
    b.onclick = () => insert(box, f.token, !!f.date)
    row.appendChild(b)
  }
  return row
}

/**
 * The search box's own additions, wired once: the filter hints under it while
 * it is focused and empty, and Down or Enter to the first result.
 */
export function wireSearchBox(box: HTMLInputElement): void {
  if (box.dataset.tkSearchWired) return
  box.dataset.tkSearchWired = '1'
  const chan = box.closest<HTMLElement>('.tk-chan')
  const head = box.closest<HTMLElement>('.tk-chan-head')
  let tips: HTMLElement | null = null
  const hide = () => { tips?.remove(); tips = null }
  const show = () => {
    if (!chan || !head || box.value.trim()) { hide(); return }
    hide()
    tips = node('div', 'tk-search-tips')
    tips.id = 'tkSearchTips'
    tips.appendChild(node('div', 'tk-search-tips-head', t('Narrow the search with a filter. Dates are YYYY-MM-DD, your local day.')))
    tips.appendChild(chipRow(box))
    tips.style.top = head.offsetTop + head.offsetHeight + 'px'
    chan.appendChild(tips)
  }
  box.addEventListener('focus', show)
  box.addEventListener('blur', hide)
  box.addEventListener('input', () => { if (box.value.trim()) hide(); else if (document.activeElement === box) show() })
  box.addEventListener('keydown', (e) => {
    if (e.isComposing) return
    if (e.key === 'Escape') { hide(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'Enter') return
    const first = document.querySelector<HTMLElement>('#tkList .tk-hit')
    if (!first || !box.value.trim()) return
    e.preventDefault()
    first.focus()
  })
}

/** Up and Down walk the results; Esc goes back to the box. */
function hitKeys(list: HTMLElement, box: HTMLInputElement | null, b: HTMLButtonElement): void {
  b.onkeydown = (e) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return
    if (e.key === 'Escape' && box) { e.preventDefault(); box.focus(); return }
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
    e.preventDefault()
    const all = [...list.querySelectorAll<HTMLElement>('.tk-hit')]
    const i = all.indexOf(b)
    const to = e.key === 'ArrowDown' ? all[i + 1] : all[i - 1]
    if (to) to.focus()
    else if (e.key === 'ArrowUp' && box) box.focus()
  }
}

export interface SearchPaint {
  doc: TalkDoc
  query: string
  /** the reader's author id (from:me, mentions:me) */
  me: string
  /** a result was chosen: open its channel and show it */
  pick(channelId: string, messageId: string): void
}

/** Paint the results of `p.query` into `list`, replacing what is there. */
export function paintSearchResults(list: HTMLElement, p: SearchPaint): void {
  const box = document.getElementById('tkSearch') as HTMLInputElement | null
  const { query: q, hits, total } = searchTalk(p.doc, p.query, 200, { me: p.me })
  const asked = p.query.trim()
  const head = node('div', 'tk-search-head')
  head.appendChild(node('span', 'tk-search-count', hits.length
    ? t('{n} result(s) for “{q}”', { n: total, q: asked })
    : t('Nothing found for “{q}”', { q: asked })))
  if (total > hits.length) head.appendChild(node('span', 'tk-search-more', ' ' + t('Showing the newest {n}.', { n: hits.length })))
  if (q.invalid.length) head.appendChild(node('div', 'tk-search-bad', t('Not understood: {list}', { list: q.invalid.join(' ') })))
  if (box) head.appendChild(chipRow(box))
  const out: HTMLElement[] = [head]

  // channel (newest hit first) → day (newest first) → hits in reading order
  const byChannel = new Map<string, Map<string, SearchHit[]>>()
  for (const h of hits) {
    const days = byChannel.get(h.channel.id) ?? new Map<string, SearchHit[]>()
    byChannel.set(h.channel.id, days)
    const day = dayOf(h.message.at)
    const list = days.get(day) ?? []
    days.set(day, list)
    list.push(h)
  }
  const terms = q.terms
  for (const days of byChannel.values()) {
    const channel = [...days.values()][0][0].channel
    const group = node('section', 'tk-search-group')
    group.appendChild(node('h2', 'tk-search-ch', '#' + String(channel.name ?? '')))
    for (const [day, dayHits] of days) {
      const ordered = [...dayHits].reverse()
      group.appendChild(node('div', 'tk-day', dayLabel(day, ordered[0].message.at)))
      ordered.forEach((h, k) => {
        const res = node('div', 'tk-result')
        // context: the message either side, unless it is a result shown next to this one
        if (h.prev && ordered[k - 1]?.message !== h.prev) res.appendChild(contextLine(h.prev))
        const b = node('button', 'tk-hit')
        b.type = 'button'
        b.dataset.id = h.message.id
        const top = node('div', 'tk-meta')
        const name = String(h.message.name ?? '') || t('Someone')
        const who = node('b', 'tk-name')
        who.appendChild(marked(name, matchRanges(name, terms)))
        top.appendChild(who)
        top.appendChild(node('span', 'tk-time', clock(h.message.at)))
        // an archived channel's message is found, and says so (sidebar.ts)
        if (isArchived(h.channel)) top.appendChild(archivedTag())
        b.appendChild(top)
        const sn = snippet(shown(h.message), terms, 240)
        const text = node('div', 'tk-text')
        text.appendChild(marked(sn.text, sn.ranges))
        b.appendChild(text)
        // the files it carries, by name: a word may have matched one of them
        // (has:file, plan.pdf), and the text alone would not show why
        const files = filesOf(h.message)
        if (files.length && String(h.message.text ?? '').trim()) {
          const line = node('div', 'tk-hit-files')
          files.slice(0, 4).forEach((f, i) => {
            if (i) line.appendChild(document.createTextNode(' · '))
            const fname = shownFileName(f.name)
            line.appendChild(marked(fname, matchRanges(fname, terms)))
          })
          if (files.length > 4) line.appendChild(document.createTextNode(' · +' + (files.length - 4)))
          b.appendChild(line)
        }
        b.onclick = () => p.pick(channel.id, h.message.id)
        hitKeys(list, box, b)
        res.appendChild(b)
        if (h.next && ordered[k + 1]?.message !== h.next) res.appendChild(contextLine(h.next))
        group.appendChild(res)
      })
    }
    out.push(group)
  }
  // a repaint while a result has the focus (a message arrived, a peer edited
  // one) keeps it on that result, so a keyboard reader is not thrown to <body>
  const had = document.activeElement instanceof HTMLElement && list.contains(document.activeElement)
    ? document.activeElement.closest<HTMLElement>('.tk-hit')?.dataset.id : undefined
  list.replaceChildren(...out)
  if (had !== undefined) [...list.querySelectorAll<HTMLElement>('.tk-hit')].find((n) => n.dataset.id === had)?.focus({ preventScroll: true })
}

function contextLine(m: Message): HTMLElement {
  const line = node('div', 'tk-ctx')
  line.appendChild(node('b', 'tk-ctx-name', String(m.name ?? '') || t('Someone')))
  line.appendChild(node('span', 'tk-ctx-text', snippet(shown(m), [], 140).text))
  return line
}
