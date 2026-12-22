// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// A talk as a Markdown document. Pure, DOM-free, and driven directly by
// scripts/test-talk-export.ts.
//
// AN EXPORT IS A DOCUMENT, NOT A VIEW. Whoever exports a talk gets the same
// bytes, so nothing of the reader is in it:
//
//   · dates and times are UTC, and dates are ISO (`2026-11-30`). A file whose
//     clock times depended on who clicked would disagree with its own copies;
//   · the words the export adds — the weekday, "(edited)", "(pinned)", "(a deleted
//     message)", "Someone", a poll's "Poll:", "votes", "voted", "Forwarded from" — are ENGLISH whatever language the interface is
//     in, and deliberately do not go through t(). They are structure, like
//     the `#` of a heading: a talk exported by two of its members must not be
//     two different files.
//
// AND EVERYTHING IN IT WAS TYPED BY SOMEBODY ELSE. The export has a structure
// of its own: a heading for the title, each channel, each day and EACH MESSAGE'S
// AUTHOR. None of it may be forged by what a peer wrote.
//
// The author line is a heading (`#### Ana · 23:58`) because of that. As bold
// text it could be forged: a message may hold bold text, so one saying
// `**Ben** · 09:30` and a paragraph would read as Ben's. No message can make a
// heading. (A NAME is still whatever its copy claimed, as everywhere in talk.)
// The small lines under an author (a reply's quote, files, reactions, a
// poll's results) are plain text: they are under the right author, and a
// message can imitate them. A poll's question and options are one-liners.
//
//   · ONE-LINERS — the title, channel names, topics, display names and the
//     quoted excerpt of a parent — are plain text: newlines are collapsed and
//     every markdown control character is escaped (line()). A display name
//     cannot become a link, an image or a heading.
//   · A MESSAGE'S TEXT is the author's own markdown-ish text and is written
//     through as they typed it, with one rule: WHAT IS LITERAL IN TALK STAYS
//     LITERAL IN THE EXPORT. Talk's own subset (md.ts: bold, italic, strike,
//     `code`, fenced code, "> " quotes, "- " lists, bare links) passes
//     untouched. What talk shows as plain characters but a Markdown reader
//     would act on is escaped (body()): a line that starts with `#` or is a
//     `===`/`---` underline (a forged heading), `<` (an HTML block or comment
//     that would swallow the rest of the file), `[` (a link, an image, and a
//     reference definition that would turn OTHER people's text into links),
//     `|` (a table, whose cells split code spans open), and a backtick with
//     no partner on its line (it would pair with one further down).
//   · A FENCED CODE BLOCK is re-emitted with a fence longer than any run of
//     backticks inside it, and is always closed — also when its author left
//     it open — so one message cannot swallow the next.
//
// Every block the export writes starts at column 0 after a blank line, which
// is what ends a list or a quote a message left open.
//
// The target is CommonMark with the GitHub extensions (tables, strikethrough,
// autolinks). Not covered: syntax only some readers add, such as `$$` maths.

import { plain } from './md.ts'
import { channelOf, filesOf, humanBytes, isPinned, messageIndex, pollOf, reactionIndex, reactionsIn, shownFileName, tally, timeOf, type Message, type TalkDoc } from './model.ts'
import { commentOf, fwdOf } from './forward.ts'

