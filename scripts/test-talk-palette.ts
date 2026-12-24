#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's command list and ⌘K switcher, the pure half (talk/src/commands.ts).
//
//   node scripts/test-talk-palette.ts
//
//   RANKING   a query ranks what starts with it over what has a word starting
//             with it, over what holds it, over what holds its letters in
//             order; a tie goes channel, person, command; messages and the
//             full-search row come last.
//   EMPTY     the channels opened lately first, the open one last, so ⌘K
//             Enter goes back; then the commands.
//   SIGILS    `#` channels only, `@` people only, `>` commands only.
//   KEYS      a key spec matches only its own modifiers (Alt+Shift+↓ never also
//             runs Alt+↓), a disabled command does not run, a key answered
//             elsewhere (⌘S) is listed and never dispatched here.
//   WALK      the next / previous channel wraps, skips what `pick` refuses and
//             never answers the channel it started from.
//   DATA      names, topics and messages are someone else's text: they come
//             out of the entries exactly as they went in, nothing is added.
//
// Mutants (by hand, 2026-12-21, judged by exit code): in commands.ts
// matchScore, drop the word-start loop → the RANKING rows go red; in
// keyMatches, drop the Shift comparison → "Alt+Shift+↓ is not Alt+↓" goes red;
// in paletteEntries, drop `order.set(o.current, 1e6)` → the EMPTY row goes red.
//
//   SCALE     a keystroke walks the talk a few times, not once per person: a
//             talk with many people and many messages stays quick to type in
//             (paletteEntries once called latestBy per person, 375 ms a key at
//             1000 people × 30000 messages in Chromium). Counted, not timed.
//             Mutant: paletteEntries back on latestBy per person → red.

import {
  matchScore, keyMatches, keyLabel, dispatch, stepChannel, latestBy, latestByAll, touchRecent, paletteEntries, talkCommands,
  type Command, type CommandHost, type ViewActions,
} from '../talk/src/commands.ts'
import { emptyDoc, addChannel, post, GENERAL, type TalkDoc } from '../talk/src/model.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string): void => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

console.log('bento/talk — commands and the switcher\n')

// ---- RANKING
{
  const tiers = ['design', 'old-design', 'redesigned', 'd-e-s-i-g-n']
  const scores = tiers.map((x) => matchScore('design', x))
  ok(scores[0] > scores[1] && scores[1] > scores[2] && scores[2] > scores[3] && scores[3] > 0,
    `exact prefix > word start > inside > letters in order (${scores.map((x) => x.toFixed(3))})`)
  ok(matchScore('dsg', 'design') > 0 && matchScore('gsd', 'design') === -1, 'a subsequence matches only in order')
  ok(matchScore('Gen', 'general') === matchScore('gen', 'GENERAL'), 'case does not matter')
  ok(matchScore('gen', 'general') > matchScore('gen', 'generalities'), 'within a tier, the shorter name wins')
  ok(matchScore('', 'anything') === 0, 'an empty query matches everything, equally')
  // a word start is after any non-letter, in any script
  ok(matchScore('plan', 'q3-plan') > matchScore('plan', 'q3plans') && matchScore('東京', 'チーム-東京') > matchScore('東京', 'チーム東京'),
    'a word starts after a dash or a space, in any script')
}

// a small talk: three channels, two other people
function talk(): TalkDoc {
  const doc = emptyDoc('t')
  addChannel(doc, 'design')
  addChannel(doc, 'old-design')
  addChannel(doc, 'random')
  post(doc, GENERAL, { by: 'u-ana', name: 'Ana' }, 'hello from me', undefined, 1000)
  post(doc, doc.channels[1].id, { by: 'u-dee', name: 'Designer Dee' }, 'the design review is at 3', undefined, 2000)
  post(doc, doc.channels[3].id, { by: 'u-dee', name: 'Designer Dee' }, 'later, in random', undefined, 3000)
  post(doc, GENERAL, { by: 'u-bo', name: 'Bo' }, 'nothing about it', undefined, 2500)
  return doc
}

