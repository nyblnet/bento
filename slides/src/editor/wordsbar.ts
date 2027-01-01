// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// WHAT SOMEBODY WROTE DOES NOT STAND ANY MORE, AND NOBODY MEANT IT TO GO: they are told, with their words, and can put them back.
//
// Two notices, each for all there is of its kind, and each stays until it is answered or there is nothing to say any more:
//   two people wrote in one place without having seen each other (kernel/src/ownwords.ts): one version stands for everybody;
//   somebody deleted a slide or something on it, perhaps without having seen what was written there (kernel/src/gonewords.ts).
// The sentences are bento/spaces' (spaces/src/clashui.ts), so that the apps say one thing in one way.
import { t } from '../i18n'
import type { BentoDoc } from '../model'
import { asText, bringBack, deckTexts, isGone, missing, textsOf } from '../ownplaces'
import { heldNow, isHeld } from '../openplaces'
import type { LostWords, PlaceNow } from '../../../kernel/src/ownwords.ts'
import type { GonePlace } from '../../../kernel/src/gonewords.ts'

export interface WordsHost {
  doc(): BentoDoc
  /** nothing can be written here (any more) */
  readOnly(): boolean
  /** what stands there now */
  place(l: LostWords): PlaceNow | undefined
  /** what was written goes in again; those that found their place */
  mend(l: readonly LostWords[]): LostWords[]
  commit(f: () => void): void
  /** the slide on the screen */
  here(): string
  show(slide: string, element?: string): void
  toast(text: string): void
  /** an audience is looking: later */
  busy(): boolean
}
const SEP = '\u001f', WAIT_MS = 700
const idOf = (l: LostWords): string => `${l.node} ${l.k} ${l.part}`
const quoted = (x: string): string => (x ? `“${x.length > 80 ? `${x.slice(0, 80)}…` : x}”` : t('(empty)'))
const some = (l: readonly string[]): string => l.slice(0, 3).join(', ') + (l.length > 3 ? ' …' : '')

export class WordsBar {
  private lost = new Map<string, LostWords>()
  private gone: GonePlace[] = []
  private bars: { [kind: string]: HTMLElement | undefined } = {}
  private timer = 0
  private readonly h: WordsHost
  constructor(h: WordsHost) { this.h = h }
  /** Closing the window now would take them away unread. */
  get waiting(): boolean { return this.lost.size > 0 || this.gone.length > 0 }

  /** (Shown a moment later: what somebody takes back at once is right again by itself.) */
  /** Where only the look of a chart differs there is nothing to say, as with a table; nor where two ticked one remark. */
  clashed(l: readonly LostWords[]): void { for (const x of l) if (x.mine && asText(x.k, x.mine).length && (x.k !== 'option' || asText(x.k, x.mine).join() !== asText(x.k, this.place(x)?.says ?? '').join())) { this.lost.delete(idOf(x)); this.lost.set(idOf(x), x) } this.soon(WAIT_MS) }
  went(l: readonly GonePlace[]): void {
    for (const g of l as ReadonlyArray<GonePlace & { typed?: true }>) { // (told of once more: as it was last, and with what was still being typed in it)
      const i = this.gone.findIndex((x) => x.node === g.node), had = this.gone[i] as typeof g | undefined, last = had?.typed && !g.typed ? had : g
      if (had) this.gone[i] = { ...had, ...last, words: [...new Set([...had.words, ...g.words])], parts: [...had.parts, ...g.parts] }; else this.gone.push(g)
    }
    this.soon(WAIT_MS)
  }
  /** The deck changed: theirs may be another by now, and what is there again needs no notice. */
  soon(ms = 300): void {
    if (!this.waiting) return
    clearTimeout(this.timer)
    this.timer = window.setTimeout(() => this.draw(), ms)
  }

  /** Another deck is in this window: these belong to the one before. */
  clear(): void { this.lost.clear(); this.gone = []; this.draw() }

  private place(l: LostWords): PlaceNow | undefined { return isHeld(l) ? heldNow(l) : this.h.place(l) }

