#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk's history import (talk/src/import.ts): four exports in, a talk's
// new channels out, and what a hostile export cannot do.
//
//   node scripts/test-talk-import.ts
//
//   SLACK      a ZIP built here (users.json, channels.json, <channel>/<day>.json):
//              channels, topics, time order, threads (thread_ts → re), files
//              as names only, Slack markup (<@U1>, <url|label>, &lt;) as the
//              plain text it stands for, a top folder around the export.
//   DISCORD    a DiscordChatExporter JSON: nickname, reference → re,
//              attachments as names, edited, a raw mention token.
//   WHATSAPP   both date layouts (Android `d/m/yyyy, hh:mm -`, iOS
//              `[m/d/yy, h:mm:ss AM]`), multi-line messages, <Media omitted>,
//              WhatsApp's own notices, the .zip around _chat.txt.
//   TELEGRAM   result.json: text as a string and as entities (text_link keeps
//              its address in words), reply_to_message_id → re, service
//              messages skipped, a full export's chats.list.
//   IDENTITY   one person, one synthetic `imp-` id, the same on every import,
//              never a local `u…` id; channel names de-duplicated; existing
//              channels untouched; every message marked `imported`.
//   HOSTILE    script in text stays text; a zip bomb is refused by what it
//              unpacks, also when its header lies; zip64 and encryption are
//              refused; path-traversal names are ignored and counted; broken
//              JSON, a broken archive and broken deflate are a refusal with a
//              message, never a throw; too many entries; an unknown method.
//   CAPS       100,050 messages import as 100,000 (the oldest go, counted);
//              text over MAX_TEXT is cut and counted; a channel cap.
//
// Mutants applied by hand (2026-12-21), judged by exit code:
//   · import.ts unpack(): drop the `n > zip.left.n` check → "a zip bomb is
//     refused…" and "…also when its header lies" go red;
//   · import.ts openZip(): drop `if (!safeEntryName(name)) …` → "path-traversal
//     names are ignored" goes red;
//   · import.ts slackText(): return `raw` for a link instead of `label (url)` →
//     the Slack link row goes red.

import { deflateRawSync, crc32 } from 'node:zlib'
import {
  readHistory, applyImport, importedAuthorId, importedFrom, safeEntryName, freeChannelName,
  type ImportPlan, type ReadResult,
} from '../talk/src/import.ts'
import { emptyDoc, parseDoc, post, MAX_TEXT, GENERAL, type TalkDoc } from '../talk/src/model.ts'
import { parse } from '../talk/src/md.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}
const enc = new TextEncoder()

