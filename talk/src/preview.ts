// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The still a file manager shows for a saved talk.
//
// WHAT THIS IS FOR. Thumbnailers (macOS QuickLook/Finder, iOS Files, bento/home,
// a preview pane) render a .bento.html with scripting off. The talk's runtime
// ships deflated and never boots there, so every talk thumbnailed as the same
// boot splash. The kernel (kernel/src/save.ts registerPreview) writes whatever
// element we hand it into each saved file, followed IMMEDIATELY by a
// parser-blocking remover, so the thumbnailer keeps it and a reader never sees
// it. The kernel owns the placement, REPLACE-NEVER-APPEND (a stale preview is
// removed on every save, before anything else is decided), the ENCRYPTION VETO
// (a sealed talk gets none, also when the password was set after a preview was
// written), and the output-safety refusal. This file only draws.
//
// WHAT IS DRAWN. The talk's title and its channel names, in the suite's light
// palette. The last few messages of the most recently active channel are drawn
// ONLY when the talk says so (`previewText: true`, a file-level choice anyone
// who can write may change). A thumbnail shows message text to anyone who can
// browse the folder, without opening the file, so messages are opt-in: an
// absent field means title and channels only.
//
// EVERY STRING HERE IS SOMEBODY ELSE'S. Titles, channel names, author names and
// message text arrive from peers. They are put in the tree with `textContent`
// only, and never in an attribute or a style: the element is serialized by the
// kernel (outerHTML), which escapes `&`, `<` and `>` in text, and a quote in a
// text node is inert. A message is reduced to plain text by md.ts `plain()` (its
// marks dropped), never with an image, a link or a file's bytes; a file is
// counted, not named.
//
// LIGHT ONLY, and no words of the interface: there is no reader to ask for a
// theme or a language. The glyphs (#, +N, the paperclip) need no translation.
//
// The DOM-free half (previewModel, setPreviewText) is driven directly by
// scripts/test-talk-preview.ts; the drawing by scripts/test-talk-browser.mjs
// section 18 against the built file.

import { registerPreview, isBodySealed } from '../../kernel/src/save.ts'
import { plain } from './md.ts'
import { t } from './i18n.ts'
import type { TalkDoc, Channel } from './model.ts'

/** A preview is a courtesy; it must never be why a file is large. */
export const PREVIEW_BUDGET = 16 * 1024

/** How much of the talk a thumbnail can usefully show. */
export const PREVIEW_CHANNELS = 12
export const PREVIEW_MESSAGES = 4
const TITLE_MAX = 120
const NAME_MAX = 40
const CHANNEL_MAX = 40
const GIST_MAX = 140

export interface PreviewMessage {
  name: string
  /** the first letter of the name, for the avatar */
  initial: string
  /** which of the fixed avatar colours (0..5); from the author id, never a colour a peer wrote */
  tone: number
  /** the text, marks dropped, one line */
  gist: string
  /** how many files it carries (their names and bytes are not drawn) */
  files: number
}

export interface PreviewModel {
  title: string
  /** the first PREVIEW_CHANNELS channel names, in the talk's order */
  channels: string[]
  /** how many channels are not listed */
  more: number
  /** the channel whose messages are drawn, as an index into `channels` (-1: none listed) */
  active: number
  /** its name, also when it is not in the listed ones */
  activeName: string
  /** empty unless the talk opted in */
  messages: PreviewMessage[]
}

/** Does this talk let its file preview show messages? Absent: no. */
export const previewShowsMessages = (doc: TalkDoc): boolean => doc.previewText === true

/** Set the file-level choice. Always a boolean in the file, so turning it off
 *  is a value that syncs and saves like any other, not an absent key. */
export function setPreviewText(doc: TalkDoc, on: boolean): boolean {
  if (previewShowsMessages(doc) === on && typeof doc.previewText === 'boolean') return false
  doc.previewText = on
  return true
}

/** One line, at most `max` characters (code points), control characters gone. */
function line(s: unknown, max: number): string {
  const flat = String(typeof s === 'string' ? s : '').replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const cps = [...flat]
  return cps.length > max ? cps.slice(0, max - 1).join('') + '…' : flat
}

/** The channel the talk last moved in: the latest message by the sender's
 *  clock, the first channel when nobody has written. */
function mostActive(doc: TalkDoc): Channel | undefined {
  let best: Channel | undefined
  let at = -Infinity
  for (const ch of doc.channels) {
    for (const m of ch.messages) {
      const t = typeof m.at === 'number' && Number.isFinite(m.at) ? m.at : 0
      if (t > at) { at = t; best = ch }
    }
  }
  return best ?? doc.channels[0]
}

const tone = (by: string): number => {
  let h = 0
  for (let i = 0; i < by.length; i++) h = (h * 31 + by.charCodeAt(i)) >>> 0
  return h % 6
}

