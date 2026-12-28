#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk private talks: what the two files made by "Start a private talk…"
// hold, and what they never hold.
//
//   node scripts/test-talk-private.ts
//
// A private talk is ANOTHER talk (talk/src/private.ts): a fresh docId, the
// credentials it was given (minted fresh by the app; stand-in bytes here, as in
// test-talk-model.ts, since nothing here signs), a starter note, and the
// optional first message. Checked here against the functions the app runs:
//
//   NOTHING CARRIED  the open talk's messages, channels, people, reactions,
//                    pins, files, keys and unknown fields are in neither file
//   ITS OWN KEYS     the owner copy holds the private room and owner key; the
//                    invite copy holds the same room, an invite, no owner key
//   NAMES ARE TEXT   a hostile name becomes one bounded line in the title and
//                    a file name that cannot leave its folder
//   ADDITIVE         both files load in this build unrepaired and unchanged

import { emptyDoc, GENERAL, post, toggleReact, addChannel, togglePin, parseDoc, type TalkDoc } from '../talk/src/model.ts'
import { asText, oneLine, privateTitle, privateTalk, privateInvite, privateFileName, MAX_NAME, MAX_TITLE } from '../talk/src/private.ts'
import { STARTER_AUTHOR } from '../talk/src/starter.ts'
import { isOwner, copyCanWrite } from '../talk/src/share.ts'
import { parse, plain } from '../talk/src/md.ts'

let failures = 0
let checks = 0
function ok(cond: boolean, msg: string) {
  checks++
  if (!cond) { failures++; console.log(`  FAIL  ${msg}`) }
  else console.log(`  ok    ${msg}`)
}

const ANA = { by: 'u-ana', name: 'Ana' }
const BEN = { by: 'u-ben', name: 'Ben' }

// the open talk: a conversation with everything a talk can carry
const main = emptyDoc('Design team')
post(main, GENERAL, ANA, 'the MAIN talk secret plan', undefined, 1)
const m2 = post(main, GENERAL, BEN, 'Ben was here', undefined, 2)!
toggleReact(main, m2.id, '👍', ANA.by)
togglePin(main, m2.id, ANA.by, 3)
addChannel(main, 'launch-war-room')
main.assets = { sMAINFILE: 'data:application/octet-stream;base64,TUFJTg==' }
main.collab = { v: 2, room: 'wMAINROOM', key: 'MAINREADKEY-0123', owner: 'MAINOWNERPUB', ownerPriv: 'MAINOWNERPRIV', on: true }
;(main as TalkDoc & { mystery?: string }).mystery = 'MAIN-UNKNOWN-FIELD'
const before = JSON.stringify(main)

const creds = { v: 2, room: 'wPRIVROOM', key: 'PRIVREADKEY-4567', owner: 'PRIVOWNERPUB', ownerPriv: 'PRIVOWNERPRIV', on: false, shared: false as const, role: 'writer' as const }
// (as the kernel mints them, switched off: a private talk is born live all the same)
const NOTE = ['This is a private talk with Ben.', 'To bring someone in, send them the invite copy.']
const priv = privateTalk({ title: privateTitle('Ana', 'Ben', 'Private talk'), creds, note: NOTE, author: ANA, first: 'hi Ben, just us', now: 100 })
const invite = { pub: 'PRIVINVPUB', priv: 'PRIVINVPRIV', role: 'writer' as const, sig: 'PRIVOWNERSIG' }
const inv = privateInvite(priv, invite)

// ---- NOTHING CARRIED ------------------------------------------------------------------------
{
  const both = JSON.stringify(priv) + JSON.stringify(inv)
  ok(priv.docId !== main.docId && !!inv && inv.docId === priv.docId, 'a new identity: the private talk and its invite share a docId the open talk does not have')
  ok(!/MAIN|Design team|launch-war-room|Ben was here|u-ben/.test(both),
    'neither file holds anything of the open talk: no message, channel, title, person, file, key or unknown field')
  ok(priv.channels.length === 1 && priv.channels[0].id === GENERAL && priv.channels[0].name === 'general', 'one channel, #general, as every new talk has')
  ok(priv.reacts === undefined && priv.pins === undefined && priv.assets === undefined && priv.blobs === undefined, 'no reactions, pins or files')
  ok(JSON.stringify(main) === before, 'and making them changed nothing in the open talk')
}