const viewStub = (log: string[], reach = 'alone'): ViewActions => ({
  host: { save: () => log.push('save'), saveCopy: (k) => log.push('copy:' + k), liveState: () => 'off', startLive: () => log.push('live'), canInvite: () => false, reach: () => reach, about: () => log.push('about') },
  newChannel: () => log.push('new'), renameChannel: () => log.push('rename'), setTopic: () => log.push('topic'),
  openPins: () => log.push('pins'), pinCount: () => 0, exportMarkdown: () => log.push('export'), setName: () => log.push('name'),
  muted: () => false, toggleMute: () => log.push('mute'), search: (q) => log.push('search:' + (q ?? '')),
  openChannel: (id) => log.push('open:' + id), show: (c, m) => log.push(`show:${c}:${m}`), status: (s) => log.push('status:' + s),
})
const cmdsFor = (log: string[], readOnly = false): Command[] => {
  const h: CommandHost = {
    view: viewStub(log), readOnly: () => readOnly, dark: () => false, toggleTheme: () => log.push('theme'),
    step: (d, u) => log.push(`step:${d}:${u}`), openSwitcher: () => log.push('switcher'),
  }
  return talkCommands(h)
}

{
  const doc = talk()
  const cmds = cmdsFor([])
  const e = paletteEntries({ doc, query: 'design', current: GENERAL, recent: [], self: 'u-ana', commands: cmds })
  const kinds = e.map((x) => x.target.kind + ':' + x.label)
  ok(kinds[0] === 'channel:design' && kinds[1] === 'person:Designer Dee' && kinds[2] === 'channel:old-design',
    `a query ranks the exact channel, then the person whose name starts with it, then a word start (${kinds.slice(0, 3)})`)
  const msg = e.findIndex((x) => x.target.kind === 'message')
  ok(msg > 0 && e.slice(msg, -1).every((x) => x.target.kind === 'message') && e.at(-1)!.target.kind === 'search' && (e.at(-1)!.target as { query: string }).query === 'design',
    'then the messages it finds, then a row that runs the full search')
  const dee = e.find((x) => x.target.kind === 'person')!.target
  ok(dee.kind === 'person' && dee.channelId === doc.channels[3].id && dee.messageId === doc.channels[3].messages[0].id,
    'a person leads to their newest message, in whichever channel')
  const tie = paletteEntries({ doc: emptyDocWith('save'), query: 'save', current: GENERAL, recent: [], self: '', commands: cmds })
  ok(tie[0].target.kind === 'channel' && tie[1].target.kind === 'command' && tie[1].label === 'Save', 'an equal score goes channel first, then command')
  const own = paletteEntries({ doc, query: '@', current: GENERAL, recent: [], self: 'u-ana', commands: cmds })
  ok(own.every((x) => x.target.kind === 'person') && own.map((x) => x.label).join() === 'Designer Dee,Bo',
    `@ alone lists the other people, most recently heard from first, never the reader (${own.map((x) => x.label)})`)
}

function emptyDocWith(name: string): TalkDoc {
  const d = emptyDoc('t')
  addChannel(d, name)
  return d
}

// ---- EMPTY and SIGILS
{
  const doc = talk()
  const [g, des, old, rnd] = doc.channels.map((c) => c.id)
  const cmds = cmdsFor([])
  const e = paletteEntries({ doc, query: '', current: des, recent: [des, rnd, g], self: 'u-ana', commands: cmds })
  const ch = e.filter((x) => x.target.kind === 'channel').map((x) => (x.target as { channelId: string }).channelId)
  ok(ch.join() === [rnd, g, old, des].join(), 'empty: the recently opened channels first, the rest in order, the open one last')
  ok(e.slice(ch.length).every((x) => x.target.kind === 'command') && !e.some((x) => x.target.kind === 'person' || x.target.kind === 'message'),
    'then the commands; no people and no messages until something is typed')
  ok(!e.some((x) => x.label === 'Jump to…'), 'the switcher does not offer itself')
  const hash = paletteEntries({ doc, query: '#des', current: g, recent: [], self: '', commands: cmds })
  ok(hash.length === 2 && hash.every((x) => x.target.kind === 'channel'), '# keeps channels only (no person, message or search row)')
  const gt = paletteEntries({ doc, query: '>mute', current: g, recent: [], self: '', commands: cmds })
  ok(gt.length >= 1 && gt.every((x) => x.target.kind === 'command') && gt[0].label === 'Mute this channel', '> keeps commands only')
  const ro = paletteEntries({ doc, query: '>channel', current: g, recent: [], self: '', commands: cmdsFor([], true) })
  ok(!ro.some((x) => x.label === 'New channel' || x.label === 'Rename channel'), 'a read-only talk offers no command that writes')
  const badge = paletteEntries({ doc, query: '#', current: g, recent: [], self: '', commands: cmds, badge: (id) => (id === rnd ? { n: 3, mention: 1 } : { n: 0, mention: 0 }) })
  const r = badge.find((x) => (x.target as { channelId: string }).channelId === rnd)!
  ok(r.unread === 3 && r.mention === 1 && badge.filter((x) => x.unread).length === 1, 'a channel carries its unread and mention counts')
}

