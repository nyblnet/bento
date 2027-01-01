// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// People in one deck (people.ts, with slides' own Store and SyncSession).
import { seen, use, type Person } from './people.ts'
export * from './people.ts'
const { Store } = await import('../../slides/src/store.ts') as any
const { SyncSession } = await import('../../slides/src/sync/session.ts') as any

/** Where a deck holds words. Everything else in it is numbers, colours, names of fonts. */
const TYPED = new Set(['html', 'notes', 'title', 'text', 'content', 'alt', 'name'])
/** each once in a life, and in no text of the deck before */
export const SIGNS = [...'?!;:%+=/@#~§¶†•…–€°±×']
const words = (v: unknown, k = ''): string => (typeof v === 'string' ? (TYPED.has(k) ? v : '') : v && typeof v === 'object' ? Object.entries(v).map(([i, x]) => words(x, Array.isArray(v) ? k : i)).filter(Boolean).join(' · ') : '')
/** a tag is no word, and neither is an entity's name */
const plain = (html: string): string => html.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&[a-z]+;/g, '&')

/** another tree's slides, for one of the people: OLD_SLIDES=<root of a checkout of an earlier release> */
const from = process.env.OLD_SLIDES, old = from ? { Store: (await import(`${from}/slides/src/store.ts`) as any).Store, Session: (await import(`${from}/slides/src/sync/session.ts`) as any).SyncSession } : undefined

use({
  Store, Session: SyncSession, old,
  wordsOf: (l) => { const out: string[] = []; let now = ''; for (const k of l) { if (k.mine) now += k.t; else if (now) { out.push(now); now = '' } } if (now) out.push(now); return out },
  nodes: (doc) => new Map([...doc.slides.flatMap((s: any) => [...s.elements.map((e: any) => [e.id, plain(words(e))]), [s.id, words({ ...s, elements: 0 })]]), ['deck', String(doc.title ?? '')]] as Array<[string, string]>),
  says: (doc) => [{ title: doc.title }, ...doc.slides.flatMap(({ elements, ...head }: any) => [head, ...elements])],
  typed: (k) => TYPED.has(k),
  lines: (doc) => doc.slides.flatMap((s: any) => s.elements.filter((e: any) => e.type === 'text').map((e: any) => [e.id, String(e.html)])),
  endRun: () => {},
  pageTells: false,
  beats: true,
  signs: SIGNS,
  told: (l) => { const m = String(l.mine); try { const x = JSON.parse(m.replace(/^\0/, '')) as unknown; return x && typeof x === 'object' ? words(x) : m } catch { return m } },
  // a text box or a slide that went: the page says so while it is gone (slides/src/editor/wordsbar.ts)
  hook(p: Person) { p.session.onGone = (l: any[]) => { p.told.push(...l.map((x) => ({ ...x, gone: true, mine: seen(x.words.join(' ')).join(' ') }))) } },
})