/**
 * What the thumbnail shows, as data. `messages` caps how many are drawn (the
 * budget ladder lowers it); it is ignored, and none are drawn, unless the talk
 * opted in with `previewText: true`.
 */
export function previewModel(doc: TalkDoc, messages = PREVIEW_MESSAGES): PreviewModel {
  const chans = Array.isArray(doc.channels) ? doc.channels : []
  const listed = chans.slice(0, PREVIEW_CHANNELS)
  const show = previewShowsMessages(doc) && messages > 0
  const act = show ? mostActive(doc) : undefined
  const out: PreviewMessage[] = []
  if (act) {
    for (let i = act.messages.length - 1; i >= 0 && out.length < messages; i--) {
      const m = act.messages[i]
      const files = Array.isArray(m.files) ? m.files.length : 0
      // plain() cuts by UTF-16 unit and could split a surrogate pair (a lone
      // half is written as U+FFFD); it is asked not to cut, and line() cuts
      // by code point
      const gist = line(plain(typeof m.text === 'string' ? m.text : '', Infinity), GIST_MAX)
      if (!gist && !files) continue
      const name = line(m.name, NAME_MAX) || '?'
      out.unshift({ name, initial: [...name][0].toUpperCase(), tone: tone(String(m.by ?? '')), gist, files })
    }
  }
  return {
    title: line(doc.title, TITLE_MAX),
    channels: listed.map((c) => line(c.name, CHANNEL_MAX)),
    more: Math.max(0, chans.length - listed.length),
    active: act ? listed.indexOf(act) : -1,
    activeName: act ? line(act.name, CHANNEL_MAX) : '',
    messages: out,
  }
}

// ─────────────────────────────────────────────────────────────── drawing

const FONT = `-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif`
const TONES = ['#3f6fd1', '#1c7a45', '#c0392b', '#7a5200', '#6b4fbb', '#0f7c8c']

/**
 * The preview's one stylesheet: constants only, no `<` anywhere (the kernel
 * refuses a style element that has one), nothing a peer wrote. The suite's
 * light tokens (styles.css :root), flat, for a conservative renderer.
 */
