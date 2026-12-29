// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The part of test-format-orders-browser.mjs that runs in the page: two copies of one line on
// the real sync engine, and the browser's own editing and reading of html.
import { SyncState } from '../../slides/src/sync/crdt.ts'
import { applyMark, canonicalMarks, linkAttrs } from '../../spaces/src/marks.ts'

type App = 'slides' | 'spaces'
type Op = { op: string }
interface Edit { do: string; from: string; to?: string; put?: string; and?: string }
const LETTERS = 'abcd'
const LINK = { x: 'https://x.example/', y: 'https://y.example/', o: 'https://o.example/' }
/** The line both start from. */
const START: Record<string, string> = { plain: 'abcd', bold: 'a<b>bc</b>d', link: `a<a href="${LINK.o}">bc</a>d` }

const host = document.createElement('div')
host.contentEditable = 'true'
document.body.append(host)
host.focus()
document.execCommand('styleWithCSS', false, 'false')

const texts = (root: Node): Text[] => { const out: Text[] = [], w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT); while (w.nextNode()) out.push(w.currentNode as Text); return out }
/** Place `at` letters into the line; `after` a letter rather than before the next one. */
function point(at: number, after: boolean): [Node, number] {
  let rest = at
  const all = texts(host)
  for (const n of all) { if (after ? rest <= n.length : rest < n.length) return [n, rest]; rest -= n.length }
  const last = all.at(-1)
  return last ? [last, last.length] : [host, 0]
}

/** What one person can do. The second's letters and link are others than the first's. */
function editsOf(second: boolean, few: boolean): Edit[] {
  const [own, more] = second ? ['Y', 'Q'] : ['X', 'P'], out: Edit[] = []
  for (let i = 0; i < 4; i++) for (let j = i; j < 4; j++) {
    if (few && (i + j) % 2) continue
    for (const k of ['bold', 'italic']) out.push({ do: k, from: LETTERS[i], to: LETTERS[j] })
    if (j - i < 3) out.push({ do: 'createLink', from: LETTERS[i], to: LETTERS[j], put: second ? LINK.y : LINK.x })
  }
  for (const from of few ? 'b' : LETTERS) out.push(
    { do: 'insertText', from, put: own }, { do: 'delete', from, to: from }, { do: 'insertHTML', from, put: `<i>${own}${more}</i>` })
  out.push({ do: 'two places', from: 'a', put: own, to: 'd', and: more })
  return out
}

const edited = new Map<string, string | null>()
/** The html after an edit, or null where it cannot be made. */
function edit(app: App, html: string, e: Edit): string | null {
  const key = JSON.stringify([app, html, e]), known = edited.get(key)
  if (known !== undefined) return known
  let out: string | null = null
  host.innerHTML = html
  const text = host.textContent!, i = text.indexOf(e.from), j = e.to === undefined ? i + 1 : text.indexOf(e.to) + 1
  if (i >= 0 && j > i) {
    const tag = ({ bold: 'strong', italic: 'em', createLink: 'a' } as const)[e.do]
    if (app === 'spaces' && tag) out = applyMark(html, i, j, tag, tag === 'a' ? { op: 'on', attrs: linkAttrs(e.put!) } : {})
    else {
      if (e.do === 'two places') for (const n of texts(host)) n.data = n.data.replace(e.from, e.put!).replace(e.to!, e.and!)
      else {
        const r = document.createRange(), typing = e.to === undefined
        const a = point(typing ? j : i, typing), b = typing ? a : point(j, true)
        r.setStart(...a); r.setEnd(...b)
        const s = getSelection()!
        s.removeAllRanges(); s.addRange(r)
        document.execCommand(e.do, false, e.put)
      }
      out = app === 'spaces' ? canonicalMarks(host.innerHTML) : host.innerHTML
    }
  }
  edited.set(key, out)
  return out
}

type Marks = Map<string, Set<string>[]>
const read = new Map<string, Marks>()
/** Per letter, each time it stands there: what the browser shows it as. */
function marks(html: string): Marks {
  let out = read.get(html)
  if (out) return out
  out = new Map()
  const box = document.createElement('div')
  box.innerHTML = html
  for (const n of texts(box)) {
    const has = new Set<string>()
    for (let p = n.parentElement; p && p !== box; p = p.parentElement) has.add(({ B: 'bold', STRONG: 'bold', I: 'italic', EM: 'italic' } as Record<string, string>)[p.tagName] ?? p.getAttribute('href') ?? '')
    for (const ch of n.data) out.set(ch, [...(out.get(ch) ?? []), has])
  }
  read.set(html, out)
  return out
}
const any = (m: Marks, ch: string, k: string): boolean => !!m.get(ch)?.some((x) => x.has(k))
const all = (m: Marks, ch: string, k: string): boolean => !!m.get(ch)?.length && m.get(ch)!.every((x) => x.has(k))