// ---- KEYS
{
  const ev = (key: string, mods: Partial<Record<'metaKey' | 'ctrlKey' | 'altKey' | 'shiftKey', boolean>> = {}) =>
    ({ key, metaKey: false, ctrlKey: false, altKey: false, shiftKey: false, ...mods, defaultPrevented: false, preventDefault() { this.defaultPrevented = true } })
  ok(keyMatches('Mod+K', ev('k', { metaKey: true })) && keyMatches('Mod+K', ev('K', { ctrlKey: true })) && !keyMatches('Mod+K', ev('k')),
    'Mod is ⌘ or Ctrl, and the letter is matched in either case')
  ok(keyMatches('Alt+Shift+ArrowDown', ev('ArrowDown', { altKey: true, shiftKey: true })) && !keyMatches('Alt+ArrowDown', ev('ArrowDown', { altKey: true, shiftKey: true })),
    'Alt+Shift+↓ is not Alt+↓')
  ok(!keyMatches('Mod+K', ev('k', { metaKey: true, shiftKey: true })) && !keyMatches('Alt+ArrowUp', ev('ArrowUp')), 'a modifier the spec does not name must be up, and one it names must be down')
  ok(keyLabel('Mod+K', true) === '⌘K' && keyLabel('Alt+Shift+ArrowDown', true) === '⌥⇧↓' && keyLabel('Mod+Shift+F', false) === 'Ctrl+Shift+F' && keyLabel('Alt+ArrowUp', false) === 'Alt+↑',
    'keys are drawn the Mac way on a Mac and spelled out elsewhere')

  const log: string[] = []
  const cmds = cmdsFor(log)
  const down = ev('ArrowDown', { altKey: true, shiftKey: true }) as unknown as KeyboardEvent
  ok(dispatch(cmds, down) && log.join() === 'step:1:true' && down.defaultPrevented, 'Alt+Shift+↓ runs next unread channel, alone, and takes the key')
  log.length = 0
  ok(dispatch(cmds, ev('ArrowUp', { altKey: true }) as unknown as KeyboardEvent) && log.join() === 'step:-1:false', 'Alt+↑ runs previous channel')
  log.length = 0
  const save = ev('s', { metaKey: true }) as unknown as KeyboardEvent
  ok(!dispatch(cmds, save) && !log.length && !save.defaultPrevented, '⌘S is listed with its key but left to the view that answers it')
  ok(dispatch(cmds, ev('k', { ctrlKey: true }) as unknown as KeyboardEvent) && log.join() === 'switcher', 'Ctrl+K opens the switcher')
  log.length = 0
  const plain = ev('ArrowDown') as unknown as KeyboardEvent
  ok(!dispatch(cmds, plain) && !plain.defaultPrevented, 'a plain arrow is nobody’s here')
  const ids = new Set(cmds.map((c) => c.id))
  ok(ids.size === cmds.length && cmds.every((c) => typeof c.label() === 'string' && c.label().length > 0), 'every command has its own id and a label')
  const keyed = cmds.flatMap((c) => c.keys ?? [])
  ok(new Set(keyed).size === keyed.length, `no two commands claim one key (${keyed})`)
}