const SHEET = [
  `.tkp{position:fixed;left:0;top:0;width:100%;height:100%;z-index:2147483000;overflow:hidden;`,
  `display:flex;flex-direction:column;background:#f5f7fa;color:#1e2a3a;font:14px/1.45 ${FONT};`,
  `-webkit-font-smoothing:antialiased}`,
  `.tkp-bar{display:flex;align-items:center;gap:12px;height:46px;padding:0 14px;flex:none;`,
  `border-bottom:1px solid #e3e8ef}`,
  `.tkp-word{font-weight:650;letter-spacing:-.01em;flex:none}`,
  `.tkp-word span{color:#f7a600;margin:0 1px}`,
  `.tkp-title{font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#31445c}`,
  `.tkp-body{flex:1;display:flex;min-height:0}`,
  `.tkp-side{width:30%;max-width:240px;min-width:130px;flex:none;padding:12px 8px;overflow:hidden;`,
  `border-inline-end:1px solid #e3e8ef}`,
  `.tkp-ch{padding:4px 10px;border-radius:7px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;color:#31445c}`,
  `.tkp-ch b{color:#5b6472;font-weight:400;margin-inline-end:4px}`,
  `.tkp-ch.on{background:#eceff4;color:#1e2a3a;font-weight:600}`,
  `.tkp-more{padding:4px 10px;color:#5b6472}`,
  `.tkp-main{flex:1;min-width:0;display:flex;flex-direction:column;background:#ffffff;overflow:hidden}`,
  `.tkp-head{padding:12px 18px;font-weight:650;border-bottom:1px solid #e3e8ef;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `.tkp-head b{color:#5b6472;font-weight:400;margin-inline-end:4px}`,
  `.tkp-list{flex:1;display:flex;flex-direction:column;justify-content:flex-end;padding:10px 18px 18px;overflow:hidden}`,
  `.tkp-msg{display:flex;gap:10px;padding:7px 0}`,
  `.tkp-av{width:32px;height:32px;border-radius:8px;flex:none;color:#ffffff;font-weight:650;`,
  `text-align:center;line-height:32px}`,
  ...TONES.map((c, i) => `.tkp-t${i}{background:${c}}`),
  `.tkp-who{min-width:0;flex:1}`,
  `.tkp-name{font-weight:650;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}`,
  `.tkp-text{color:#1e2a3a;overflow:hidden;overflow-wrap:break-word;max-height:4.35em}`,
  `.tkp-file{color:#5b6472;margin-inline-start:6px;white-space:nowrap}`,
  `.tkp-card{flex:1;display:flex;flex-direction:column;justify-content:center;padding:0 9%}`,
  `.tkp-rule{width:56px;height:6px;border-radius:3px;background:#f7a600;margin-bottom:22px}`,
  `.tkp-big{font-size:34px;line-height:1.15;font-weight:800;letter-spacing:-.02em;overflow-wrap:break-word;`,
  `max-height:3.5em;overflow:hidden}`,
  `.tkp-sub{margin-top:14px;color:#5b6472;font-size:16px;overflow:hidden;max-height:3em}`,
].join('')

function el(tag: string, cls: string, text?: string): HTMLElement {
  const n = document.createElement(tag)
  if (cls) n.className = cls
  if (text !== undefined) n.textContent = text
  return n
}

/** `# name`, the `#` a constant of ours and the name a text node. */
function channelLabel(cls: string, name: string): HTMLElement {
  const n = el('div', cls)
  n.append(el('b', '', '#'))
  n.append(document.createTextNode(name))
  return n
}

function draw(model: PreviewModel): HTMLElement {
  const root = el('div', 'tkp')
  root.append(el('style', '', SHEET))

  const bar = el('div', 'tkp-bar')
  const word = el('div', 'tkp-word')
  word.append(document.createTextNode('bento'), el('span', '', '/'), document.createTextNode('talk'))
  bar.append(word, el('div', 'tkp-title', model.title))
  root.append(bar)

  const body = el('div', 'tkp-body')
  const side = el('div', 'tkp-side')
  model.channels.forEach((name, i) => side.append(channelLabel(i === model.active ? 'tkp-ch on' : 'tkp-ch', name)))
  if (model.more) side.append(el('div', 'tkp-more', `+${model.more}`))
  body.append(side)

  const main = el('div', 'tkp-main')
  if (model.messages.length) {
    main.append(channelLabel('tkp-head', model.activeName))
    const list = el('div', 'tkp-list')
    for (const m of model.messages) {
      const row = el('div', 'tkp-msg')
      row.append(el('div', `tkp-av tkp-t${m.tone}`, m.initial))
      const who = el('div', 'tkp-who')
      who.append(el('div', 'tkp-name', m.name))
      const text = el('div', 'tkp-text', m.gist)
      text.setAttribute('dir', 'auto')
      if (m.files) text.append(el('span', 'tkp-file', `📎 ${m.files}`))
      who.append(text)
      row.append(who)
      list.append(row)
    }
    main.append(list)
  } else {
    const card = el('div', 'tkp-card')
    card.append(el('div', 'tkp-rule'))
    const big = el('div', 'tkp-big', model.title)
    big.setAttribute('dir', 'auto')
    card.append(big)
    const sub = el('div', 'tkp-sub')
    sub.textContent = model.channels.map((c) => `#${c}`).join('  ·  ') + (model.more ? `  ·  +${model.more}` : '')
    card.append(sub)
    main.append(card)
  }
  body.append(main)
  root.append(body)
  return root
}

const bytes = (n: HTMLElement): number => new TextEncoder().encode(n.outerHTML).length

/**
 * The still for this talk, within PREVIEW_BUDGET: fewer messages, then none,
 * until it fits. Null for a sealed talk (the kernel vetoes it as well; this is
 * the second lock) and for a document with no channel list.
 */
export function buildTalkPreview(doc: TalkDoc): HTMLElement | null {
  if (isBodySealed() || !doc || !Array.isArray(doc.channels)) return null
  for (let n = PREVIEW_MESSAGES; n >= 0; n--) {
    const built = draw(previewModel(doc, n))
    if (bytes(built) <= PREVIEW_BUDGET) return built
    if (!previewShowsMessages(doc)) break
  }
  return null
}

/** Hand the drawing to the kernel. Once, at boot. */
export function installPreview(): void {
  registerPreview((d) => buildTalkPreview(d as unknown as TalkDoc))
}

// ─────────────────────────────────────────────────────────────── the setting

export interface PreviewSettingHost {
  doc(): TalkDoc
  readOnly(): boolean
  /** Is the file written encrypted? Then there is no preview at all. */
  sealed(): boolean
  /** change the talk as this person (Store.commit) */
  commit(fn: () => void): void
}

/**
 * The file-level choice, as a row for About: a checkbox and what it means.
 * Shown to every reader (a reading or view-only copy sees it, disabled), so
 * anyone holding the file can tell what its thumbnail shows.
 */
export function previewSetting(host: PreviewSettingHost): HTMLElement {
  const wrap = el('div', 'tk-preview-pref')
  const label = document.createElement('label')
  label.className = 'tk-check'
  const box = document.createElement('input')
  box.type = 'checkbox'
  box.id = 'tkPreviewText'
  box.checked = previewShowsMessages(host.doc())
  box.disabled = host.readOnly() || host.sealed()
  box.onchange = () => host.commit(() => { setPreviewText(host.doc(), box.checked) })
  label.append(box, document.createTextNode(' ' + t('Show messages in the file preview')))
  const note = el('p', 'tk-dim', host.sealed()
    ? t('A password-protected talk has no file preview.')
    : t('File managers show this talk’s name and channels as the file’s thumbnail. With this on, they show its latest messages too, to anyone who can see the file.'))
  wrap.append(label, note)
  return wrap
}