class Copy {
  doc: any
  st: any
  constructor(actor: string, html: string) {
    this.doc = { format: 'bento/slides', version: 1, title: 't', docId: 'd', slides: [{ id: 's', notes: '', elements: [{ id: 'e', type: 'text', html }] }] }
    this.st = new SyncState(actor)
    this.st.adopt(this.doc)
  }
  get html(): string { return this.doc.slides[0].elements[0].html }
  set(html: string): Op[] {
    const was = structuredClone(this.doc)
    this.doc.slides[0].elements[0].html = html
    return structuredClone(this.st.diff(was, this.doc, { text: true, places: true }))
  }
  hear(ops: Op[]): void { if (ops.length) this.st.apply(this.doc, structuredClone(ops)) }
}

/**
 * Every pair of edits, in every order of arrival. `parts`: also where only some ops of a change
 * have arrived when the other one writes. Counted are the runs in which, at the end,
 *   apart    the copies differ
 *   whole    a line went as one value: the later one would win
 *   missing  a letter is gone, of the line or typed, that nobody deleted
 *   returned a letter that was deleted is there
 *   twice    a letter is there more than once
 *   lost     a letter lacks a mark it had or was given, and that nobody took away (of two links given: both)
 *   spread   a letter has a mark that nobody gave it
 *   back     a letter has a mark that was taken away
 * `idle` are the edits that changed nothing: if the browser's editing does not work, nothing is tested.
 */
export function count(app: App, line: string, parts: boolean, few: boolean): { runs: number; idle: number; faults: Record<string, number>; first: Record<string, string> } {
  const start = app === 'spaces' ? canonicalMarks(START[line]) : START[line]
  const faults: Record<string, number> = { apart: 0, whole: 0, missing: 0, returned: 0, twice: 0, lost: 0, spread: 0, back: 0 }, first: Record<string, string> = {}
  let runs = 0
  const idle = [...editsOf(false, few), ...editsOf(true, few)].filter((e) => edit(app, start, e) === start).length
  for (const ea of editsOf(false, few)) for (const eb of editsOf(true, few)) {
    const a1 = edit(app, start, ea)
    if (a1 === null) continue
    const n = new Copy('aa', start).set(a1).length
    for (let k = 0; k <= n; k++) {                             // so many ops of A's has B when writing
      if (!parts && k && k < n) continue
      const seen = (() => { const b = new Copy('bb', start); b.hear(new Copy('aa', start).set(a1).slice(0, k)); return b.html })()
      const b1 = edit(app, seen, eb)
      if (b1 === null) continue
      for (let j = 0, m = 0; j <= m; j++) for (const more of [false, true]) {   // and so many of B's has A, who may type once more
        const A = new Copy('aa', start), B = new Copy('bb', start), x = A.set(a1)
        B.hear(x.slice(0, k))
        const y = B.set(b1)
        m = y.length
        if (!parts && j && j < m) continue
        A.hear(y.slice(0, j))
        const before = A.html, after = more ? edit(app, before, { do: 'insertText', from: 'c', put: 'Z' }) : before
        if (after === null) continue
        const z = more ? A.set(after) : []
        B.hear(x.slice(k)); B.hear(z); A.hear(y.slice(j))
        runs++
        const bad = new Set<string>(), end = marks(A.html)
        if (A.html !== B.html) bad.add('apart')
        if ([...x, ...y, ...z].some((o) => o.op !== 'txt')) bad.add('whole')
        const changes = [[start, a1], [seen, b1], [before, after]].map(([p, q]) => [marks(p), marks(q)] as const)
        for (const ch of LETTERS) {
          const there = end.get(ch)?.length ?? 0, gone = changes.some(([p, q]) => p.has(ch) && !q.has(ch))
          if (!gone && !there) bad.add('missing')
          if (gone && there) bad.add('returned')
          if (there > 1) bad.add('twice')
          if (!there) continue
          const gave = (k: string): boolean => changes.some(([p, q]) => p.has(ch) && !any(p, ch, k) && any(q, ch, k))
          const took = (k: string): boolean => changes.some(([p, q]) => q.has(ch) && any(p, ch, k) && !any(q, ch, k))
          for (const k of ['bold', 'italic', ...Object.values(LINK)]) {
            const had = any(marks(start), ch, k)
            if (k.startsWith('http') && gave(LINK.x) && gave(LINK.y)) {          // one link only: either will do
              if (!any(end, ch, LINK.x) && !any(end, ch, LINK.y)) bad.add('lost')
              continue
            }
            if ((had || gave(k)) && !took(k) && !all(end, ch, k)) bad.add('lost')
            if (!had && !gave(k) && any(end, ch, k)) bad.add('spread')
            if (took(k) && !gave(k) && any(end, ch, k)) bad.add('back')
          }
        }
        // what they typed and pasted, once each (nothing here deletes that)
        for (const [, q] of changes) for (const ch of 'XPYQZ') if (q.has(ch)) {
          const there = end.get(ch)?.length ?? 0
          if (!there) bad.add('missing')
          if (there > 1) bad.add('twice')
        }
        for (const f of bad) { faults[f]++; first[f] ??= `${JSON.stringify(ea)} / ${JSON.stringify(eb)}, ${k} of ${n} and ${j} of ${m} heard: ${a1} / ${b1} → ${A.html}` }
      }
    }
  }
  return { runs, idle, faults, first }
}