  private draw(): void {
    if (this.waiting && this.h.busy()) { for (const b of Object.values(this.bars)) b?.remove(); this.bars = {}; this.soon(1000); return }
    for (const [id, l] of this.lost) { const now = this.place(l); if (now?.own || (now && now.says === l.mine)) this.lost.delete(id) }
    this.gone = this.gone.filter((g) => isGone(this.h.doc(), g))
    this.drawLost([...this.lost.values()])
    this.drawGone(this.gone)
  }
  private drawLost(l: readonly LostWords[]): void {
    const says = (k: string, v: string | null | undefined): string => (v ? asText(k, v).join(' · ') : '')
    const yours = l.map((x) => quoted(says(x.k, x.mine))), theirs = l.map((x) => {
      const now = this.place(x), [s, e] = x.node.split(SEP), slide = this.h.doc().slides.find((y) => y.id === s), node = e ? slide?.elements.find((y) => y.id === e) : slide
      // (a chart that a table feeds now is not looked after: what it says)
      return now?.says !== undefined ? quoted(says(x.k, now.says)) : !now && node ? quoted(textsOf(node).join(' · ')) : t('(deleted)')
    })
    // written in another browser: whoever reads this may have the file from the one who did
    const text = l.some((x) => x.other)
      ? l.length === 1 ? t('This copy had: {yours}; now it says: {theirs}.', { yours: yours[0], theirs: theirs[0] }) : t('In {n} places this copy had: {yours}; now it says: {theirs}.', { n: l.length, yours: some(yours), theirs: some(theirs) })
      : l.length === 1 ? t('Somebody else wrote in the same place at the same time, and theirs stands: {theirs}. You had written: {yours}.', { theirs: theirs[0], yours: yours[0] })
      : t('Somebody else wrote in the same places at the same time, and theirs stands. Places: {n}. You had written: {yours}.', { n: l.length, yours: some(yours) })
    const at = l.map((x) => x.node.split(SEP)).find(([s]) => this.h.doc().slides.some((x) => x.id === s))
    this.bar('lost', l.length ? text : '', [
      ...(at ? [[t('Go there'), () => this.h.show(at[0], at[1])] as const] : []),
      ...(l.some((x) => x.line || this.place(x)?.says !== undefined) ? [[t('Put mine back'), () => {
        if (this.h.readOnly()) { this.h.toast(t('This is a view-only copy — it follows the live session but can’t change the deck.')); return }
        const all = [...this.lost.values()], held = all.filter(isHeld).filter((x) => x.now() !== undefined)
        let done: LostWords[] = []
        this.h.commit(() => { for (const x of held) x.back(); done = [...held, ...this.h.mend(all.filter((x) => !isHeld(x)))] })
        for (const x of done) this.lost.delete(idOf(x))
        if (this.lost.size) this.h.toast(t('Not put back: {n}. The place is gone. The words stay in the notice.', { n: this.lost.size }))
        this.draw()
      }] as const] : []),
      [t('Got it'), () => { this.lost.clear(); this.draw() }],
    ])
  }
  private drawGone(l: readonly GonePlace[]): void {
    const all = l.length ? deckTexts(this.h.doc()) : []
    const words = some([...new Set(l.flatMap((g) => missing(this.h.doc(), g, all).flatMap((p) => p.words)))].map(quoted))
    this.bar('gone', !l.length ? '' : l.some((g) => g.other)
      ? t('Somebody deleted something that had been added or written in here, perhaps without having seen it: {words}', { words })
      : t('Somebody deleted something you had added or written in, perhaps without having seen it: {words}', { words }), [
      [t('Put my words back'), () => {
        if (this.h.readOnly()) { this.h.toast(t('This is a view-only copy — it follows the live session but can’t change the deck.')); return }
        let slide: string | undefined
        const back = this.gone
        this.h.commit(() => { slide = bringBack(this.h.doc(), back, this.h.here()) })
        this.gone = back.filter((g) => isGone(this.h.doc(), g))
        if (this.gone.length) this.h.toast(t('Not put back: {n}. The place is gone. The words stay in the notice.', { n: this.gone.length }))
        this.draw()
        if (slide) this.h.show(slide)
      }],
      [t('Let them go'), () => { this.gone = []; this.draw() }],
    ])
  }
  /** The last button is the one that only closes it. */
  private bar(kind: string, text: string, buttons: ReadonlyArray<readonly [label: string, run: () => void]>): void {
    const was = this.bars[kind]
    if (was?.isConnected && was.firstElementChild?.textContent === text) return
    was?.remove()
    this.bars[kind] = undefined
    if (!text) return
    const bar = this.bars[kind] = document.createElement('div'), say = document.createElement('span'), all = document.createElement('div')
    bar.className = 'ed-recover ed-words'
    bar.setAttribute('role', 'status')
    say.textContent = text
    all.append(...buttons.map(([label, run], i) => {
      const b = document.createElement('button')
      b.type = 'button'; b.className = i === buttons.length - 1 ? 'ed-btn' : 'ed-btn ed-btn-primary'; b.textContent = label
      b.addEventListener('click', run)
      return b
    }))
    bar.append(say, all)
    document.body.append(bar)
  }
}