// ---- a ZIP writer, here and not in talk/: the reader must not read its own writer's quirks
interface Entry { name: string; data: Uint8Array | string; method?: number; flags?: number; size?: number; raw?: Uint8Array }
function zip(entries: Entry[], opts: { zip64Locator?: boolean } = {}): Uint8Array {
  const locals: Buffer[] = []
  const central: Buffer[] = []
  let offset = 0
  for (const e of entries) {
    const data = typeof e.data === 'string' ? Buffer.from(e.data, 'utf8') : Buffer.from(e.data)
    const method = e.method ?? 8
    const body = e.raw ? Buffer.from(e.raw) : method === 8 ? deflateRawSync(data) : data
    const name = Buffer.from(e.name, 'utf8')
    const crc = crc32(data)
    const size = e.size ?? data.length
    const lh = Buffer.alloc(30)
    lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE((e.flags ?? 0) | 0x800, 6); lh.writeUInt16LE(method, 8)
    lh.writeUInt32LE(crc, 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(size, 22); lh.writeUInt16LE(name.length, 26)
    const ch = Buffer.alloc(46)
    ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE((e.flags ?? 0) | 0x800, 8); ch.writeUInt16LE(method, 10)
    ch.writeUInt32LE(crc, 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(size, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(offset, 42)
    locals.push(lh, name, body)
    central.push(ch, name)
    offset += 30 + name.length + body.length
  }
  const cd = Buffer.concat(central)
  const tail: Buffer[] = []
  if (opts.zip64Locator) {
    const loc = Buffer.alloc(20)
    loc.writeUInt32LE(0x07064b50, 0)
    tail.push(loc)
  }
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(cd.length, 12); eocd.writeUInt32LE(offset, 16)
  return new Uint8Array(Buffer.concat([...locals, cd, ...tail, eocd]))
}
const J = (v: unknown): string => JSON.stringify(v)
const T0 = Date.UTC(2024, 2, 1, 9, 0) / 1000 // a Slack ts base, in seconds
const ts = (s: number): string => (T0 + s).toFixed(6)

const plan = (r: ReadResult): ImportPlan => { if (!r.ok) throw new Error('expected a plan, got ' + J(r.error)); return r.plan }
const code = (r: ReadResult): string => (r.ok ? 'ok' : r.error.code)

/** a small Slack export, optionally under a top folder */
function slackZip(prefix = '', more: Entry[] = []): Uint8Array {
  const users = [
    { id: 'U1', team_id: 'T1', name: 'ana', real_name: 'Ana Real', profile: { display_name: 'Ana' } },
    { id: 'U2', team_id: 'T1', name: 'ben', profile: { real_name: 'Ben B' } },
  ]
  const channels = [
    { id: 'C1', name: 'general', purpose: { value: 'Company-wide &amp; <#C2|random>' } },
    { id: 'C2', name: 'random', topic: { value: 'anything' } },
  ]
  const general1 = [
    { type: 'message', user: 'U2', ts: ts(60), text: 'second, but in the first file? no: later' },
    { type: 'message', user: 'U1', ts: ts(0), text: 'hello <@U2>, see <https://example.com/a?b=1&amp;c=2|the doc> and <https://bare.example>' },
    { type: 'message', user: 'U1', ts: ts(30), text: '&lt;script&gt;alert(1)&lt;/script&gt; &amp;lt; <!here> <mailto:a@b.c|a@b.c>', files: [{ name: 'plan.pdf', url_private: 'https://files.slack.com/secret/plan.pdf' }] },
  ]
  const general2 = [
    { type: 'message', user: 'U2', ts: ts(86400 + 10), text: 'a reply', thread_ts: ts(0), parent_user_id: 'U1' },
    { type: 'message', user: 'U1', ts: ts(86400 + 20), text: 'edited one', edited: { user: 'U1', ts: ts(86400 + 25) } },
    { type: 'message', user: 'U9', ts: ts(86400 + 30), text: '', subtype: 'channel_join' },
  ]
  const random = [
    { type: 'message', user: 'U2', ts: ts(5), text: 'in random', user_profile: { display_name: 'Ben' } },
    { type: 'message', bot_id: 'B1', username: 'deploybot', ts: ts(6), text: 'deployed' },
  ]
  return zip([
    { name: prefix + 'users.json', data: J(users) },
    { name: prefix + 'channels.json', data: J(channels) },
    { name: prefix + 'general/', data: '', method: 0 },
    { name: prefix + 'general/2024-03-01.json', data: J(general1) },
    { name: prefix + 'general/2024-03-02.json', data: J(general2), method: 0 },
    { name: prefix + 'random/2024-03-01.json', data: J(random) },
    ...more,
  ])
}

console.log('bento/talk — importing another messenger\'s history\n')

// ---- Slack ------------------------------------------------------------------------
{
  const r = await readHistory(slackZip(), 'export.zip')
  const p = plan(r)
  ok(p.from === 'slack' && p.channels.map((c) => c.name).join() === 'general,random',
    `a Slack export reads as Slack, one channel per folder (${p.channels.map((c) => c.name)})`)
  ok(p.messages === 7 && p.people === 3, `every message with something in it, and who wrote them (${p.messages} messages, ${p.people} people; the empty join is skipped)`)
  const g = p.channels[0]
  ok(g.messages.map((m) => m.at).every((a, i, all) => !i || all[i - 1] <= a) && g.messages[0].text.startsWith('hello'),
    'a channel\'s messages are in time order, whatever order the files and lines were in')
  ok(g.topic === 'Company-wide & #random', `a channel's purpose becomes its topic, Slack markup read (${J(g.topic)})`)
  ok(g.messages[0].text === 'hello @Ben B, see the doc (https://example.com/a?b=1&c=2) and https://bare.example',
    `<@U1> becomes @Name and <url|label> becomes "label (url)" (${J(g.messages[0].text)})`)
  const hostile = g.messages[1].text
  ok(hostile.startsWith('<script>alert(1)</script> &lt; @here a@b.c'),
    `&lt; entities decode once, to the literal characters, and &amp;lt; stays "&lt;" (${J(hostile)})`)
  ok(hostile.endsWith('\n📎 plan.pdf') && !J(p).includes('files.slack.com'),
    'a file is its name on a line of its own, and its url_private is nowhere in what is read')
  const blocks = J(parse(hostile))
  ok(!/"(tag|html|element)"/.test(blocks) && blocks.includes('<script>alert(1)</script>'),
    'and through md.ts that text is text: the tree holds the characters, no element')
  ok(g.messages[0].name === 'Ana' && g.messages[0].by === importedAuthorId('slack', 'T1', 'U1') && g.messages[0].by.startsWith('imp-'),
    `an author is their display name, under a synthetic id from source, team and user (${g.messages[0].by})`)
  const reply = g.messages.find((m) => m.text === 'a reply')!
  ok(reply.reKey === g.messages[0].key, 'a thread reply names its parent by thread_ts')
  ok(g.messages.find((m) => m.text === 'edited one')?.edited === (T0 + 86400 + 25) * 1000, 'an edit keeps when it was edited')
  const rnd = p.channels[1]
  ok(rnd.messages.map((m) => m.name).join() === 'Ben B,deploybot', `a bot by its username (${rnd.messages.map((m) => m.name)})`)

  // applying it
  const doc = emptyDoc('Mine')
  post(doc, GENERAL, { by: 'u-local', name: 'Me' }, 'already here', undefined, 5)
  const before = J(doc.channels)
  const s = applyImport(doc, p)
  ok(J(doc.channels.slice(0, 1)) === before, 'the talk\'s own channels are not touched')
  ok(s.channels === 2 && s.messages === 7 && doc.channels.map((c) => c.name).join() === 'general,general-2,random',
    `new channels, a taken name de-duplicated (${doc.channels.map((c) => c.name)})`)
  const ig = doc.channels[1]
  const root = ig.messages[0]
  const rep = ig.messages.find((m) => m.text === 'a reply')!
  ok(rep.re === root.id && root.id.startsWith('m') && root.id !== root.by, 'the reply\'s `re` is its parent\'s new talk id')
  ok(doc.channels.slice(1).every((c) => c.messages.every((m) => importedFrom(m) === 'slack' && J(m.imported) === '{"from":"slack"}')),
    'every imported message is marked `imported: { from: "slack" }`')
  ok(doc.channels.slice(1).every((c) => c.messages.every((m) => m.by.startsWith('imp-') && m.by !== 'u-local')), 'and none claims a local author id')
  const again = applyImport(doc, plan(await readHistory(slackZip(), 'export.zip')))
  ok(doc.channels.map((c) => c.name).join() === 'general,general-2,random,general-3,random-2',
    `importing again adds again, under free names (${doc.channels.map((c) => c.name)})`)
  ok(doc.channels[3].messages[0].by === root.by && doc.channels[3].messages[0].id !== root.id,
    'the same person has the same id on every import; each message is a new node')
  void again
  const re = parseDoc(J(doc))
  ok(re.ok && re.repaired.length === 0 && J(re.doc) === J(doc), 'the talk saves and loads as it is, `imported` included')

  const nested = plan(await readHistory(slackZip('slack-export/'), 'x.zip'))
  ok(nested.channels.map((c) => c.name).join() === 'general,random' && nested.messages === 7, 'an export inside one top folder reads the same')
}

// ---- Discord ------------------------------------------------------------------------
{
  const dce = {
    guild: { id: '1', name: 'Guild' },
    channel: { id: '2', type: 'GuildTextChat', name: 'Lounge Talk', topic: 'hang out\nhere' },
    messages: [
      { id: '10', type: 'Default', timestamp: '2024-03-01T10:00:00+00:00', timestampEdited: null, content: 'hi <@20>', author: { id: '20', name: 'cat', nickname: 'Cat' }, attachments: [], mentions: [{ id: '20', name: 'cat', nickname: 'Cat' }] },
      { id: '11', type: 'Reply', timestamp: '2024-03-01T10:01:00+00:00', timestampEdited: '2024-03-01T10:02:00+00:00', content: 'yes <img src=x onerror=alert(1)>', author: { id: '21', name: 'dog' }, attachments: [{ id: 'a', url: 'https://cdn.discordapp.com/x/y.png', fileName: 'y.png' }], reference: { messageId: '10' } },
      { id: '12', type: 'GuildMemberJoin', timestamp: '2024-03-01T09:00:00+00:00', content: '', author: { id: '22', name: 'new' }, attachments: [] },
    ],
  }
  const p = plan(await readHistory(enc.encode(J(dce)), 'Guild - Lounge.json'))
  const c = p.channels[0]
  ok(p.from === 'discord' && c.name === 'Lounge Talk' && c.topic === 'hang out here' && c.messages.length === 2,
    `a DiscordChatExporter file is one channel, its topic one line (${J({ from: p.from, name: c.name, topic: c.topic, n: c.messages.length })})`)
  ok(c.messages[0].text === 'hi @Cat' && c.messages[0].name === 'Cat', 'nickname first, a raw mention token named')
  ok(c.messages[1].reKey === '10' && c.messages[1].edited === Date.parse('2024-03-01T10:02:00Z')
    && c.messages[1].text === 'yes <img src=x onerror=alert(1)>\n📎 y.png' && !J(p).includes('cdn.discordapp.com'),
  'a reply by reference, edited kept, markup literal, the attachment a name and never its address')
  const doc = emptyDoc()
  applyImport(doc, p)
  ok(doc.channels[1].name === 'lounge-talk' && doc.channels[1].messages[1].re === doc.channels[1].messages[0].id, 'its name is cleaned like any channel name, and the reply resolves')
}

// ---- WhatsApp -----------------------------------------------------------------------
{
  const android = [
    '31/12/2023, 23:58 - Messages and calls are end-to-end encrypted. No one outside of this chat can read them.',
    '31/12/2023, 23:59 - Ana: happy new year',
    'second line',
    '',
    'fourth line',
    '01/01/2024, 00:01 - Ben: <Media omitted>',
    '01/01/2024, 00:02 - Ben: time: 12:00',
  ].join('\n')
  const p = plan(await readHistory(enc.encode(android), 'WhatsApp Chat with Ana.txt'))
  const c = p.channels[0]
  ok(p.from === 'whatsapp' && c.name === 'whatsapp-Ana' && c.messages.length === 4, `an Android export: one channel from the file name (${c.name}, ${c.messages.length} messages)`)
  ok(c.messages[1].at === new Date(2023, 11, 31, 23, 59).getTime() && c.messages[2].at === new Date(2024, 0, 1, 0, 1).getTime(),
    'day first when a day is over 12, read as the exporter\'s local time')
  ok(c.messages[1].text === 'happy new year\nsecond line\n\nfourth line', `a multi-line message keeps its lines (${J(c.messages[1].text)})`)
  ok(c.messages[2].text === '<Media omitted>' && c.messages[3].text === 'time: 12:00' && c.messages[3].name === 'Ben',
    '<Media omitted> is kept as text, and a colon inside the message is the message\'s')
  ok(c.messages[0].name === 'WhatsApp' && c.messages[1].by === importedAuthorId('whatsapp', '', 'Ana'), 'WhatsApp\'s own notice is WhatsApp\'s; a person\'s id is from their name')

  const ios = '\ufeff[1/2/24, 9:05:07 PM] Ana: one\n[1/2/24, 12:10:00 AM] \u200eBen: \u200e<attached: 00000012-PHOTO.jpg>\n'
  const q = plan(await readHistory(enc.encode(ios), '_chat.txt'))
  const [qBen, qAna] = q.channels[0].messages
  ok(qAna.name === 'Ana' && qAna.at === new Date(2024, 0, 2, 21, 5, 7).getTime() && qBen.at === new Date(2024, 0, 2, 0, 10).getTime(),
    'an iOS export: [m/d/yy, h:mm:ss PM] is month first when nothing says otherwise and AM/PM is used; 12 AM is midnight')
  ok(q.channels[0].name === 'whatsapp' && qBen.name === 'Ben' && qBen.text === '<attached: 00000012-PHOTO.jpg>',
    'the bidi marks iOS writes are not in names or text')
  const z = plan(await readHistory(zip([{ name: '_chat.txt', data: android }, { name: 'IMG-1.jpg', data: new Uint8Array(1000), method: 0 }]), 'WhatsApp Chat - Ana.zip'))
  ok(z.from === 'whatsapp' && z.channels[0].name === 'whatsapp-Ana' && z.messages === 4, 'the .zip around _chat.txt reads the same, named from the zip, media unread')
}

// ---- Telegram -----------------------------------------------------------------------
{
  const chat = {
    name: 'Family', type: 'private_group', id: 7,
    messages: [
      { id: 1, type: 'service', date: '2024-01-01T10:00:00', date_unixtime: '1704103200', actor: 'Ana', action: 'create_group', text: '' },
      { id: 2, type: 'message', date: '2024-01-01T10:01:00', date_unixtime: '1704103260', from: 'Ana', from_id: 'user1', text: 'plain <b>text</b>' },
      { id: 3, type: 'message', date: '2024-01-01T10:02:00', date_unixtime: '1704103320', from: 'Ben', from_id: 'user2', reply_to_message_id: 2,
        text: ['see ', { type: 'text_link', text: 'this', href: 'https://t.example/x' }, ' and ', { type: 'bold', text: 'that' }], file: 'files/notes.pdf', file_name: 'notes.pdf' },
      { id: 4, type: 'message', date: '2024-01-01T10:03:00', date_unixtime: '1704103380', from: 'Ana', from_id: 'user1', text: '', photo: '(Photo not included, change data exporting settings to download.)' },
    ],
  }
  const p = plan(await readHistory(enc.encode(J(chat)), 'result.json'))
  const c = p.channels[0]
  ok(p.from === 'telegram' && c.name === 'Family' && c.messages.length === 2, `a Telegram chat: service messages and empty ones skipped (${c.messages.length})`)
  ok(c.messages[0].at === 1704103260000 && c.messages[0].text === 'plain <b>text</b>', 'date_unixtime is the time; text is literal')
  ok(c.messages[1].text === 'see this (https://t.example/x) and that\n📎 notes.pdf' && c.messages[1].reKey === '2',
    `entities flatten to text, a link keeps its address in words, a reply names its parent (${J(c.messages[1].text)})`)
  const full = { about: 'x', chats: { list: [chat, { ...chat, name: 'Work', id: 8 }] } }
  const f = plan(await readHistory(enc.encode(J(full)), 'result.json'))
  ok(f.channels.map((x) => x.name).join() === 'Family,Work' && f.people === 2, 'a full export: one channel per chat, the same people across them')
  const doc = emptyDoc()
  applyImport(doc, f)
  ok(doc.channels[1].messages[1].re === doc.channels[1].messages[0].id && doc.channels[2].messages[1].re === doc.channels[2].messages[0].id,
    'a reply resolves within its own chat')
}

// ---- hostile archives ---------------------------------------------------------------
{
  // 70 MB of zeros deflates to ~70 kB: the cap is 64 MB unpacked
  const zeros = new Uint8Array(70 * 1024 * 1024)
  const bomb = zip([{ name: 'users.json', data: '[]' }, { name: 'general/2024-01-01.json', data: zeros }])
  ok(bomb.length < 200_000, `the bomb is small (${bomb.length} bytes)`)
  const t0 = Date.now()
  const r = await readHistory(bomb, 'bomb.zip')
  ok(code(r) === 'too-large', `a zip bomb is refused under the cap, as "too-large", not a crash (${code(r)}, ${Date.now() - t0} ms)`)
  const liar = zip([{ name: 'users.json', data: '[]' }, { name: 'general/2024-01-01.json', data: zeros, size: 10 }])
  ok(code(await readHistory(liar, 'liar.zip')) === 'too-large', 'and also when its header lies about the size: bytes are counted as they stream')
  const small = zip([{ name: 'general/2024-01-01.json', data: new Uint8Array(2 * 1024 * 1024) }])
  ok(code(await readHistory(small, 'x.zip', { unpacked: 1024 * 1024 })) === 'too-large', 'the budget is the total across entries (a lowered cap, a 2 MB entry)')

  ok(code(await readHistory(zip([{ name: 'users.json', data: '[]' }], { zip64Locator: true }), 'z.zip')) === 'zip64', 'a zip64 archive is refused by name')
  ok(code(await readHistory(zip([{ name: 'users.json', data: '[]', flags: 1 }]), 'e.zip')) === 'encrypted', 'an encrypted one too')

  const trav = slackZip('', [
    { name: '../evil/2024-03-01.json', data: J([{ ts: ts(1), user: 'U1', text: 'evil' }]) },
    { name: '/abs/2024-03-01.json', data: J([{ ts: ts(1), user: 'U1', text: 'abs' }]) },
    { name: 'C:\\win\\2024-03-01.json', data: J([{ ts: ts(1), user: 'U1', text: 'win' }]) },
    { name: 'ok/../../2024-03-01.json', data: J([{ ts: ts(1), user: 'U1', text: 'dots' }]) },
  ])
  const tp = plan(await readHistory(trav, 't.zip'))
  ok(tp.channels.map((c) => c.name).join() === 'general,random' && tp.dropped.unsafe === 4 && !J(tp).includes('evil'),
    `path-traversal names are ignored, and counted (${tp.channels.map((c) => c.name)}; ${tp.dropped.unsafe} unsafe)`)
  ok(!safeEntryName('../x') && !safeEntryName('a/./b') && !safeEntryName('a//b') && safeEntryName('a/b.json') && safeEntryName('dir/'), 'safeEntryName on its own')

  const badJson = zip([{ name: 'users.json', data: '[]' }, { name: 'general/2024-01-01.json', data: '[{"ts": "1", ' }])
  const bj = await readHistory(badJson, 'b.zip')
  ok(code(bj) === 'json' && !bj.ok && /general\/2024-01-01\.json/.test(bj.error.detail ?? ''), `malformed JSON in an export is a refusal that names the entry (${J(!bj.ok && bj.error)})`)
  ok(code(await readHistory(enc.encode('{"guild": {'), 'x.json')) === 'json', 'and a malformed JSON file is "json"')
  ok(code(await readHistory(enc.encode('{"hello": 1}'), 'x.json')) === 'unknown', 'JSON that is no known export is "unknown"')
  ok(code(await readHistory(enc.encode('just some notes\nnothing more'), 'notes.txt')) === 'unknown', 'a .txt that is not a chat is "unknown"')
  ok(code(await readHistory(new Uint8Array(0), 'e.txt')) === 'empty', 'an empty file is "empty"')
  const good = slackZip()
  ok(code(await readHistory(good.subarray(0, good.length - 30), 'cut.zip')) === 'zip', 'a truncated archive is "zip"')
  const brokenDeflate = zip([{ name: 'users.json', data: '[]', raw: new Uint8Array([0xff, 0xff, 0xff, 0xff, 1, 2, 3]) }])
  ok(code(await readHistory(brokenDeflate, 'd.zip')) === 'zip', 'broken deflate data is "zip", not a throw')
  const many = zip(Array.from({ length: 11 }, (_, i) => ({ name: `f${i}.txt`, data: 'x', method: 0 })))
  ok(code(await readHistory(many, 'm.zip', { entries: 10 })) === 'too-many-entries', 'more entries than the cap are refused before any is read')
  const bz = zip([{ name: 'users.json', data: '[]', method: 12, raw: new Uint8Array([1, 2, 3]) }])
  ok(code(await readHistory(bz, 'bz.zip')) === 'method', 'an entry in a method the reader does not know is "method"')
  ok(code(await readHistory(zip([{ name: 'users.json', data: '[]' }]), 'u.zip')) === 'nothing', 'an export with no message in it is "nothing", not an empty import')
}

// ---- caps -----------------------------------------------------------------------------
{
  const N = 100_050
  const base = Date.UTC(2020, 0, 1)
  const msgs = Array.from({ length: N }, (_, i) => ({ id: String(i), timestamp: new Date(base + i * 1000).toISOString(), content: 'm' + i, author: { id: String(i % 7), name: 'p' + (i % 7) }, attachments: [] }))
  const t0 = Date.now()
  const p = plan(await readHistory(enc.encode(J({ guild: { name: 'g' }, channel: { name: 'big' }, messages: msgs })), 'big.json'))
  ok(p.messages === 100_000 && p.channels[0].messages.length === 100_000 && p.dropped.messages === 50,
    `${N.toLocaleString('en')} messages import as 100,000, and the 50 dropped are counted (${Date.now() - t0} ms)`)
  ok(p.channels[0].messages[0].text === 'm50' && p.channels[0].messages.at(-1)!.text === 'm' + (N - 1), 'the oldest are the ones that go')

  const long = 'x'.repeat(MAX_TEXT + 500)
  const q = plan(await readHistory(enc.encode(J({ channel: { name: 'c' }, messages: [{ id: '1', timestamp: '2024-01-01T00:00:00Z', content: long, author: { id: '1', name: 'a' } }] })), 'l.json'))
  ok(q.channels[0].messages[0].text.length === MAX_TEXT && q.dropped.truncated === 1, 'text over MAX_TEXT is cut, and counted')

  const chats = { chats: { list: Array.from({ length: 5 }, (_, i) => ({ name: 'c' + i, messages: [{ id: 1, type: 'message', date_unixtime: '1704103260', from: 'A', text: 'hi' }] })) } }
  const cp = plan(await readHistory(enc.encode(J(chats)), 'result.json', { channels: 3 }))
  ok(cp.channels.length === 3 && cp.dropped.channels === 2 && cp.dropped.messages === 1 + 1, 'channels over the cap are dropped with their messages, counted')

  const taken = new Set(['general', 'x'.repeat(40)])
  ok(freeChannelName('General', taken, 'slack') === 'general-2' && freeChannelName('X'.repeat(60), taken, 'slack') === 'x'.repeat(38) + '-2' && freeChannelName('###', taken, 'slack') === 'slack',
    'a free name fits in 40 characters, and an empty one falls back to the source')
}

// ---- identity ----------------------------------------------------------------------
{
  const a = importedAuthorId('slack', 'T1', 'U1')
  ok(a === importedAuthorId('slack', 'T1', 'U1') && a !== importedAuthorId('slack', 'T2', 'U1') && a !== importedAuthorId('discord', 'T1', 'U1'),
    'an imported id is a function of source, scope and person, and nothing else')
  ok(/^imp-[0-9a-z]{14}$/.test(a), `and has one shape (${a})`)
  const d: TalkDoc = emptyDoc()
  const m = post(d, GENERAL, { by: 'u1', name: 'x' }, 'x')!
  ok(importedFrom(m) === null && importedFrom({ ...m, imported: { from: 'myspace' } }) === null && importedFrom({ ...m, imported: { from: 'telegram' } }) === 'telegram',
    'importedFrom names only the four sources')
}

// ---- times and names a Date or a row cannot hold ---------------------------------------
// An export's numbers are someone else's: a time past ±8.64e15 ms is finite, yet
// `new Date(at).toISOString()` throws on it, which takes the channel's rendering
// and the Markdown export down. Such a message is left out; such an edit time
// is not kept. A WhatsApp header with a clock or a date no phone writes is read
// as text, not as a new message. A nameless author still gets a name.
{
  const tg = plan(await readHistory(enc.encode(J({ name: 'c', messages: [
    { id: 1, type: 'message', date_unixtime: '99999999999999', from: 'a', text: 'from the far future' },
    { id: 2, type: 'message', date_unixtime: '1700000000', edited_unixtime: '9999999999999999', from: 'a', text: 'kept' },
  ] })), 'result.json'))
  const ms = tg.channels[0].messages
  ok(ms.length === 1 && ms[0].text === 'kept' && ms[0].edited === undefined && tg.dropped.untimed === 1,
    'a time no Date can hold drops its message (Telegram) and counts it, and an edit time past it is not kept')
  const sl = plan(await readHistory(zip([
    { name: 'users.json', data: J([]) },
    { name: 'c/2024-01-01.json', data: J([{ user: 'U1', ts: '1e14', text: 'huge' }, { user: 'U1', ts: '1700000000.000100', text: 'fine' }]) },
  ]), 's.zip'))
  ok(sl.channels[0].messages.map((m) => m.text).join() === 'fine' && sl.dropped.untimed === 1, 'and the same for a Slack ts')
  const every = [...tg.channels, ...sl.channels].flatMap((c) => c.messages)
  ok(every.every((m) => { try { new Date(m.at).toISOString(); return true } catch { return false } }), 'every imported time renders')
  const wa = plan(await readHistory(enc.encode('[99/99/2020, 99:99] Ana: not a header\n[01/02/2020, 10:00] Ana: ok\n13/13/2020, 10:00 - Bo: nor this\n'), 'c.txt'))
  ok(wa.channels[0].messages.length === 1 && wa.channels[0].messages[0].text === 'ok\n13/13/2020, 10:00 - Bo: nor this',
    'a WhatsApp header with an impossible clock or date is text, not a message')
  const dc = plan(await readHistory(enc.encode(J({ channel: { name: 'c' }, messages: [{ id: '1', timestamp: '2024-01-01T00:00:00Z', content: 'hi', author: {} }] })), 'd.json'))
  ok(dc.channels[0].messages[0].name === 'Discord', 'a Discord author with no name or id is named for the source, not left blank')
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