// ---- ITS OWN KEYS -------------------------------------------------------------------------
{
  ok(priv.collab?.room === 'wPRIVROOM' && priv.collab.key === 'PRIVREADKEY-4567' && priv.collab.ownerPriv === 'PRIVOWNERPRIV' && isOwner(priv),
    'the owner copy holds the credentials it was minted with, and is the owner')
  ok(priv.collab?.room !== main.collab!.room && priv.collab?.key !== main.collab!.key && priv.collab?.owner !== main.collab!.owner,
    'which are not the open talk\'s room, read key or owner')
  ok(priv.collab?.on === true && !('shared' in priv.collab) && !('shared' in inv!.collab!), 'it is born live: it exists to be shared with the person it is for, and neither file says that nobody shared it')
  ok(!!inv && inv.collab?.room === priv.collab!.room && inv.collab.key === priv.collab!.key && inv.collab.invite?.priv === 'PRIVINVPRIV' && !inv.collab.ownerPriv,
    'the invite copy: the private room and read key, an invite, no owner key')
  ok(!!inv && copyCanWrite(inv.collab) && !isOwner(inv) && inv.collab?.on === true, 'and it can write, is not the owner, and joins on open')
  ok(privateInvite(inv!, invite) === null, 'an invite copy cannot make invites')
}

// ---- WHAT IT SAYS -------------------------------------------------------------------------------
{
  const msgs = priv.channels[0].messages
  ok(msgs.length === 3 && msgs[0].by === STARTER_AUTHOR && msgs[1].by === STARTER_AUTHOR && msgs[0].text === NOTE[0],
    'the app\'s note first, as messages under the starter author')
  ok(msgs[2].by === ANA.by && msgs[2].name === 'Ana' && msgs[2].text === 'hi Ben, just us', 'then the first message, under its author')
  const quiet = privateTalk({ title: 'x', creds, note: [], author: ANA, first: '   ' })
  ok(quiet.channels[0].messages.length === 0, 'a blank first message is not posted')
  ok(privateTalk({ title: '   ', creds, note: [], author: ANA }, 'Privat').title === 'Privat', 'a blank title falls back to the given words')
}

// ---- NAMES ARE TEXT --------------------------------------------------------------------------
{
  ok(privateTitle('Ana', 'Ben', 'P') === 'Ana & Ben' && privateTitle('', 'Ben', 'P') === 'Ben' && privateTitle(' ', '', 'P') === 'P', 'Ana & Ben; one name; or the fallback')
  const hostile = '<img src=x onerror=alert(1)>\n# Heading\u202Eevil\u0000'
  const line = oneLine(hostile)
  ok(!/[\n\r\u0000\u202E]/.test(line) && line.includes('<img src=x onerror=alert(1)>'),
    `a hostile name is one line with no control or bidi override, its characters otherwise kept as text (${JSON.stringify(line)})`)
  ok(oneLine('x'.repeat(500)).length === MAX_NAME && privateTitle('a'.repeat(500), 'b'.repeat(500), 'P').length <= MAX_TITLE, 'names and the title are bounded')
  const t = privateTalk({ title: privateTitle('Ana', hostile, 'P'), creds, note: [], author: ANA })
  ok(t.title.startsWith('Ana & <img') && !t.title.includes('\n'), 'the title keeps the name as typed, on one line')
  const fn = privateFileName('../../etc/passwd <x>\\evil', 'invite')
  ok(!/[\/\\<>]|\.\./.test(fn) && fn.endsWith('-invite.bento.html'), `the file name cannot leave its folder (${fn})`)
  ok(privateFileName('😀😀') === 'Private_talk.bento.html', 'a title with no safe characters still names a file')
}

// ---- A NAME INSIDE A NOTE IS WORDS ---------------------------------------------------------
// The starter note and the note in the open talk are message text, which md.ts
// reads: a name someone chose must not turn into a link or a mark there.
{
  const flat = (text: string): string => JSON.stringify(parse(text))
  for (const name of ['https://phish.example/x', 'HTTP://Phish.example', '*Ben* **Bo** ~~x~~ _y_ `z`', '- listed', '> quoted', '\\*x*']) {
    for (const said of [`I started a private talk with ${asText(name)}.`, `${asText(name)} さんとのプライベートトークを始めました。`]) {
      const tree = parse(said)
      ok(tree.length === 1 && tree[0].t === 'p' && !/"t":"(link|b|i|s|code)"/.test(flat(said)) && plain(said, 999).replace(/\u2060/g, '').includes(name),
        `a name in a note is plain words, shown as typed: ${JSON.stringify(said.slice(0, 48))}`)
    }
  }
  ok(asText('Ben') === 'Ben', 'an ordinary name is unchanged')
}

// ---- ADDITIVE -------------------------------------------------------------------------------
{
  for (const [label, d] of [['the private talk', priv], ['its invite copy', inv!]] as const) {
    const res = parseDoc(JSON.stringify(d))
    ok(res.ok && !res.frozen && res.repaired.length === 0 && JSON.stringify(res.doc) === JSON.stringify(d), `${label} loads in this build unrepaired and unchanged`)
  }
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