export interface ExportOpts {
  /** Only this channel. An id no channel has exports the title alone. */
  channelId?: string
  /** Only messages written at or after this moment (ms since the epoch, the
   *  sender's clock). A message with no usable time is left out. */
  since?: number
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday']

/** How much of a parent a reply quotes. */
export const QUOTE_CHARS = 80

const two = (n: number): string => String(n).padStart(2, '0')

/** A usable `at`: a real moment a Date can hold, the same test the view
 *  makes (model.ts timeOf), so the two agree on which times are known.
 *  0 is parseDoc's "unknown". */
const dated = (at: unknown): at is number => timeOf(at) !== 0

/** `2026-11-30`, in UTC. A year outside 0–9999 keeps its sign and six
 *  digits (`+275760-09-13`, `-000001-02-10`), as toISOString writes it, and
 *  still ends at the day: a fixed slice would cut such a key to the month. */
const dayKey = (at: number): string => { const iso = new Date(at).toISOString(); return iso.slice(0, iso.indexOf('T')) }

function dayHeading(at: number): string {
  const d = new Date(at)
  return `${DAYS[d.getUTCDay()]}, ${dayKey(at)}`
}

const clock = (at: number): string => {
  const d = new Date(at)
  return `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
}

/**
 * Peer-supplied text as ONE LINE of plain text: a title, a name, a topic.
 * Whitespace and control characters collapse to single spaces, and every
 * character Markdown could act on is escaped — including what would let a
 * reader that links bare addresses make a link of a name (`://`, `www.`, `@`).
 */
export function line(text: unknown): string {
  const one = String(text ?? '')
    .replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
  return one
    .replace(/[\\*_`[\]<>#|~&@]/g, '\\$&')
    .replace(/:(?=\/\/)/g, '\\:')
    .replace(/(www)\./gi, '$1\\.')
    // at the start of a line or a quote these would open a list
    .replace(/^[-+=]/, '\\$&')
    .replace(/^(\d+)([.)])/, '$1\\$2')
}

/** The longest run of backticks in `s`. */
function longestTicks(s: string): number {
  let best = 0
  for (const m of s.matchAll(/`+/g)) best = Math.max(best, m[0].length)
  return best
}

/** Container marks a heading could hide behind: `> # x` and `- # x` are
 *  headings too. */
const LEAD = /^((?:[ \t]*(?:>|[-+*]|\d{1,9}[.)]))*[ \t]*)#/
/** The same marks before a `~~~` fence, which talk does not have. */
const TILDE = /^((?:[ \t]*(?:>|[-+*]|\d{1,9}[.)]))*[ \t]*)~~~/
/** A setext underline (`===`, `---`) or a table's delimiter row (`:--`). */
const UNDERLINE = /^([ \t>]*)((?::?-+:?|=+)[ \t]*)$/
const ENTITY = /^&(?:#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});/

/** One line of a message, outside a fenced block. */
function bodyLine(src: string): string {
  let out = ''
  let i = 0
  while (i < src.length) {
    const c = src[i]
    if (c === '\\') {
      // talk's own escapes (md.ts) mean the same thing to Markdown; any other
      // backslash is a character, and is kept one
      const n = src[i + 1]
      if (n !== undefined && /[\\*_~`]/.test(n)) { out += c + n; i += 2 } else { out += '\\\\'; i++ }
      continue
    }
    if (c === '`') {
      // a code span is a run of backticks and the next run of the SAME length
      // on this line; nothing inside it is touched. A run with no partner is
      // escaped, or it would pair with a backtick on a later line and turn
      // what stands between them inside out.
      let n = 1
      while (src[i + n] === '`') n++
      let close = -1
      for (let j = i + n; j < src.length;) {
        if (src[j] !== '`') { j++; continue }
        let m = 1
        while (src[j + m] === '`') m++
        if (m === n) { close = j; break }
        j += m
      }
      if (close >= 0) { out += src.slice(i, close + n); i = close + n } else { out += '\\`'.repeat(n); i += n }
      continue
    }
    if (c === '<' || c === '[' || c === '|') { out += '\\' + c; i++; continue }
    if (c === '&' && ENTITY.test(src.slice(i, i + 40))) { out += '\\&'; i++; continue }
    out += c
    i++
  }
  return out
    .replace(LEAD, '$1\\#')
    .replace(UNDERLINE, '$1\\$2')
    // a `~~~` fence: talk has none, so it is three characters
    .replace(TILDE, '$1\\~~~')
}

/**
 * A message's text as the lines the export writes. Fenced blocks (talk's: a
 * line that starts with three or more backticks) keep their content byte for
 * byte inside a fence of our own; every other line goes through bodyLine().
 */
export function body(text: string): string[] {
  const lines = String(text ?? '').replace(/\u0000/g, '\uFFFD').replace(/\r\n?/g, '\n').split('\n')
  while (lines.length && !lines[0].trim()) lines.shift()
  while (lines.length && !lines[lines.length - 1].trim()) lines.pop()
  const out: string[] = []
  for (let i = 0; i < lines.length; i++) {
    const open = /^(`{3,})([^`]*)$/.exec(lines[i])
    if (!open) { out.push(bodyLine(lines[i])); continue }
    const n = open[1].length
    let end = i + 1
    while (end < lines.length && !new RegExp('^ {0,3}`{' + n + ',}[ \\t]*$').test(lines[end])) end++
    // `end === lines.length`: the author never closed it. It is closed here.
    const code = lines.slice(i + 1, end)
    const fence = '`'.repeat(Math.max(3, longestTicks(code.join('\n')) + 1))
    const info = open[2].trim()
    out.push(fence + (/^[\w+.#-]{1,32}$/.test(info) ? info : ''), ...code, fence)
    i = end
  }
  return out
}

const nameOf = (m: Message): string => line(m.name) || 'Someone'

/** The one-line quote a reply carries. */
function quoteOf(byId: Map<string, Message>, m: Message): string | null {
  if (typeof m.re !== 'string' || !m.re) return null
  const parent = byId.get(m.re)
  if (!parent) return '> (a deleted message)'
  const shown = Array.from(plain(String(parent.text ?? ''), Infinity))
  const cut = shown.length > QUOTE_CHARS ? shown.slice(0, QUOTE_CHARS).join('').trimEnd() + '…' : shown.join('')
  return `> ${nameOf(parent)}: ${line(cut)}`.trimEnd()
}

/**
 * A poll and its results: the question on one line, then one list item per
 * option with its count, each one escaped like every other one-liner (the
 * list mark is ours; line() escapes one a peer typed). Voters are counted,
 * not named.
 */
function pollLines(r: NonNullable<ReturnType<typeof tally>>): string[] {
  const n = (k: number): string => `${k} ${k === 1 ? 'vote' : 'votes'}`
  return [
    `Poll${r.poll.multi ? ' (several choices)' : ''}: ${line(r.poll.q) || 'untitled'}`, '',
    ...r.options.map((o) => `- ${line(o.text) || '(empty)'}: ${n(o.by.length)}`), '',
    `${r.voters} ${r.voters === 1 ? 'person' : 'people'} voted`, '',
  ]
}

/** A forward's lines: `> Forwarded from Ana · #design · 2026-11-30 10:00`, a
 *  plain line like a reply's quote, then the forwarded text as a message's
 *  text is written. The channel is named as it is now, while it exists. */
function forwarded(doc: TalkDoc, f: NonNullable<ReturnType<typeof fwdOf>>): string[] {
  const ch = line(channelOf(doc, f.from)?.name ?? f.ch)
  const out = [`> Forwarded from ${line(f.name) || 'Someone'}${ch ? ` · #${ch}` : ''}${dated(f.at) ? ` · ${dayKey(f.at)} ${clock(f.at)}` : ''}`, '']
  const text = body(f.text)
  if (text.length) out.push(...text, '')
  return out
}

/** The talk as Markdown: the same string for everyone who exports it. */
export function toMarkdown(doc: TalkDoc, opts: ExportOpts = {}): string {
  const out: string[] = [`# ${line(doc.title) || 'Untitled talk'}`, '']
  const since = typeof opts.since === 'number' && Number.isFinite(opts.since) ? opts.since : undefined
  // gathered once: asked of the whole map for each message, a 50,000-message
  // export took minutes
  const reactIdx = reactionIndex(doc)
  for (const ch of doc.channels) {
    if (opts.channelId !== undefined && ch.id !== opts.channelId) continue
    out.push(`## #${line(ch.name) || 'unnamed'}`, '')
    const topic = line(ch.topic)
    if (topic) out.push(`*${topic}*`, '')
    let day: string | undefined
    const byId = messageIndex(ch)
    for (const m of ch.messages) {
      const has = dated(m.at)
      if (since !== undefined && !(has && m.at >= since)) continue
      const key = has ? dayKey(m.at) : ''
      if (key !== day) {
        day = key
        out.push(`### ${has ? dayHeading(m.at) : 'No date'}`, '')
      }
      out.push(`#### ${nameOf(m)}${has ? ` · ${clock(m.at)}` : ''}${typeof m.edited === 'number' ? ' (edited)' : ''}${isPinned(doc, m.id) ? ' (pinned)' : ''}`, '')
      const quote = quoteOf(byId, m)
      if (quote) out.push(quote, '')
      // a forward: its sender's comment, then where it came from on one
      // plain line, then the forwarded text (forward.ts). The fallback an
      // older build shows is not written twice.
      const fwd = fwdOf(m)
      const poll = pollOf(m) && tally(doc, m.id)
      // a poll's text is its question, unless someone edited it since
      const text = poll && m.text.trim() === poll.poll.q ? [] : body(fwd ? commentOf(m) : m.text)
      if (text.length) out.push(...text, '')
      if (fwd) out.push(...forwarded(doc, fwd))
      if (poll) out.push(...pollLines(poll))
      // a file is named, never included, and never a link
      for (const f of filesOf(m)) out.push(`Attachment: ${line(shownFileName(f.name)) || 'unnamed file'} (${humanBytes(f.size)})`, '')
      const reacts = reactionsIn(reactIdx, m.id)
      if (reacts.length) out.push(reacts.map((r) => `${r.emoji} ${r.by.length}`).join(' · '), '')
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop()
  return out.join('\n') + '\n'
}