// ---- WALK
{
  const doc = talk()
  const [g, des, old, rnd] = doc.channels.map((c) => c.id)
  ok(stepChannel(doc, g, 1) === des && stepChannel(doc, g, -1) === rnd && stepChannel(doc, rnd, 1) === g, 'next and previous wrap around')
  ok(stepChannel(doc, g, 1, (c) => c.id === old) === old && stepChannel(doc, g, -1, (c) => c.id === old) === old, 'with a filter, it goes past what the filter refuses')
  ok(stepChannel(doc, g, 1, (c) => c.id === g) === undefined && stepChannel(doc, g, 1, () => false) === undefined, 'and never answers the channel it started from')
  ok(stepChannel(doc, 'c-gone', 1) === g && stepChannel(doc, 'c-gone', -1) === rnd, 'from a channel that is gone, ↓ starts at the first and ↑ at the last')
  const one = emptyDoc('x')
  ok(stepChannel(one, GENERAL, 1) === undefined, 'a talk of one channel has nowhere to go')
  ok(latestBy(doc, 'u-dee')?.message.text === 'later, in random' && latestBy(doc, 'u-nobody') === undefined, 'latestBy finds an author’s newest message')
  ok(touchRecent(['a', 'b', 'c'], 'c').join() === 'c,a,b' && touchRecent(['a', 'b'], 'z', 2).join() === 'z,a', 'recent channels: newest first, capped')
}

// ---- DATA
{
  const doc = emptyDoc('t')
  const evil = '<img src=x onerror="alert(1)">'
  doc.channels.push({ id: 'c-x', name: evil, topic: '<script>alert(2)</script>', messages: [] })
  post(doc, 'c-x', { by: 'u-x', name: evil + 'Eve' }, '<b>bold?</b> `x`', undefined, 5)
  const e = paletteEntries({ doc, query: 'img', current: GENERAL, recent: [], self: '', commands: [] })
  const c = e.find((x) => x.target.kind === 'channel')!, p = e.find((x) => x.target.kind === 'person')!
  ok(c.label === evil && c.detail === '<script>alert(2)</script>' && p.label === evil + 'Eve',
    'a channel name, its topic and a person’s name come out as the exact text that went in')
  const m = paletteEntries({ doc, query: 'bold', current: GENERAL, recent: [], self: '', commands: [] }).find((x) => x.target.kind === 'message')!
  ok(m.label.includes('<b>bold?</b>') && m.detail === evil + 'Eve · #' + evil, `a message is its plain text, markup-shaped characters kept as characters (${m.label})`)
}

// ---- SCALE
{
  const doc = emptyDoc('t')
  const P = 60, N = 3000
  for (let i = 0; i < N; i++) post(doc, GENERAL, { by: 'u' + (i % P), name: 'Person ' + (i % P) }, 'note ' + i, undefined, 1000 + i)
  // newest message of each author, in a second channel for a few
  const other = addChannel(doc, 'later')!
  post(doc, other.id, { by: 'u7', name: 'Person 7' }, 'the very last', undefined, 1e9)
  const all = latestByAll(doc)
  let same = all.size === P
  for (let k = 0; k < P; k++) same &&= all.get('u' + k)?.message === latestBy(doc, 'u' + k)?.message
  ok(same && all.get('u7')?.channel.id === other.id, 'latestByAll answers what latestBy answers, for every author at once')
  // count the messages read for one keystroke that matches every person
  let reads = 0
  for (const c of doc.channels) {
    c.messages = new Proxy(c.messages, { get(t, k, r) { if (typeof k === 'string' && /^\d+$/.test(k)) reads++; return Reflect.get(t, k, r) } })
  }
  const total = doc.channels.reduce((n, c) => n + c.messages.length, 0)
  const rows = paletteEntries({ doc, query: 'person', current: GENERAL, recent: [], self: '', commands: [], messages: 5 })
  ok(rows.filter((r) => r.target.kind === 'person').length === P && reads < total * 8,
    `one keystroke reads the talk a few times, not once per person (${reads} reads of ${total} messages, ${P} people)`)
}

// ---- inviting says beforehand when it makes the talk live ------------------------------
{
  const label = (reach: string): string => talkCommands({ view: viewStub([], reach), step: () => {}, dark: () => false, toggleTheme: () => {}, readOnly: () => false } as never).find((c) => c.id === 'copy-invite')!.label()
  ok(label('alone') === 'Go live and save an invite copy…' && label('stopped') === label('alone'), 'a talk that is off: inviting is named as going live')
  ok(label('shared') === 'Save an invite copy…' && label('offline') === label('shared'), 'one that is on: it is only a copy')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
