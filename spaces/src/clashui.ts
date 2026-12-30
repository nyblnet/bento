// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// TWO PEOPLE WROTE IN ONE PLACE, AND NEITHER HAD SEEN WHAT THE OTHER WROTE.
//
// One of the two stands, the same in every copy (kernel/src/ownwords.ts). Whose does not is told: what they had written, and
// what is there now. One notice for all of them; it stays until it is answered. The words are bento/dash's (dash/src/main.ts
// `clashed`), so that the apps say one thing in one way.
import { t } from './i18n.ts'
import { fieldByKey } from './fields.ts'
import { valueText } from './exportcommon.ts'
import { relCtx } from './relations.ts'
import { plain } from './lostwords.ts'
import type { SpacesDoc } from './model.ts'
import type { LostWords, PlaceNow } from '../../kernel/src/ownwords.ts'

export interface ClashHost {
  doc(): SpacesDoc
  place(l: LostWords): PlaceNow | undefined
  /** what was written goes in again, as one step; those that found their place */
  mend(l: readonly LostWords[]): LostWords[]
  show(page: string, block?: string): void
  notice(text: string): void
}
const SEP = '\u001f', WAIT_MS = 700
const idOf = (l: LostWords): string => `${l.node} ${l.k} ${l.part}`

export class ClashBar {
  private list = new Map<string, LostWords>()
  private bar: HTMLElement | null = null
  private timer = 0
  private readonly h: ClashHost
  constructor(h: ClashHost) { this.h = h }
  get waiting(): boolean { return this.list.size > 0 }

  /** (Shown a moment later: what somebody takes back at once is right again by itself.) */
  add(lost: readonly LostWords[]): void {
    for (const l of lost) if (this.says(l, l.mine)) { this.list.delete(idOf(l)); this.list.set(idOf(l), l) }
    this.soon(WAIT_MS)
  }
  /** The document changed: theirs may be another by now, and whoever wrote there again themselves needs no notice. */
  soon(ms = 300): void {
    if (!this.list.size) return
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.draw(), ms)
  }
  /** What a value says, as somebody reads it. */
  private says(l: LostWords, v: string | null): string {
    if (!v) return ''
    const json = ['comments', 'templates', 'footnotes'].includes(l.k) ? v : v.startsWith('\0') ? v.slice(1) : ''
    let x: unknown = v
    if (json) try { x = JSON.parse(json) } catch { return '' }
    if (l.k === 'value') {
      const [page, block] = l.node.split(SEP), doc = this.h.doc(), b = doc.pages.find((p) => p.id === page)?.blocks.find((y) => y.id === block)
      return valueText(relCtx(doc), fieldByKey(doc, String(b?.key ?? '')), x)
    }
    const o = x as { text?: unknown; name?: unknown }
    return plain(typeof x === 'string' ? x : x && typeof x === 'object' ? String(o.text ?? o.name ?? '') : String(x))
  }

  private draw(): void {
    for (const [id, l] of this.list) {
      const now = this.h.place(l)
      if (now?.own || (now && now.says === l.mine)) this.list.delete(id)
    }
    const l = [...this.list.values()]
    if (!l.length) { this.bar?.remove(); this.bar = null; return }
    const short = (x: string): string => (x.length > 80 ? `${x.slice(0, 80)}…` : x), one = (x: string): string => (x ? `“${short(x)}”` : t('(empty)'))
    const yours = (x: LostWords): string => one(this.says(x, x.mine))
    const theirs = (x: LostWords): string => { const now = this.h.place(x); return !now || now.says === undefined ? t('(deleted)') : one(this.says(x, now.says)) }
    const all = (say: (x: LostWords) => string): string => l.slice(0, 3).map(say).join(', ') + (l.length > 3 ? ' …' : '')
    // written in another browser: whoever reads this may have the file from the one who did
    const text = l.some((x) => x.other)
      ? l.length === 1 ? t('This copy had: {yours}; now it says: {theirs}.', { yours: yours(l[0]), theirs: theirs(l[0]) }) : t('In {n} places this copy had: {yours}; now it says: {theirs}.', { n: l.length, yours: all(yours), theirs: all(theirs) })
      : l.length === 1
      ? t('Somebody else wrote in the same place at the same time, and theirs stands: {theirs}. You had written: {yours}.', { theirs: theirs(l[0]), yours: yours(l[0]) })
      : t('Somebody else wrote in the same places at the same time, and theirs stands. Places: {n}. You had written: {yours}.', { n: l.length, yours: all(yours) })
    if (this.bar?.isConnected && this.bar.firstElementChild?.textContent === text) return
    const bar = document.createElement('div')
    bar.className = 'sp-banner sp-clash'
    bar.setAttribute('role', 'status')
    const say = document.createElement('span')
    say.textContent = text
    bar.append(say)
    const button = (label: string, cls: string, run: () => void): void => {
      const b = document.createElement('button')
      b.type = 'button'; b.className = cls; b.textContent = label
      b.addEventListener('click', run)
      bar.append(b)
    }
    const at = l.map((x) => x.node.split(SEP)).find(([p]) => this.h.doc().pages.some((q) => q.id === p))
    if (at) button(t('Show'), 'sp-btn', () => this.h.show(at[0], at[1]))
    button(t('Put mine back'), 'sp-btn', () => this.putBack())
    button(t('OK'), 'sp-btn sp-primary', () => { this.list.clear(); this.draw() })
    if (this.bar?.isConnected) this.bar.replaceWith(bar); else document.body.prepend(bar)
    this.bar = bar
  }

  /** (an edit like any other, which has seen theirs. What found no place stays in the notice) */
  private putBack(): void {
    for (const l of this.h.mend([...this.list.values()])) this.list.delete(idOf(l))
    if (this.list.size) this.h.notice(t('Not put back: {n}. The place is gone. What you had written stays in the notice.', { n: this.list.size }))
    this.draw()
  }
}
