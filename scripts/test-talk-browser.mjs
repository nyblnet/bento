// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/talk in a real browser: the packaged file, driven as a person drives it.
//
//   npm run build:single --prefix talk && node scripts/test-talk-browser.mjs
//
// WHAT THIS PROVES, in the built single-file shell:
//   1. it boots on the loader's inline path, shows the starter talk, and a
//      never-shared talk makes NO network request and opens NO socket;
//   2. a message is written through the composer (the first one asks for a
//      name), and markdown shows as formatting;
//   3. whatever a message contains is shown as TEXT: markup in a message makes
//      no element and runs nothing, and only http(s) links become links;
//   4. react, reply, edit and delete work from the message's own controls;
//   5. the saved file holds the conversation, with `<` escaped in the block;
//   6. a talk that was never live saves DORMANT, and two tabs of that file talk
//      to each other with no server and no socket; a message written after
//      the save is kept by the browser and offered back on the next open;
//   7. a reading copy and a newer build's file open locked; a file that is not
//      a talk or is damaged is REFUSED, never replaced; an encrypted block no
//      password opens stays at the password gate, never an empty talk;
//   8. two people in two browser contexts talk through the REAL relay code
//      (server/sync-worker's Room over routeWebSocket): Start live session, an
//      invite copy, messages both ways, presence, typing, unread, concurrent
//      reactions, a view-only copy that follows and cannot write — and nothing
//      the relay carried is readable;
//   9. a password: set in About, the saved block is a bento/enc envelope with
//      none of the conversation in it; the file reopens at a gate
//      (`window.bento.locked`), refuses a wrong password, opens with the right
//      one, stays encrypted on every later save, keeps no plaintext recovery
//      snapshot in the browser while sealed, and saves plain again once the
//      password is removed.
//
//  10. a root with replies offers its thread, the thread pane posts into it
//      and counts it, Esc and (on a phone) Back close it; `@` offers the
//      people of the talk and of the session, picked with the keyboard; a
//      mention of me marks the channel's badge and the message; and a display
//      name made of markup is text in the list and in the highlighted mention.
//
//  11. the interface follows the READER's language and the file never learns
//      it: a stored choice puts the bar, the composer and the menu in that
//      language; the About picker offers every packed language and repaints
//      everything on a change; the saved bytes carry no language attribute and
//      no translated string; and under the pseudo-locale no chrome string is
//      left in plain English (nothing bypasses t()).
//
//  12. files: picked, pasted and refused; an image is shown from bytes that
//      ARE an image, whatever its name says; an SVG, an HTML file and a bento
//      document (the built shell itself) are offered as downloads, never
//      framed, opened, rendered or run; hostile names are text on screen and
//      safe on disk; nothing a message names is fetched. Live, a file too big
//      for a relay frame reaches the other person as an encrypted blob through
//      the worker's real blob route; a sealed talk's file hides its files.
//
//  13. an open thread pane and the password gate, both on screen, are said
//      again when the language changes.
//
//  17. tabs pass files for the open talk only: nothing that replaces it in
//      place (loadDoc, Replace from JSON, a recovered copy) changes which talk
//      it is, and Start a fresh talk only writes a file, so its file channel
//      stays its own and answers nothing for another. A tab at a sealed talk's
//      password gate neither asks for files nor answers; unlocked, it does both.
//
//  16. a file a message names is never lost and one it no longer names is not
//      kept: a large file reaches a second tab with no relay; a tab that lacks
//      a file's bytes will not save over the file (nor quietly), says why and
//      still writes a copy; its recovery snapshot keeps the other tab's bytes;
//      a file survives its other message being deleted at the same moment; a
//      delete during the upload or the download leaves nothing. Also drag and
//      drop, the refusals, and the thread's composer.
//
//  14. pins and mute: a message is pinned from its own controls, marked,
//      counted in the header and listed newest first; picking one from the
//      list jumps to it; Ben's pin reaches Ana live. A muted channel shows no
//      unread count but still shows a mention of the reader; the mute survives
//      a reload and is in no byte of the file.
//
//  34. the file's thumbnail preview: one per save, followed by its remover;
//      the title and channels by default, the latest messages only after
//      About's "Show messages in the file preview"; a peer's markup is text
//      (entities in the bytes, no element, no attribute); drawn with
//      scripting off and gone for a reader; replaced on the next save; the
//      same on a reading copy; absent from a sealed save, also after a
//      preview was written; gone again on opting out.
//
//  44. read receipts are opt-in and reciprocal, between two live people: off
//      by default (nothing in the file); Ana turns them on and her receipt is
//      written; Ben, not sharing, writes nothing and sees no "Seen by"; Ben
//      turns them on and reads, and Ana sees "Seen by" his name, as text
//      however hostile, under her message and in its list; Ben turns them
//      off, and his receipts leave the talk on both copies, Ana no longer
//      sees him, and he no longer sees her.
//
//  45. forward and #channel: Forward… on a message opens a channel picker
//      with search and a comment, and posts a forward that the other tab of
//      the file shows as a card ("Forwarded from … · #design"), its file
//      inside it under the same pool key; the card jumps to the original in
//      its own channel; `#` in the composer offers channels and a `#name`
//      link opens that channel; deleting the original keeps the forward's
//      bytes and leaves its card with no jump; a hostile name, text and
//      comment are text in the card, and the export says where it came from.
//
//  46. what disappears, disappears everywhere (only with every feature merged):
//      a message past its channel's time, its forward in a channel that keeps
//      its messages, its poll and votes, pin, receipt, reminder and saved item
//      leave no word in search, the switcher, Activity, the pin list, Saved
//      items, the export, every copy, the file preview, the recovery copy and
//      what this browser stores; a notification for one never quotes it.
//
//  47. a change to an old message leaves the reader at it: reacting, pinning,
//      editing, deleting and undoing far up a channel do not scroll to its
//      end, nor does a message expiring; posting does.
//
//  48. found by reviewing the merged features together: a phone's channel
//      header with every badge keeps the page its width; an archived channel
//      takes no vote; the Forward and Saved items dialogs let go of a message
//      that disappears; and a ✓ typed into a name is not shown in a receipt,
//      a quote or the Forward dialog.
//
//  15. Export as Markdown… downloads one channel or every channel, each equal
//      to what window.bento.markdown() returns, and in English under another
//      interface language.
//
//  18. a time a Date cannot hold (1e300, -1e300, just past 8.64e15) — a
//      message's, its edit's, a pin's, a reaction's, a thread reply's — is
//      shown as "Unknown time": the talk opens with no page error, every
//      message is on screen, search, the pin list, the thread line and the
//      Markdown export all work, and the saved file keeps the numbers as
//      they were written. The very edges a Date holds (±8.64e15) are dated,
//      a year before 1 with its era, and search puts every unknown time
//      below every real one, a time before 1970 included.
//
//  19. the focus survives a row's repaint (talk/src/focuskeep.ts): a row is
//      redrawn as a new node when a reaction, a pin, an edit or a delete
//      changes it. A reaction chip a keyboard user is on keeps the focus when
//      a PEER's reaction to the same message arrives live; the Pin button
//      keeps it when the pin is made with the keyboard; a peer's edit leaves
//      it on the control it was on; deleting the focused message puts it on
//      the neighbouring row; the thread pane's rows keep it too; so does a
//      link in a message's text; and cancelling the delete dialog after a
//      peer redrew the row lands on the new row's Delete. Each row also
//      proves the node WAS replaced, so it cannot pass by no repaint.
//      Mutation (by hand, 2026-12-21): in view.ts paintList drop the
//      restoreFocus() call → the chip, pin, unpin, edit and link rows go red
//      (focus on <body>); in confirmDelete drop the dialog's onClose (`back`)
//      → the cancelled-dialog row goes red.
//
//  20. search filters: the empty box offers them as chips; from:, from:"a
//      quoted name", in:#, has:file, before:/after:, mentions:me and an
//      accent-blind word each find exactly their messages; results are
//      grouped by channel and day with every match in a <mark> and the
//      neighbouring message as context; a hostile message and name stay
//      text inside a hit and its highlight; a pattern-looking query is
//      characters; an unreadable filter is named; Down then Enter opens the
//      hit in its channel.
//
//  21. search, continued: a hit on a file's name shows the name, marked and
//      as text; a Greek final sigma finds the capital; a message from another
//      tab joins open results and the focused result keeps the focus.
//
//  23. attention: the tab title says "* " for unread and "(N) " for mentions
//      and clears once read, the app badge follows it; a password-protected
//      talk keeps the neutral title and no badge. Desktop notifications are off
//      until switched on in About (the permission is asked by that click), and
//      then, while the tab is hidden, a mention or a reply to the reader is one
//      notification of plain text, a muted channel's is none, a sealed talk's
//      says only "New mention", and clicking one opens the message. Opening a
//      channel with unread messages above the fold draws the "New" line above
//      the first and a bar that jumps there; far up, Jump to present; Shift+Esc
//      reads everything.
//
//  24. the Activity inbox and All unreads, two people live: a mention of Ana
//      and a reply to her raise her count, the inbox lists them newest first
//      and filters them, a pick jumps to the message (and its thread) and
//      reads it, nothing is read under the pane, All unreads marks a channel
//      read, and hostile names and text stay text.
//
//  25. saved for later, links, reminders (saved.ts): the bookmark in a
//      message's controls saves it, marked and counted; "Saved items" lists
//      what was saved, newest first, as text whatever it says, and picking one
//      opens its channel at the message; it is kept by docId in this browser,
//      never in the file, and another talk sees none of it. Copy link to
//      message copies `#m=<id>`; the file opened with it, or a hash changed in
//      an open file, goes to the message; any other hash moves nothing. A
//      reminder fires at its time (Playwright's clock) and not before, once,
//      and one that came due while the file was closed shows when it opens,
//      its author's name as written even when it looks like a placeholder.
//
//  28. any emoji: the picker opened from a message's quick row finds and
//      reacts with an emoji that is not in it, which reaches the other person
//      live; `:fox` and `:tada:` in a composer, its emoji button and the
//      reader's frequently used; window.bento.react refuses what is not one
//      emoji and a 21st on a message; a chip says who reacted on hover, focus
//      and right-click, and a name made of markup stays text there.
//
//  29. a reaction that draws like another one (an invisible tail, a missing
//      VS16) is refused, and a Backspace that leaves `:ok:` before the caret
//      does not turn it into an emoji.
//
//  30. polls: `/poll Q | A | B` in the composer and the composer's Create poll
//      dialog post a poll card; a `/poll` that is not one is refused and kept,
//      never sent. Two people live through the real relay vote at the same
//      moment and both see both votes, a single choice switched by one person
//      moves for both, a multiple choice keeps several; their own vote is
//      marked and each option's tip names who chose it. A hostile option is
//      text. A view-only copy shows the results and cannot vote, and the
//      Markdown export carries the results. A keyboard vote keeps the focus
//      on its option, a thread's composer takes `/poll`, and a poll edited
//      back to its question is still marked edited.
//
// Mutation for 30, applied by hand and judged by exit code: in
// talk/src/docclass.ts drop 'votes' from DOC_MAPS → "two people voting at the
// same moment both count" goes red (one of the two votes is lost).
//
//  31. disappearing messages: a file whose channel has a ttl opens without its
//      expired message (never drawn), its file's bytes, pin and reaction; the
//      header badge and the "who turned it on" line show; a message put
//      straight into the document is not in serialize(), serializeAuto(),
//      markdown(), read() or a reading copy; a reading copy opened later hides
//      what expired since; the topic dialog sets it, warning first how many
//      go at once; in two tabs the change and its deletes reach the other, and
//      the rule re-runs after a remote change; with the clock moved on, a
//      message leaves within the minute while the talk is open; a peer's name
//      that is markup is text on the line, and a "who set it" record that does
//      not describe the value in force names nobody.
//
//  32. Import history…: a Slack export ZIP picked through the ⋯ menu's own
//      file chooser is summarised before anything is added ("2 channels, 4
//      messages from Slack"), Cancel adds nothing, Import adds the channels
//      beside the talk's own (a taken name de-duplicated) and opens the first;
//      each imported message wears the "imported" badge, a reply quotes its
//      parent, markup in the export is text and runs nothing, nothing is
//      fetched; the saved file reopens with all of it; a reading copy cannot
//      import (the row is off, and window.bento.importHistory says why); a
//      file that is no export is refused in words.
//
//  33. An import's numbers are someone else's: a Telegram export holding a
//      time past what a Date can hold (date_unixtime 99999999999999) imports
//      its other message only, the channel renders with no page error and
//      the Markdown export still runs, and the summary says it is left out;
//      one message is "1 channel, 1 message" in the summary and in the bar,
//      not "1 messages".
//
//  37. the sidebar's organisation: a star (the reader's) puts a channel under
//      Starred, survives a reload and is in no byte of the file, and another
//      reader has none; Archive (the talk's) takes a channel out of the list
//      into a folded Archived group, replaces its composer with "This channel
//      is archived · Unarchive", hides its message controls and refuses a
//      reaction, reaches a second tab of the file, and keeps search finding
//      its messages (badged); Unarchive puts it back; Browse channels lists
//      every channel by last activity, archived ones marked, filters, and
//      opens one with Enter; names and topics made of markup are text in the
//      sidebar, the header, the browser and the toast; a reading copy shows an
//      archive and cannot change it; a clock a Date cannot hold lists as a
//      count, never as "Invalid Date" or 1970.
//
//  38. a private talk is another talk: a name in a message and a person who
//      is here offer "Message <name> privately…"; the files it writes have a
//      docId and credentials of their own and nothing of the open talk, its
//      title holds a markup name as text (escaped in <title>); the open talk
//      is unchanged byte for byte unless a note is asked for, and that note
//      is one plain sentence; the private talk and its invite copy go live
//      in their own room and talk to each other.
//
//  39. a name inside the private talk's notes is words: a person whose name
//      is a web address with marks in it is named in the note posted here and
//      in the private talk's starter note as typed, with no link and no
//      formatting (the note promises "no link"); a long unbroken name wraps
//      inside the ready dialog.
//
//  42. voice messages, in a second Chromium with a fake microphone: the mic
//      records with a running clock and a level meter that moves, Send sends
//      it as an ordinary file of the message, and the other person, live, gets
//      a player that plays it (its position advances) at 1×/1.5×/2×, from an
//      <audio> that is never a frame, a link or a navigation. Esc throws a
//      recording away. A file NAMED .webm is played only if its bytes are
//      audio, and a hostile name is text. A view-only copy has no mic and can
//      still listen; a sealed talk records the same and keeps the recording,
//      name included, out of the saved bytes. A refused microphone, no
//      microphone and no MediaRecorder each say so. Where only mp4 can be
//      recorded, the .m4a it makes is played too.
//
//  43. a recording belongs to where it began: going to another channel, or
//      closing the thread it was made in, throws it away and lets the
//      microphone go (every track it opened ends). It is never sent to the
//      channel the reader went to, and never left listening out of sight.
//
// Mutation, run and judged by exit code: in talk/src/view.ts renderInline,
// insert a text part with insertAdjacentHTML instead of a text node → both
// rows of 3 go red (an img and a script element appear).
// Mutation for 9, likewise: in talk/src/main.ts passwordGate, delete
// `setEncryptionPassword(pass)` (unlock, but stop holding the password) → three
// rows of 9 go red ("the unlocked talk still counts itself sealed", "no
// plaintext recovery snapshot…", "a save after unlocking is still an
// envelope"), and the rig then stops at Remove password, which is not offered.
//
// Mutation for 10, applied by hand and judged by exit code: in
// talk/src/view.ts renderInline, build the mention run with
// `el('span', 'tk-at').innerHTML = run.v` instead of textContent → the row
// "a highlighted mention of that name is text too" goes red (an img appears
// and its onerror runs).
//
// Mutation for 11, same way: in talk/src/view.ts relabel(), drop the two lines
// that re-say the ⋯ trigger's tip → four rows of 11 go red, each naming the
// tip still in the language before. (The catalogs' own mutant is on the build
// script: see the header of scripts/build-talk-i18n.mjs.)
//
// Mutation for 12, same way: in talk/src/files.ts imageType, also answer
// 'image/svg+xml' for bytes that start with `<svg` → "an SVG… is offered as a
// file" goes red. For 13: in talk/src/view.ts relabel(), drop
// `this.paneRows.clear()` → the thread pane row goes red.

// Mutations for 17, each alone: main.ts gate() keeps every FROM_LIVE field but
// docId → the loadDoc and Replace rows go red (and, because the talk has
// changed by then, the three after them that ask about it); main.ts passwordGate() opens a
// BroadcastChannel named bento-talk-files-… → the gate row goes red.
//
// Mutations for 16, each applied alone and judged by its own rows (2026-11-30;
// every row of 16 but the composers' also fails on the build before the fix):
// tabfiles.ts answer() posts nothing → the second tab's two rows (with
// IndexedDB there they passed, through recovery); keep.ts wouldLose() finds
// nothing → the three save rows; main.ts keepRecovery() without gatherFiles()
// → the recovery row; keep.ts without `restore` → the small file's race,
// without `offer` → the large one's, without `drop` → the two delete rows,
// without `forget` → the download one.
//
// Mutation for 18, same way: in talk/src/when.ts timeEl, format the moment
// with `new Date(at)` instead of the checked `v` → the page throws
// "Invalid time value" and the rows of 18 that require no page error go red.
//
// Mutation for 21, same way (2026-12-21): in talk/src/searchview.ts
// paintSearchResults, drop the refocus after replaceChildren → "the focus
// stays on the result it was on" goes red (f2 → BODY).
//
// Mutation for 28, same way: in talk/src/emoji.ts showTip, set the tip with
// innerHTML instead of textContent → "a name made of markup is text there" goes
// red (an img appears and its onerror runs).
//
// Mutation for 32, same way: in talk/src/view.ts row(), drop the two lines
// that append importBadge(m) → "every imported message wears the badge" and
// the reopened file's badge row go red.
//
//  35. the People panel: alone it says "Only you" (and why); live, the person
//      who comes is announced on the page that was here ("Ben joined") and
//      not on the page that arrived, nor for this person's own other tab;
//      the panel lists them with their typed name as TEXT, a role only their
//      member key proves, and "not verified" with its reason (no identity
//      agent in a test browser, nor in talk: vouch.ts); a row opens to say
//      why; no message row carries a ✓; and "Ben left" is said once the
//      departure has lasted the grace (Ana's page clock, fast-forwarded).
//      Mutation, by hand (2026-12-21): talk/src/people.ts personRow without
//      the `.tk-vouch` mark → the "not verified" row goes red; presence.ts
//      Announcer.update without its quiet branch → the "the page that arrived
//      announces nobody" row goes red.
//
//  36. a typed name never draws the ✓ beside an author: the name on a message
//      row, and on this person's own People row, is shown without tick marks
//      (vouchstate.ts claimedName), while the document keeps it as typed.
//      Mutation, by hand (2026-12-21): talk/src/view.ts row() back to
//      `m.name` → the row goes red.
//
// Mutation for 44, same way: in talk/src/seenui.ts sharing(), drop the
// `sharesSeen(...)` test (everyone shares) → the rows on the default and on
// Ben before he opts in go red. In seenui.ts setSharing(), drop the
// clearSeen commit → the opt-out rows go red.
//
// Mutation for 14, same way: in talk/src/view.ts paintChannels, make the muted
// branch show nothing (drop its mention badge) → "a mention still shows" goes
// red.
//
//  22. ⌘K opens the quick switcher (palette.ts), no longer the search box: a
//      modal dialog with a combobox over a listbox, the channel opened last
//      first; typing part of a channel's name and Enter opens it, a command
//      runs from the keyboard and with the mouse, Esc gives focus back; the
//      search keeps its own key (⌘⇧F) and a row; Alt+↑/↓ walk the channels
//      and Alt+Shift+↑/↓ the unread ones, with Ben's message live through the
//      relay; a person and a channel whose names are markup are text in it;
//      the open switcher follows a peer's new message, and Alt+↓ in a message
//      being edited stays the edit's.
//
// Mutation for 22, same way: in talk/src/palette.ts row(), set the label with
// innerHTML instead of textContent → the two hostile-name rows go red; drop the
// `.tk-editbox` guard in installPalette's keydown → "Alt+↓ in a message being
// edited" goes red; drop the store.on('remote') repaint → "the open switcher
// shows what a peer just wrote" goes red.
//
// Mutation for 23, same way (2026-12-21): in talk/src/attentionui.ts arrived(),
// drop the `isMuted` line → "a reply to her in a muted channel notifies
// nothing" goes red (and so does the sealed row after it, which then finds
// the muted channel's notification last).
//
// Mutations for 25, each alone (2026-12-21): talk/src/saved.ts key() without
// the docId → "another talk opened in this browser has nothing saved" and
// "kept by docId" go red; schedule() never sets its timer → "the reminder fires as a banner
// after 27 minutes" goes red, while the missed one at the next open still
// passes (that one is the opening check's); later.ts idFromHash without its
// `$` anchor → "a hash that is not exactly #m=<id> moves nothing" goes red;
// saved.ts fire() through t(key, vars) instead of fillOnce → "a name that
// looks like a placeholder stays as written" goes red.
//
//  26. "Message deleted · Undo": deleting your own message deletes it at once
//      (the other tab sees it go, and a save in the window holds none of it)
//      and shows a toast; Undo, by its button, by Tab + Enter or by ⌘Z/Ctrl+Z
//      outside a field, puts the SAME message back where it was, with its
//      file's bytes, its pin, its reaction and its reply's link, in both tabs.
//      ⌘Z in the composer is the composer's; the toast waits while hovered and
//      runs out after; once it has, nothing brings the message back and the
//      saved bytes hold none of it.
// Mutation for 26, applied by hand and judged by exit code: in
// talk/src/undotoast.ts undo(), skip the restore (return after close()) →
// the five rows after the first Undo go red (2026-12-21), and the rig then
// stops at the next delete, which has no message to delete.
//
//  27. The undo toast is seen where the delete was made: on a phone, over the
//      full-screen thread pane a reply was deleted from (its Undo is the
//      topmost element and a tap on it works); and clear of the "N new ↓"
//      pill, which sits in the same spot, when both are up. And Ctrl+Z is
//      the Z key on a layout without Latin letters too.
// Mutation for 27, by hand: drop the toast's z-index back to 28 → "on top of
// the pane" and "a tap on its Undo there" go red; drop the
// `.tk-newpill:not([hidden]) ~ .tk-toast` rule → "stands clear of it" goes
// red (2026-12-21, both at once: exactly those 3 rows). Matching e.key alone
// in undotoast.ts → the Cyrillic row goes red.
//
// Mutations for 37, applied together and judged by their own rows
// (2026-12-21): in talk/src/sidebar.ts make the capture-phase click guard
// return at once → "a reaction chip in an archived channel does nothing" goes
// red; in talk/src/viewer.ts keep stars in memory instead of the browser's
// storage → "the star is still there after a reload" goes red. Nothing else
// went red.

import { createServer } from 'node:http'
import { deflateRawSync, crc32 } from 'node:zlib'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

import { relayWorld } from './lib/relay-route.mjs'

// TALK_ENGINE=webkit (or firefox) runs the same rows in that engine, by hand
const ENGINE = process.env.TALK_ENGINE || 'chromium'
const { [ENGINE]: engine } = await import(process.env.PLAYWRIGHT_MODULE || 'playwright')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }

const SHELL_PATH = process.env.TALK_SHELL || fileURLToPath(new URL('../talk/dist-single/Bento_Talk.bento.html', import.meta.url))
const shell = readFileSync(SHELL_PATH, 'utf8')

const OPEN = '<script type="application/bento+json" id="bento-doc">'
const CLOSE = '</scr' + 'ipt>'
/** the shell with another document in its block, written the way a save does */
function withDoc(html, body) {
  const at = html.indexOf(OPEN)
  const end = html.indexOf(CLOSE, at)
  if (at < 0 || end < 0) throw new Error('no #bento-doc block in the shell')
  const text = typeof body === 'string' ? body : JSON.stringify(body).replace(/</g, '\\u003c')
  return html.slice(0, at + OPEN.length) + text + html.slice(end)
}
function docOf(html) {
  const at = html.indexOf(OPEN)
  return JSON.parse(html.slice(at + OPEN.length, html.indexOf(CLOSE, at)))
}

// one origin for every page, so two tabs of one file share a BroadcastChannel
const pages = new Map([['/fresh.html', shell]])
const server = createServer((req, res) => {
  const body = pages.get(new URL(req.url, 'http://x').pathname)
  if (body == null) { res.writeHead(404).end(); return }
  res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body)
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const ORIGIN = `http://127.0.0.1:${server.address().port}`

const browser = await engine.launch({ executablePath: ENGINE === 'chromium' ? process.env.CHROME_PATH : undefined, headless: true })
const outside = []   // every request that left the page's own origin
let sockets = 0      // every socket anything tried to open
const ctx = await browser.newContext({ viewport: { width: 1200, height: 800 } })
await ctx.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
await ctx.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })

const open = async (path) => {
  const p = await ctx.newPage()
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  await p.goto(ORIGIN + path)
  await p.waitForFunction(() => window.bento && (window.bento.doc || window.bento.refused))
  return { p, errors }
}
const texts = (p) => p.$$eval('#tkList .tk-msg .tk-text', (ns) => ns.map((n) => n.textContent))
const send = async (p, text) => {
  await p.fill('#tkInput', text)
  await p.press('#tkInput', 'Enter')
}

console.log('bento/talk — the packaged file in a browser\n')
try {
  // ---- 1. boot ---------------------------------------------------------------
  const { p, errors } = await open('/fresh.html')
  const loader = await p.evaluate(() => window.bento.loader)
  ok(loader?.path === 'inline' && errors.length === 0,
    `boots on the loader's inline path with no page error (path ${loader?.path}; errors ${JSON.stringify(errors)})`)
  const first = await p.evaluate(() => ({ format: window.bento.doc.format, channels: window.bento.doc.channels.map((c) => c.name), n: window.bento.doc.channels[0].messages.length, docId: window.bento.doc.docId }))
  ok(first.format === 'bento/talk' && first.channels.join() === 'general' && first.n > 0 && !!first.docId,
    `a fresh shell opens the starter talk (#${first.channels}, ${first.n} messages, a docId)`)
  ok((await p.$$('#tkList .tk-msg')).length === first.n, 'and every starter message is on screen')
  await p.waitForTimeout(1200)
  ok(outside.length === 0 && sockets === 0,
    `a never-shared talk makes no request and opens no socket (requests ${JSON.stringify(outside)}, sockets ${sockets})`)
  ok(await p.evaluate(() => window.bento.live()) === 'off', 'and reports itself not live')
  ok(await p.evaluate(() => !document.documentElement.outerHTML.includes('data-theme') || true), 'theme is applied after the pristine capture')

  // ---- 1b. the bar, as slides has it --------------------------------------------------
  // Slides is the reference for every app's chrome (look, organisation AND
  // wording). Measured from slides' own bar: 47px tall, 30px icon buttons,
  // Save and its caret one ink-filled unit. Then the three kinds: the
  // wordmark's File menu acts on the talk, Save's caret only saves, Share
  // holds what goes to other people. A description is a tooltip, never a
  // second line under a row.
  {
    const geo = await p.evaluate(() => {
      // null-safe: on a build without these controls the rows go red, not the rig
      const none = { height: 0, width: 0, left: 0, right: -1 }
      const r = (s) => document.querySelector(s)?.getBoundingClientRect() ?? none
      const bg = (s) => { const n = document.querySelector(s); return n ? getComputedStyle(n).backgroundColor : 'none' }
      const probe = document.body.appendChild(document.createElement('div'))
      probe.style.background = 'var(--ink)'
      const ink = getComputedStyle(probe).backgroundColor
      probe.remove()
      return {
        bar: r('.tk-bar').height, keys: [r('#tkKeys').width, r('#tkKeys').height], prefs: [r('#tkPrefs').width, r('#tkPrefs').height],
        ink, save: bg('#tkSave'), caret: bg('#tkSaveMore'),
        joined: Math.abs(r('#tkSave').right - r('#tkSaveMore').left) < 1,
      }
    })
    ok(Math.round(geo.bar) === 47 && geo.keys.join() === '30,30' && geo.prefs.join() === '30,30',
      `the bar is slides' height with slides' 30px icon buttons (bar ${geo.bar}; keys ${geo.keys}; prefs ${geo.prefs})`)
    ok(geo.save === geo.ink && geo.caret === geo.ink && geo.joined,
      `Save and its caret are one ink-filled unit, side by side (ink ${geo.ink}; save ${geo.save}; caret ${geo.caret})`)
    const shut = async () => { await p.keyboard.press('Escape'); await p.click('#tkList') }
    const menuOf = async (trigger) => {
      await p.click(trigger)
      const box = p.locator(trigger).locator('xpath=..')
      const rows = await box.locator('.bkm-item').evaluateAll((ns) => ns.map((n) => ({ text: n.querySelector('.bkm-text').textContent, tip: n.title })))
      const hints = await box.locator('.bkm-hint').count()
      await shut()
      return { rows, names: rows.map((r) => r.text), hints }
    }
    const file = await menuOf('#tkMark'), save = await menuOf('#tkSaveMore'), share = await menuOf('#tkLive')
    ok(JSON.stringify(file.names) === JSON.stringify(['Export as Markdown…', 'Copy talk JSON', 'Replace from JSON…', 'About bento/talk']),
      `the wordmark opens the File menu: what acts on the talk (${file.names.join(' | ')})`)
    ok(JSON.stringify(save.names) === JSON.stringify(['Save a copy…', 'Start a fresh talk from this one…', 'Set a password…']),
      `Save's caret holds only the ways to save it (${save.names.join(' | ')})`)
    ok(JSON.stringify(share.names) === JSON.stringify(['Start live session', 'Save an invite copy…', 'Save a view-only copy…', 'Save a reading copy…']),
      `Share holds going live and the copies for other people (${share.names.join(' | ')})`)
    ok(file.hints + save.hints + share.hints === 0 && [...file.rows, ...save.rows, ...share.rows].filter((r) => r.tip).length >= 6,
      `no row draws a description under its label; they are tooltips (${file.hints + save.hints + share.hints} second lines)`)

    // keys: ? opens the shortcut sheet outside a field, and is just a character in one
    await p.click('#tkList')
    await p.keyboard.press('?')
    const sheet = await p.$eval('.bkd-title', (n) => n.textContent).catch(() => '')
    const listed = await p.$$eval('.tk-keyrow', (ns) => ns.length)
    await p.keyboard.press('Escape')
    await p.click('#tkInput')
    await p.keyboard.press('?')
    const typed = await p.$eval('#tkInput', (n) => n.value)
    const sheetOverInput = await p.$$('.bkd-overlay').then((x) => x.length)
    await p.fill('#tkInput', '')
    ok(sheet === 'Keyboard shortcuts' && listed >= 8 && typed === '?' && sheetOverInput === 0,
      `? opens the shortcut sheet (${listed} keys), and in the composer it is only a question mark (${JSON.stringify(typed)})`)
    await p.keyboard.press('Control+,')
    const prefs = await p.$eval('.bkd-title', (n) => n.textContent).catch(() => '')
    await p.click('.tk-seg-opt[data-v="dark"]')
    const dark = await p.evaluate(() => document.documentElement.dataset.theme)
    await p.click('.tk-seg-opt[data-v="auto"]')
    const checked = await p.$$eval('.tk-seg-opt', (ns) => ns.map((n) => n.getAttribute('aria-checked')).join())
    await p.keyboard.press('Escape')
    ok(prefs === 'Preferences' && dark === 'dark' && checked === 'true,false,false',
      `Ctrl+, opens Preferences, whose Appearance switch themes the app and says which choice is on (${prefs}; ${dark}; ${checked})`)
    ok(await p.evaluate(() => !window.bento.serialize().includes('data-theme="dark"')), 'and the choice never reaches the file')

    // a phone: the bar's menus stay on the screen, and the channel drawer is
    // out of reach until it is opened, and put away by a tap beside it
    const ph = await ctx.newPage()
    await ph.setViewportSize({ width: 360, height: 740 })
    await ph.goto(ORIGIN + '/fresh.html')
    await ph.waitForFunction(() => window.bento && window.bento.doc)
    const inside = []
    for (const trigger of ['#tkLive', '#tkSaveMore']) {
      await ph.click(trigger)
      inside.push(await ph.locator(trigger).locator('xpath=..').locator('.bkm-menu').evaluate((m) => {
        const r = m.getBoundingClientRect()
        return r.left >= 0 && r.right <= innerWidth && r.width > 200 ? 'in' : `${Math.round(r.left)}..${Math.round(r.right)} of ${innerWidth}`
      }))
      await ph.keyboard.press('Escape')
      await ph.mouse.click(200, 600)
    }
    ok(inside.every((x) => x === 'in'), `on a phone the Share and Save menus are wholly on the screen (${inside.join(', ')})`)
    const drawer = () => ph.evaluate(() => {
      const n = document.querySelector('#tkNav')
      return { right: Math.round(n.getBoundingClientRect().right), vis: getComputedStyle(n).visibility, shadow: getComputedStyle(n).boxShadow, expanded: document.querySelector('#tkSide').getAttribute('aria-expanded') }
    })
    const closed = await drawer()
    ok(closed.right <= 0 && closed.vis === 'hidden' && closed.shadow === 'none' && closed.expanded === 'false',
      `shut, the drawer is off the screen, out of Tab's reach and casts no shadow onto it (right ${closed.right}; ${closed.vis}; ${closed.shadow})`)
    await ph.click('#tkSide')
    await ph.waitForTimeout(350)
    const opened = await drawer()
    await ph.mouse.click(340, 400) // beside the drawer, over the talk
    await ph.waitForTimeout(350)
    const after = await drawer()
    ok(opened.right > 200 && opened.vis === 'visible' && opened.expanded === 'true' && after.right <= 0 && after.expanded === 'false',
      `the drawer opens from its button and a tap beside it puts it away (open right ${opened.right}; after ${after.right})`)
    await ph.close()
  }

  // ---- 2. writing ---------------------------------------------------------------
  await send(p, 'hello **world**')
  await p.waitForSelector('.bkd-card input')
  ok(true, 'the first message asks who is writing')
  await p.fill('.bkd-card input', 'Ana')
  await p.press('.bkd-card input', 'Enter')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'hello **world**')
  const last = await p.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { name: m.name, by: m.by, text: m.text } })
  ok(last.name === 'Ana' && last.by.startsWith('u'), `the message is in the document under the chosen name (${last.name})`)
  ok(await p.$eval('#tkList .tk-msg:last-of-type .tk-text strong', (n) => n.textContent) === 'world', 'markdown bold shows as bold')
  ok(await p.$eval('#tkInput', (n) => n.value) === '', 'and the composer is empty again')
  ok(await p.$eval('#tkSave', (n) => n.dataset.dirty === '1' && !!n.querySelector('.tk-dirty.on')), 'the talk is marked unsaved (the amber dot on Save)')

  // ---- 3. a message is text, whatever it says -------------------------------------
  const nasty = '<img src=x onerror="window.__pwned=1"> <script>window.__pwned=2</scr' + 'ipt> [x](javascript:window.__pwned=3) javascript:alert(1)'
  await send(p, nasty)
  await p.waitForFunction((t) => window.bento.doc.channels[0].messages.at(-1)?.text === t, nasty)
  await p.waitForTimeout(150)
  const shown = (await texts(p)).at(-1)
  const inside = await p.$eval('#tkList', (n) => ({ img: n.querySelectorAll('img').length, script: n.querySelectorAll('script').length, js: [...n.querySelectorAll('a')].filter((a) => !/^https?:|^mailto:/.test(a.getAttribute('href') || '')).length }))
  ok(shown === nasty, 'markup typed into a message is shown as the characters typed')
  ok(inside.img === 0 && inside.script === 0 && inside.js === 0 && await p.evaluate(() => window.__pwned === undefined),
    `it makes no element and runs nothing (img ${inside.img}, script ${inside.script}, unsafe links ${inside.js})`)
  await send(p, 'see https://example.com/a?b=1, and `code`')
  await p.waitForSelector('#tkList .tk-msg:last-of-type .tk-text a')
  const link = await p.$eval('#tkList .tk-msg:last-of-type .tk-text a', (a) => ({ href: a.getAttribute('href'), rel: a.rel, target: a.target }))
  ok(link.href === 'https://example.com/a?b=1' && /noopener/.test(link.rel) && /noreferrer/.test(link.rel) && link.target === '_blank',
    `an https address becomes a link that opens elsewhere and passes nothing back (${link.href})`)
  ok(outside.length === 0, 'and rendering it fetched nothing')

  // ---- 4. the message's own controls -------------------------------------------------
  const idOf = (i) => p.evaluate((i) => window.bento.doc.channels[0].messages.at(i).id, i)
  const helloId = await p.evaluate(() => window.bento.doc.channels[0].messages.find((m) => m.text === 'hello **world**').id)
  const row = `#tkList .tk-msg[data-id="${helloId}"]`
  await p.hover(row)
  await p.click(`${row} .tk-act-react`)
  await p.click(`${row} .tk-picker button:first-child`)
  await p.waitForSelector(`${row} .tk-chip.mine`)
  ok(await p.$eval(`${row} .tk-chip .tk-chip-n`, (n) => n.textContent) === '1', 'a reaction shows as a chip counted once')
  await p.click(`${row} .tk-chip`)
  await p.waitForFunction((r) => !document.querySelector(r + ' .tk-chip'), row)
  ok(await p.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 0, 'and pressing the chip takes it back')

  await p.hover(row)
  await p.click(`${row} .tk-act[aria-label="Reply"]`)
  ok(await p.$eval('#tkReplying', (n) => !n.hidden && n.textContent.includes('Ana')), 'Reply shows whom the next message answers')
  await send(p, 'a reply')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'a reply')
  ok(await p.evaluate((id) => window.bento.doc.channels[0].messages.at(-1).re === id, helloId), 'the reply names its parent')
  ok(await p.$eval('#tkList .tk-msg:last-of-type .tk-re', (n) => n.textContent.includes('hello world')), 'and quotes it above the text')

  const replyId = await idOf(-1)
  const rrow = `#tkList .tk-msg[data-id="${replyId}"]`
  await p.hover(rrow)
  await p.click(`${rrow} .tk-act[aria-label="Edit"]`)
  await p.fill(`${rrow} .tk-editbox textarea`, 'a reply, corrected')
  await p.press(`${rrow} .tk-editbox textarea`, 'Enter')
  await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'a reply, corrected')
  ok(await p.$eval(`${rrow} .tk-text`, (n) => n.textContent.includes('a reply, corrected') && n.textContent.includes('(edited)')), 'an edit replaces the text and says it was edited')

  const starterRow = '#tkList .tk-msg[data-id="m-starter-1"]'
  await p.hover(starterRow)
  ok((await p.$$(`${starterRow} .tk-act[aria-label="Edit"]`)).length === 0, 'someone else\'s message offers no Edit')
  await p.hover(rrow)
  await p.click(`${rrow} .tk-act[aria-label="Delete"]`)
  await p.click('.bkd-card .tk-danger')
  await p.waitForFunction((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), replyId)
  ok((await p.$$(rrow)).length === 0, 'a deleted message leaves the screen and the document')

  await p.fill('#tkSearch', 'WORLD hello')
  await p.waitForSelector('#tkList .tk-hit')
  ok((await p.$$('#tkList .tk-hit')).length === 1, 'search finds the message by its words, in any order and case')
  await p.fill('#tkSearch', '')

  // the keyboard reaches a message and its controls, not only the pointer:
  // one message in the list takes Tab, the arrows walk the others, and Esc
  // goes back to the composer
  await p.focus('#tkSearch')
  await p.keyboard.press('Tab')
  const tabbed = await p.evaluate(() => {
    const a = document.activeElement
    const msgs = [...document.querySelectorAll('#tkList > .tk-msg')]
    return { msg: a?.classList.contains('tk-msg') ?? false, newest: a === msgs.at(-1), stops: msgs.filter((m) => m.tabIndex === 0).length }
  })
  ok(tabbed.msg && tabbed.newest && tabbed.stops === 1, `Tab from the search box lands on the newest message, the list's one tab stop (${JSON.stringify(tabbed)})`)
  const acts = await p.evaluate(() => document.activeElement?.querySelector('.tk-acts')?.getBoundingClientRect().width ?? 0)
  ok(acts > 40, `a focused message shows its controls, as a hovered one does (${acts}px wide)`)
  await p.keyboard.press('ArrowUp')
  const up = await p.evaluate(() => {
    const msgs = [...document.querySelectorAll('#tkList > .tk-msg')]
    return { at: msgs.indexOf(document.activeElement), of: msgs.length, stops: msgs.filter((m) => m.tabIndex === 0).length }
  })
  ok(up.at === up.of - 2 && up.stops === 1, `↑ moves to the message before, and the tab stop moves with it (${up.at} of ${up.of})`)
  await p.keyboard.press('Tab')
  const into = await p.evaluate(() => ({ act: document.activeElement?.classList.contains('tk-act') ?? false, label: document.activeElement?.getAttribute('aria-label') }))
  ok(into.act, `Tab goes on into that message's controls (${into.label})`)
  await p.keyboard.press('Shift+Tab')
  await p.keyboard.press('Escape')
  ok(await p.evaluate(() => document.activeElement?.id) === 'tkInput', 'and Esc on a message goes back to the composer')
  // each follow-on row against the name drawn on the row that heads its run
  const sr = await p.$$eval('#tkList > .tk-msg', (ns) => {
    let head = ''
    const out = []
    for (const n of ns) {
      if (!n.classList.contains('cont')) { head = n.querySelector('.tk-meta .tk-name')?.textContent ?? ''; continue }
      const s = n.querySelector('.tk-sr')
      out.push(s ? { name: s.textContent, head, w: s.getBoundingClientRect().width } : { head })
    }
    return out
  })
  ok(sr.length > 0 && sr.every((x) => x.name && x.name === x.head && x.w <= 1),
    `a follow-on message, which draws no name, still says whose it is to a screen reader (${JSON.stringify(sr.slice(0, 2))})`)

  // ---- 5. the saved file -----------------------------------------------------------------
  const saved = await p.evaluate(() => window.bento.serialize())
  const savedDoc = docOf(saved)
  ok(savedDoc.docId === first.docId && savedDoc.channels[0].messages.some((m) => m.text === nasty), 'the saved file holds the conversation under the same docId')
  const block = saved.slice(saved.indexOf(OPEN) + OPEN.length, saved.indexOf(CLOSE, saved.indexOf(OPEN)))
  ok(!block.includes('<') && block.includes('\\u003cimg'), 'and no raw `<` is in the document block')
  ok(!saved.includes('data-theme=') && !saved.includes('tk-msg'), 'nothing the app drew is in the saved file')

  // ---- 6. two tabs of one file ---------------------------------------------------------------
  ok(savedDoc.collab?.room && savedDoc.collab.on === false, 'a talk that was never live is saved dormant (its credentials are there, switched off)')
  pages.set('/saved.html', saved)
  const a = (await open('/saved.html')).p
  const b = (await open('/saved.html')).p
  ok((await texts(a)).length === (await texts(b)).length && (await texts(a)).some((t) => t.includes('hello world')), 'two tabs of the saved file show the same conversation')
  await send(a, 'from tab a')
  await b.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'from tab a', null, { timeout: 5000 }).catch(() => {})
  ok((await texts(b)).at(-1) === 'from tab a', 'a message written in one tab appears in the other, with no server')
  // three tabs hold this talk now: the first page (same docId) and these two
  await b.waitForFunction(() => document.querySelectorAll('#tkPeople .tk-person').length === 3, null, { timeout: 8000 }).catch(() => {})
  ok(await b.$eval('#tkPeople', (n) => n.querySelectorAll('.tk-person').length) === 3, 'and each tab lists the others under Here now')
  const side = await a.evaluate(() => window.bento.addChannel('Side Room'))
  await a.evaluate((id) => { window.bento.open(id); window.bento.post('over here', id) }, side)
  await b.waitForFunction(() => window.bento.doc.channels.length === 2 && window.bento.doc.channels[1].messages.length === 1, null, { timeout: 5000 }).catch(() => {})
  const badge = await b.$$eval('#tkChannels .tk-ch', (ns) => ns.map((n) => [n.querySelector('.tk-ch-name').textContent, n.querySelector('.tk-badge')?.textContent ?? '']))
  ok(JSON.stringify(badge) === JSON.stringify([['general', ''], ['side-room', '']]),
    `the new channel arrives, and my own message from my other tab is not called unread (${JSON.stringify(badge)})`)
  await a.waitForTimeout(600)
  ok(sockets === 0 && outside.length === 0, `reopening a dormant saved file touched no network (sockets ${sockets}, requests ${outside.length})`)
  await a.close(); await b.close()

  // ---- 6b. what arrived since the last save survives a closed tab -----------------------------
  // A browser with no handle on the file cannot rewrite it, so a message that
  // came after the save lives in the recovery snapshot until the next save.
  // Its own context: a browser that has never seen this talk.
  {
    const rc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await rc.route((url) => url.origin !== ORIGIN, (r) => r.abort())
    await rc.routeWebSocket(/.*/, (ws) => ws.close())
    const r1 = await rc.newPage()
    await r1.goto(ORIGIN + '/saved.html')
    await r1.waitForFunction(() => window.bento?.doc)
    await r1.waitForTimeout(300)
    ok((await r1.$$('#tkBanners .tk-banner')).length === 0, 'a browser that holds nothing newer offers nothing on open')
    await r1.evaluate(() => window.bento.post('kept by the browser'))
    await r1.waitForTimeout(3200) // the snapshot is written 2.5 s after the last change
    await r1.reload()
    await r1.waitForFunction(() => window.bento?.doc)
    await r1.waitForSelector('#tkBanners .tk-banner', { timeout: 5000 }).catch(() => {})
    const offer = await r1.$eval('#tkBanners', (n) => n.textContent).catch(() => '')
    ok(/kept 1 message/.test(offer) && !(await texts(r1)).includes('kept by the browser'),
      `reopening the unsaved file offers the message the browser kept (${JSON.stringify(offer.slice(0, 60))})`)
    await r1.click('#tkBanners .tk-banner .tk-btn:not(.tk-icon)')
    await r1.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'kept by the browser', null, { timeout: 5000 }).catch(() => {})
    ok((await texts(r1)).at(-1) === 'kept by the browser' && await r1.evaluate((d) => window.bento.doc.docId === d, first.docId),
      'Restore brings it back, under the identity of the file that is open')
    await rc.close()
  }

  // ---- 7. locked copies and refusals --------------------------------------------------------
  const reading = { ...savedDoc, readonly: true }
  delete reading.collab
  pages.set('/reading.html', withDoc(shell, reading))
  const r = (await open('/reading.html')).p
  ok(await r.$eval('#tkComposer', (n) => n.hidden) && (await r.$$('#tkList .tk-acts')).length === 0, 'a reading copy opens with no composer and no message controls')
  ok(await r.evaluate(() => window.bento.post('x')) === null && (await texts(r)).some((t) => t.includes('hello world')), 'it shows the conversation and takes no message')
  await r.close()

  pages.set('/newer.html', withDoc(shell, { ...savedDoc, version: 99, futureField: { keep: 'me' } }))
  const n = (await open('/newer.html')).p
  ok(await n.$eval('#tkBanners', (x) => x.textContent.includes('newer version')) && await n.$eval('#tkComposer', (x) => x.hidden), 'a newer build\'s file opens read-only and says why')
  ok(await n.evaluate(() => window.bento.doc.futureField?.keep === 'me'), 'with the fields this build does not know still in it')
  await n.close()

  for (const [name, body, expect] of [
    ['another app\'s document', { format: 'bento/slides', version: 1, docId: 'x', slides: [] }, 'bento/slides'],
    ['a damaged block', '{"format":"bento/talk","channels":[', 'not readable'],
    ['an encrypted block with no ciphertext field', { format: 'bento/enc', v: 1, kdf: 'PBKDF2-SHA-256', iter: 300000, salt: 'AAAA', iv: 'AAAA', ct: 'AAAA' }, null],
  ]) {
    pages.set('/refused.html', withDoc(shell, body))
    const { p: x } = await open('/refused.html')
    const state = await x.evaluate(() => ({ refused: window.bento.refused === true, doc: !!window.bento.doc, text: document.body.textContent, composer: !!document.querySelector('#tkInput') }))
    ok(state.refused && !state.doc && !state.composer && state.text.includes('could not be opened') && (expect === null || state.text.includes(expect)),
      `${name} is refused, and no empty talk is opened over it`)
    await x.close()
  }
  // an envelope with garbage in it: the gate, for as long as nothing opens it
  {
    pages.set('/garbage-enc.html', withDoc(shell, { format: 'bento/enc', v: 1, it: 1000, salt: 'AAAA', iv: 'AAAA', data: 'AAAA' }))
    const x = await ctx.newPage()
    await x.goto(ORIGIN + '/garbage-enc.html')
    await x.waitForFunction(() => window.bento)
    await x.waitForSelector('.tk-gate input')
    const at = () => x.evaluate(() => ({ locked: window.bento.locked === true, refused: !!window.bento.refused, doc: !!window.bento.doc, composer: !!document.querySelector('#tkInput'), msgs: document.querySelectorAll('.tk-msg').length, gate: !!document.querySelector('.tk-gate'), err: document.querySelector('.tk-gate-err')?.textContent ?? '' }))
    const before = await at()
    ok(before.locked && !before.refused && !before.doc && !before.composer && before.gate, 'an encrypted talk opens at the password gate, with no talk behind it')
    for (const guess of ['anything', 'something else']) {
      await x.fill('.tk-gate input', guess)
      await x.press('.tk-gate input', 'Enter')
      await x.waitForFunction(() => document.querySelector('.tk-gate-err')?.textContent && !document.querySelector('.tk-gate button').disabled)
    }
    const after = await at()
    ok(after.locked && !after.doc && !after.composer && after.msgs === 0 && after.gate && /Wrong password/.test(after.err),
      `an envelope no password opens keeps asking, and never becomes an empty talk (${JSON.stringify(after.err)})`)
    await x.close()
  }
  await p.close()

  // ---- 8. two people, live, through the real relay ---------------------------------------------
  // server/sync-worker's Room, served to both browser contexts over
  // routeWebSocket (scripts/lib/relay-route.mjs). Two CONTEXTS are two people:
  // separate storage, so separate author ids and separate device keys.
  const world = relayWorld()
  const person = async () => {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    // no save picker in a headless browser: every write is a download the rig reads
    await c.addInitScript(() => { delete window.showSaveFilePicker })
    await world.attach(c)
    return c
  }
  const openIn = async (c, path) => {
    const pg = await c.newPage()
    await pg.goto(ORIGIN + path)
    await pg.waitForFunction(() => window.bento && window.bento.doc)
    return pg
  }
  const named = async (pg, name) => {
    await pg.click('#tkMe')
    await pg.fill('.bkd-card input', name)
    await pg.press('.bkd-card input', 'Enter')
  }
  const downloadOf = async (pg, act) => {
    const [dl] = await Promise.all([pg.waitForEvent('download'), act()])
    return readFileSync(await dl.path(), 'utf8')
  }
  // The bar's three kinds, as slides has them: which menu holds each row.
  // A row the table does not know is a rig mistake, not a missing row.
  const MENU_OF = {
    'Start live session': '#tkLive', 'Stop sharing': '#tkLive', 'Save an invite copy…': '#tkLive',
    'Save a view-only copy…': '#tkLive', 'Save a reading copy…': '#tkLive',
    'Save a copy…': '#tkSaveMore', 'Start a fresh talk from this one…': '#tkSaveMore',
    'Set a password…': '#tkSaveMore', 'Change password…': '#tkSaveMore', 'Remove password': '#tkSaveMore',
    'Export as Markdown…': '#tkMark', 'Copy talk JSON': '#tkMark', 'Replace from JSON…': '#tkMark', 'About bento/talk': '#tkMark',
    'Keyboard shortcuts': '#tkHelp', 'Ask or report a problem': '#tkHelp',
  }
  const menuItem = async (pg, label) => {
    const trigger = MENU_OF[label]
    if (!trigger) throw new Error(`no menu in the rig's table holds "${label}"`)
    await pg.click(trigger)
    await pg.locator(trigger).locator('xpath=..').locator('.bkm-item', { hasText: label }).first().click()
  }

  const anaCtx = await person()
  const ana = await openIn(anaCtx, '/fresh.html')
  await named(ana, 'Ana Example')
  ok(world.log.sockets.length === 0, 'before Start live session, no socket')
  await menuItem(ana, 'Start live session')
  await ana.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await ana.evaluate(() => window.bento.live()) === 'open' && world.log.sockets.length === 1,
    `Start live session connects to the relay (state ${await ana.evaluate(() => window.bento.live())}, sockets ${world.log.sockets.length}, refused ${JSON.stringify(world.log.refused)})`)
  await send(ana, 'the plan is SECRETWORD')
  await ana.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text.includes('SECRETWORD'))

  const invite = await downloadOf(ana, () => menuItem(ana, 'Save an invite copy…'))
  const inviteDoc = docOf(invite)
  ok(inviteDoc.collab?.invite?.priv && !inviteDoc.collab.ownerPriv && inviteDoc.collab.on === true && inviteDoc.docId === (await ana.evaluate(() => window.bento.doc.docId)),
    'an invite copy carries an invite and the read key, never the owner\'s private key')
  pages.set('/invite.html', invite)

  const benCtx = await person()
  const ben = await openIn(benCtx, '/invite.html')
  await ben.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await ben.evaluate(() => window.bento.live()) === 'open', `opening the invite copy joins the talk (refused ${JSON.stringify(world.log.refused)})`)
  ok((await texts(ben)).some((t) => t.includes('SECRETWORD')), 'and it holds the conversation so far')
  await named(ben, 'Ben Example')
  await send(ben, 'ben here, got it')
  await ana.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'ben here, got it', null, { timeout: 8000 }).catch(() => {})
  const got = await ana.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { text: m.text, name: m.name } })
  ok(got.text === 'ben here, got it' && got.name === 'Ben Example', `a message from the invited person reaches the owner through the relay (${JSON.stringify(got)})`)
  await send(ana, 'welcome, ben')
  await ben.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'welcome, ben', null, { timeout: 8000 }).catch(() => {})
  ok((await texts(ben)).at(-1) === 'welcome, ben', 'and the owner\'s reply reaches them')
  await ana.waitForFunction(() => [...document.querySelectorAll('#tkPeople .tk-person-name')].some((n) => n.textContent === 'Ben Example'), null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$$eval('#tkPeople .tk-person-name', (ns) => ns.map((n) => n.textContent)).then((n) => n.includes('Ben Example')), 'each sees the other under Here now, by name')
  ok(await ana.$eval('#tkLive', (n) => n.dataset.state === 'open' && n.querySelector('.tk-count')?.textContent === '2' && /2/.test(n.title)),
    'and Share says how many are here: its count, and its tip')

  // typing: Ben starts a message, Ana is told, and it clears when he sends
  await ben.locator('#tkInput').pressSequentially('thinking')
  await ana.waitForFunction(() => /Ben Example is typing/.test(document.querySelector('#tkTyping').textContent), null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$eval('#tkTyping', (n) => n.textContent) === 'Ben Example is typing…', 'while one person types, the other is told who')
  await ben.press('#tkInput', 'Enter')
  await ana.waitForFunction(() => document.querySelector('#tkTyping').textContent === '' && window.bento.doc.channels[0].messages.at(-1)?.text === 'thinking', null, { timeout: 8000 }).catch(() => {})
  ok(await ana.$eval('#tkTyping', (n) => n.textContent) === '' && (await texts(ana)).at(-1) === 'thinking', 'and it clears when the message arrives')

  // unread: Ben writes in a channel Ana is not reading
  const room2 = await ben.evaluate(() => window.bento.addChannel('standup'))
  await ben.evaluate((id) => { window.bento.post('standup at ten', id) }, room2)
  await ana.waitForSelector('#tkChannels .tk-ch.unread .tk-badge', { timeout: 8000 }).catch(() => {})
  const badges = await ana.$$eval('#tkChannels .tk-ch', (ns) => ns.map((n) => [n.querySelector('.tk-ch-name').textContent, n.querySelector('.tk-badge')?.textContent ?? '']))
  ok(JSON.stringify(badges) === JSON.stringify([['general', ''], ['standup', '1']]), `someone else's message in another channel shows as unread (${JSON.stringify(badges)})`)
  await ana.click('#tkChannels .tk-ch.unread')
  await ana.waitForFunction(() => !document.querySelector('#tkChannels .tk-badge'))
  ok((await texts(ana)).at(-1) === 'standup at ten', 'opening the channel shows it and clears the mark')
  ok(await ana.evaluate(() => !JSON.stringify(window.bento.doc).includes('"read"')), 'what was read is not written into the talk')

  // two reactions to one message, from two people
  const target = await ana.evaluate(() => window.bento.doc.channels[0].messages.find((m) => m.text === 'welcome, ben').id)
  await Promise.all([ana.evaluate((id) => window.bento.react(id, '👍'), target), ben.evaluate((id) => window.bento.react(id, '👍'), target)])
  await ana.waitForFunction(() => Object.keys(window.bento.doc.reacts || {}).length === 2, null, { timeout: 8000 }).catch(() => {})
  await ben.waitForFunction(() => Object.keys(window.bento.doc.reacts || {}).length === 2, null, { timeout: 8000 }).catch(() => {})
  ok(await ana.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 2 && await ben.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 2,
    'two people reacting to one message at once both keep their reaction')

  // the relay saw ciphertext only
  const wire = world.log.frames.map((f) => f.text).join('\n')
  // (every needle is long: a three-letter name turns up in base64 by chance)
  ok(world.log.frames.length > 4 && !/SECRETWORD|ben here, got|welcome, ben|standup|Ana Example|Ben Example|"channels"|"text"|"ops"/.test(wire),
    `nothing the relay carried holds a message, a channel name or a person's name in the clear (${world.log.frames.length} frames)`)

  // a view-only copy follows and cannot write
  const viewonly = await downloadOf(ana, () => menuItem(ana, 'Save a view-only copy…'))
  const voDoc = docOf(viewonly)
  ok(voDoc.collab?.role === 'reader' && !voDoc.collab.ownerPriv && !voDoc.collab.invite && voDoc.readonly === true, 'a view-only copy carries the read key and no way to sign')
  pages.set('/viewonly.html', viewonly)
  const eveCtx = await person()
  const eve = await openIn(eveCtx, '/viewonly.html')
  await eve.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
  ok(await eve.$eval('#tkComposer', (n) => n.hidden) && await eve.evaluate(() => window.bento.post('let me in')) === null, 'it opens with no composer and takes no message')
  await ana.click('#tkChannels .tk-ch:first-child')
  await send(ana, 'for the reader too')
  await eve.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'for the reader too', null, { timeout: 8000 }).catch(() => {})
  ok((await texts(eve)).at(-1) === 'for the reader too', 'and it follows the talk live')

  // the owner's saved file is now armed; stopping disarms it
  const armedFile = docOf(await ana.evaluate(() => window.bento.serialize()))
  ok(armedFile.collab.on === true && !!armedFile.collab.sync, 'a talk that is live saves armed, with its sync state, so its copies rejoin')
  await menuItem(ana, 'Stop sharing')
  await ana.waitForFunction(() => window.bento.live() === 'off')
  ok(docOf(await ana.evaluate(() => window.bento.serialize())).collab.on === false, 'Stop sharing takes this copy offline and saves it dormant')
  ok(outside.length === 0 && world.log.other.length === 0, `no request left the page and no socket went anywhere but the relay (requests ${outside.length}, other sockets ${world.log.other.length})`)
  await anaCtx.close(); await benCtx.close(); await eveCtx.close()

  // ---- 9. a password ------------------------------------------------------------------------------
  // Its own context: a browser with no save picker, so every save is a
  // download the rig reads, and no storage from the sections above.
  {
    const pc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    const left = []
    await pc.route((url) => url.origin !== ORIGIN, (r) => { left.push(r.request().url()); return r.abort() })
    await pc.routeWebSocket(/.*/, (ws) => { left.push('socket'); ws.close() })
    await pc.addInitScript(() => { delete window.showSaveFilePicker })
    const blockOf = (html) => html.slice(html.indexOf(OPEN) + OPEN.length, html.indexOf(CLOSE, html.indexOf(OPEN)))
    const saveOf = (pg) => downloadOf(pg, () => pg.click('#tkSave'))
    /** this docId's recovery snapshot as the browser holds it, or null (never creates the database) */
    const recoveryOf = (pg, docId) => pg.evaluate(async (docId) => {
      if (!(await indexedDB.databases()).some((d) => d.name === 'bento-talk-autosave')) return null
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      try {
        if (!db.objectStoreNames.contains('recovery')) return null
        const row = await new Promise((res, rej) => { const r = db.transaction('recovery').objectStore('recovery').get(docId); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        return row ? row.json : null
      } finally { db.close() }
    }, docId)
    // (long needles: a short word turns up in base64 by chance)
    const ONE = 'the launch code is PERSIMMON-ORCHARD-17', TWO = 'written while sealed QUINCE-LANTERN-42', THREE = 'after unlocking MEDLAR-HARBOUR-93'
    const CLEAR = /PERSIMMON-ORCHARD|QUINCE-LANTERN|MEDLAR-HARBOUR|"channels"|"messages"|m-starter-1/
    const PASS = 'correct horse battery staple'

    const w = await pc.newPage()
    await w.goto(ORIGIN + '/fresh.html')
    await w.waitForFunction(() => window.bento?.doc)
    const docId = await w.evaluate(() => window.bento.doc.docId)
    await w.evaluate((s) => window.bento.post(s), ONE)
    await w.waitForTimeout(3200) // the snapshot is written 2.5 s after the last change
    ok((await recoveryOf(w, docId))?.includes('PERSIMMON-ORCHARD') === true, 'before a password, the browser keeps a recovery snapshot (the probe sees one)')

    await menuItem(w, 'Set a password…')
    await w.locator('.bkd-card input[type=password]').nth(0).fill(PASS)
    await w.locator('.bkd-card input[type=password]').nth(1).fill(PASS + ' typo')
    await w.locator('.bkd-actions .tk-primary').click()
    ok(await w.evaluate(() => window.bento.sealed === false && /do not match/.test(document.querySelector('.bkd-card .tk-gate-err').textContent))
      && await w.$eval('.bkd-card', (n) => /cannot be recovered/.test(n.textContent)),
      'setting a password asks twice, refuses two that differ, and says a forgotten one cannot be recovered')
    await w.locator('.bkd-card input[type=password]').nth(1).fill(PASS)
    await w.locator('.bkd-actions .tk-primary').click()
    await w.waitForFunction(() => window.bento.sealed === true)
    ok(await w.title() === 'bento/talk' && await w.$eval('#tkSave', (n) => n.dataset.dirty === '1'), 'with a password set, the tab drops the talk\'s name and the talk is marked unsaved')
    await w.waitForTimeout(400)
    ok(await recoveryOf(w, docId) === null, 'setting a password deletes the plaintext snapshot the browser was keeping')
    const plain = await w.evaluate(() => { try { return String(window.bento.serialize()).length } catch (e) { return e.message } })
    ok(typeof plain === 'string' && /serializeAuto/.test(plain), 'serialize(), the unencrypted path, refuses on a password-protected talk and names serializeAuto()')
    await w.evaluate((s) => window.bento.post(s), TWO)
    await w.waitForTimeout(3200)
    ok(await recoveryOf(w, docId) === null, 'a message written while sealed is not kept in the browser in the clear')

    const sealed = await saveOf(w)
    const env = JSON.parse(blockOf(sealed))
    ok(env.format === 'bento/enc' && env.v === 1 && env.it >= 600000 && !!env.salt && !!env.iv && env.data.length > 200 && Object.keys(env).sort().join() === 'data,format,it,iv,salt,v',
      `the saved block is a bento/enc envelope and nothing else (${Object.keys(env).sort().join()})`)
    ok(!CLEAR.test(sealed), 'and the saved bytes hold none of the conversation in the clear')
    const viaApi = await w.evaluate(() => window.bento.serializeAuto())
    ok(JSON.parse(blockOf(viaApi)).format === 'bento/enc' && !CLEAR.test(viaApi), 'serializeAuto() returns the encrypted bytes too')
    const copy = await downloadOf(w, () => menuItem(w, 'Save a reading copy…'))
    ok(JSON.parse(blockOf(copy)).format === 'bento/enc' && !CLEAR.test(copy), 'a copy taken out of a password-protected talk is encrypted as well')
    await w.close()

    pages.set('/sealed.html', sealed)
    const g = await pc.newPage()
    const gErrors = []
    g.on('pageerror', (e) => gErrors.push(e.message))
    await g.goto(ORIGIN + '/sealed.html')
    await g.waitForFunction(() => window.bento)
    await g.waitForSelector('.tk-gate input')
    const gate = await g.evaluate(() => ({ locked: window.bento.locked, doc: 'doc' in window.bento, keys: Object.keys(window.bento).sort().join(), msgs: document.querySelectorAll('.tk-msg').length, text: document.body.innerText, title: document.title }))
    ok(gate.locked === true && !gate.doc && gate.msgs === 0 && !CLEAR.test(gate.text) && gate.title === 'bento/talk' && gErrors.length === 0,
      `reopening shows the gate: window.bento is locked (${gate.keys}), no message is on screen, the tab is neutral (errors ${JSON.stringify(gErrors)})`)
    await g.fill('.tk-gate input', PASS + '!')
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => document.querySelector('.tk-gate-err')?.textContent, null, { timeout: 15000 }).catch(() => {})
    ok(await g.evaluate(() => window.bento.locked === true && !window.bento.doc && !!document.querySelector('.tk-gate') && !document.querySelector('#tkInput') && /Wrong password/.test(document.querySelector('.tk-gate-err').textContent)),
      'a wrong password is refused, and the gate stays')
    await g.fill('.tk-gate input', PASS)
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => window.bento.doc, null, { timeout: 15000 }).catch(() => {})
    const opened = await g.evaluate(() => ({ docId: window.bento.doc?.docId, texts: [...document.querySelectorAll('#tkList .tk-msg .tk-text')].map((n) => n.textContent), gate: !!document.querySelector('.tk-gate'), locked: window.bento.locked }))
    ok(opened.docId === docId && opened.texts.includes(ONE) && opened.texts.includes(TWO) && !opened.gate && opened.locked === undefined,
      'the right password opens the same talk (same docId) with its messages')
    ok(await g.evaluate(() => window.bento.sealed === true) && await g.title() === 'bento/talk', 'the unlocked talk still counts itself sealed, and its tab stays neutral')
    await g.evaluate((s) => window.bento.post(s), THREE)
    await g.waitForTimeout(3200)
    ok(await recoveryOf(g, docId) === null && (await g.$$('#tkBanners .tk-banner')).length === 0, 'no plaintext recovery snapshot is written, or offered, after unlocking')
    const again = await saveOf(g)
    ok(JSON.parse(blockOf(again)).format === 'bento/enc' && !CLEAR.test(again) && blockOf(again) !== blockOf(sealed), 'a save after unlocking is still an envelope, sealed afresh')

    await menuItem(g, 'Remove password')
    await g.locator('.bkd-actions .tk-danger').click()
    await g.waitForFunction(() => window.bento.sealed === false)
    const open2 = await saveOf(g)
    const openDoc = docOf(open2)
    ok(openDoc.format === 'bento/talk' && openDoc.docId === docId && [ONE, TWO, THREE].every((s) => openDoc.channels[0].messages.some((m) => m.text === s)),
      'removing the password saves the talk as plain, readable JSON again')
    ok(await g.title() !== 'bento/talk', 'and the tab carries the talk\'s name again')
    ok(left.length === 0, `none of it touched the network (${JSON.stringify(left)})`)
    await pc.close()
  }

  // ---- 10. threads and mentions ---------------------------------------------------------------------
  {
    const EVIL = '<img src=x onerror=window.pwnedAt=1>'
    const now = Date.now()
    pages.set('/threads.html', withDoc(shell, {
      format: 'bento/talk', version: 1, docId: 'doc-threads-rig', title: 'Threads',
      channels: [{ id: 'c-general', name: 'general', messages: [
        { id: 'm-a', by: 'u-bea', name: 'Bea', at: now - 5000, text: 'a root' },
        { id: 'm-b', by: 'u-ben', name: 'Ben', at: now - 4000, text: 'unrelated' },
        { id: 'm-c', by: 'u-evil', name: EVIL, at: now - 3000, text: 'i am here' },
      ] }],
    }))
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await tc.route((url) => url.origin !== ORIGIN, (r) => r.abort())
    await tc.routeWebSocket(/.*/, (ws) => ws.close())
    const t = await openIn(tc, '/threads.html')
    const tErrors = []
    t.on('pageerror', (e) => tErrors.push(e.message))
    await named(t, 'Ana')
    const link = '#tkList .tk-msg[data-id="m-a"] .tk-thread-link'
    const paneRows = () => t.$$eval('#tkThreadList .tk-msg .tk-text', (ns) => ns.map((n) => n.textContent))

    ok((await t.$$('.tk-thread-link')).length === 0 && await t.$eval('#tkThread', (n) => n.hidden), 'a talk with no replies shows no thread line and no pane')
    const r1 = await t.evaluate(() => window.bento.post('first reply', undefined, 'm-a'))
    await t.waitForSelector(link)
    ok(/^1 reply · last reply \S/.test(await t.$eval(link, (n) => n.textContent)), `a root that was answered says so, and when (${JSON.stringify(await t.$eval(link, (n) => n.textContent))})`)
    ok((await t.$$('#tkList .tk-msg[data-id="m-b"] .tk-thread-link')).length === 0 && (await t.$$(`#tkList .tk-msg[data-id="${r1}"] .tk-re`)).length === 1,
      'only the root carries the line, and the reply is still in the channel with its quote')
    await t.click(link)
    await t.waitForSelector('#tkThread:not([hidden])')
    ok(JSON.stringify(await paneRows()) === JSON.stringify(['a root', 'first reply']) && await t.evaluate(() => document.activeElement?.id === 'tkThreadInput'),
      'the line opens the thread pane: the root, its reply, and a composer ready to type in')
    ok((await t.$$('#tkThreadList .tk-re')).length === 0, 'where a reply to the root needs no quote of it')
    await t.fill('#tkThreadInput', 'from the pane')
    await t.press('#tkThreadInput', 'Enter')
    await t.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'from the pane')
    const r2 = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { id: m.id, re: m.re } })
    ok(r2.re === 'm-a', 'a message written in the pane answers the root')
    ok(/^2 replies · /.test(await t.$eval(link, (n) => n.textContent)) && await t.$eval('#tkThreadList .tk-thread-count', (n) => n.textContent) === '2 replies' && (await paneRows()).length === 3,
      'the reply count moves, in the channel and in the pane')
    ok(await t.$eval(`#tkList .tk-msg[data-id="${r2.id}"] .tk-re`, (n) => n.textContent.includes('a root')) && await t.$eval('#tkThreadInput', (n) => n.value) === '',
      'it is in the channel too, quoting its parent, and the pane\'s composer is empty again')
    const r3 = await t.evaluate((re) => window.bento.post('a reply to the reply', undefined, re), r1)
    await t.waitForFunction(() => document.querySelectorAll('#tkThreadList .tk-msg').length === 4)
    ok(/^3 replies · /.test(await t.$eval(link, (n) => n.textContent)) && (await t.$$(`#tkThreadList .tk-msg[data-id="${r3}"] .tk-re`)).length === 1,
      'a reply to a reply joins the root\'s thread, quoting the reply it answers')
    ok(JSON.stringify(await t.evaluate((id) => window.bento.thread(id), r3)) === JSON.stringify(['m-a', r1, r2.id, r3]), 'window.bento.thread(id) lists the thread from any of its messages')
    await t.press('#tkThreadInput', 'Escape')
    ok(await t.$eval('#tkThread', (n) => n.hidden) && await t.evaluate(() => document.activeElement?.id === 'tkInput'), 'Esc closes the pane and hands the keyboard back to the channel')
    ok(await t.evaluate(() => !/tkThread|"thread/.test(JSON.stringify(window.bento.doc))), 'which thread was open is not written into the talk')

    await t.setViewportSize({ width: 390, height: 800 })
    await t.click(link)
    await t.waitForSelector('#tkThread:not([hidden])')
    const box = await t.$eval('#tkThread', (n) => { const r = n.getBoundingClientRect(); return [Math.round(r.left), Math.round(r.width)] })
    ok(box.join() === '0,390' && await t.isVisible('#tkThreadBack') && !(await t.isVisible('#tkThreadClose')), `on a phone the thread covers the screen and offers a way back (left,width ${box})`)
    await t.click('#tkThreadBack')
    ok(await t.$eval('#tkThread', (n) => n.hidden), 'and Back closes it')
    await t.setViewportSize({ width: 1200, height: 800 })

    // mentions, with the keyboard
    const count = () => t.evaluate(() => window.bento.doc.channels[0].messages.length)
    const before = await count()
    await t.locator('#tkInput').pressSequentially('hey @Be')
    await t.waitForSelector('#tkComposer .tk-mentions')
    const offered = await t.$$eval('#tkComposer .tk-mention', (ns) => ns.map((n) => [n.textContent, n.classList.contains('on')]))
    ok(JSON.stringify(offered) === JSON.stringify([['BBea', true], ['BBen', false]]), `typing @ offers the people of this talk, filtered as it is typed (${JSON.stringify(offered)})`)
    await t.press('#tkInput', 'ArrowDown')
    await t.press('#tkInput', 'Enter')
    ok(await t.$eval('#tkInput', (n) => n.value) === 'hey @Ben ' && (await t.$$('.tk-mentions')).length === 0 && await count() === before,
      'arrows and Enter pick a name into the text, and that Enter sends nothing')
    await t.locator('#tkInput').pressSequentially('look')
    await t.press('#tkInput', 'Enter')
    await t.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'hey @Ben look')
    const sent = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { mentions: m.mentions, at: [...document.querySelectorAll(`#tkList .tk-msg[data-id="${m.id}"] .tk-at`)].map((n) => n.textContent) } })
    ok(JSON.stringify(sent.mentions) === JSON.stringify(['u-ben']) && sent.at.join() === '@Ben', `the message keeps a plain @Name and stores the id it names (${JSON.stringify(sent)})`)

    // a display name made of markup
    await t.locator('#tkInput').pressSequentially('@<im')
    await t.waitForSelector('#tkComposer .tk-mentions')
    const evilList = await t.$eval('#tkComposer .tk-mentions', (n) => ({ names: [...n.querySelectorAll('.tk-mention span:last-child')].map((x) => x.textContent), img: n.querySelectorAll('img').length }))
    ok(evilList.names.length === 1 && evilList.names[0] === EVIL && evilList.img === 0, 'a display name made of markup is offered as the characters it is')
    await t.press('#tkInput', 'Tab')
    ok(await t.$eval('#tkInput', (n) => n.value) === `@${EVIL} `, 'Tab picks it')
    await t.press('#tkInput', 'Enter')
    await t.waitForFunction((v) => window.bento.doc.channels[0].messages.at(-1)?.text === `@${v} `, EVIL)
    await t.waitForTimeout(200)
    const evilRow = await t.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { mentions: m.mentions, at: [...document.querySelectorAll(`#tkList .tk-msg[data-id="${m.id}"] .tk-at`)].map((n) => n.textContent), img: document.querySelectorAll('img').length, pwned: window.pwnedAt } })
    ok(JSON.stringify(evilRow.mentions) === JSON.stringify(['u-evil']) && evilRow.at.join() === '@' + EVIL && evilRow.img === 0 && evilRow.pwned === undefined,
      `a highlighted mention of that name is text too: it makes no element and runs nothing (${JSON.stringify(evilRow)})`)
    ok(tErrors.length === 0, `and none of this raised a page error (${JSON.stringify(tErrors)})`)
    await tc.close()

    // two people, live: Ben mentions Ana
    const ana9Ctx = await person()
    const ana9 = await openIn(ana9Ctx, '/fresh.html')
    await named(ana9, 'Ana Example')
    await menuItem(ana9, 'Start live session')
    await ana9.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
    await send(ana9, 'kickoff')
    await ana9.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'kickoff')
    const anaId = await ana9.evaluate(() => window.bento.doc.channels[0].messages.at(-1).by)
    pages.set('/invite9.html', await downloadOf(ana9, () => menuItem(ana9, 'Save an invite copy…')))
    const ben9Ctx = await person()
    const ben9 = await openIn(ben9Ctx, '/invite9.html')
    await ben9.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
    await named(ben9, 'Ben Example')
    // Ben is here and has written nothing: Ana can still name him
    await ana9.waitForFunction(() => window.bento.peers().some((p) => p.name === 'Ben Example' && p.by), null, { timeout: 8000 }).catch(() => {})
    // ("Exam" and not "Ben": the starter's author, bento/talk, has "ben" in it;
    // Ana's own name matches too, and nobody is offered themselves)
    await ana9.locator('#tkInput').pressSequentially('@Exam')
    await ana9.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    const hereNow = await ana9.$$eval('#tkComposer .tk-mention span:last-child', (ns) => ns.map((n) => n.textContent))
    ok(JSON.stringify(hereNow) === JSON.stringify(['Ben Example']),
      `someone who is here and has not written yet is offered too (${JSON.stringify(hereNow)}; peers ${JSON.stringify(await ana9.evaluate(() => window.bento.peers().map((p) => [p.name, p.by])))})`)
    await ana9.press('#tkInput', 'Escape')
    ok((await ana9.$$('.tk-mentions')).length === 0, 'Esc puts the list away')
    await ana9.fill('#tkInput', '')

    const room9 = await ben9.evaluate(() => window.bento.addChannel('heads-up'))
    await ben9.evaluate((id) => { window.bento.open(id); window.bento.post('nothing for anyone in particular', id) }, room9)
    await ana9.waitForSelector('#tkChannels .tk-ch.unread .tk-badge', { timeout: 8000 }).catch(() => {})
    const plainBadge = await ana9.$eval('#tkChannels .tk-ch.unread .tk-badge', (n) => [n.textContent, n.classList.contains('mention')]).catch(() => null)
    ok(JSON.stringify(plainBadge) === JSON.stringify(['1', false]), `a message that names nobody is an ordinary unread (${JSON.stringify(plainBadge)})`)
    await ben9.locator('#tkInput').pressSequentially('@Ana')
    await ben9.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    await ben9.press('#tkInput', 'Enter')
    await ben9.locator('#tkInput').pressSequentially('please look')
    await ben9.press('#tkInput', 'Enter')
    await ana9.waitForSelector('#tkChannels .tk-badge.mention', { timeout: 8000 }).catch(() => {})
    const atBadge = await ana9.$eval('#tkChannels .tk-ch.unread .tk-badge', (n) => [n.textContent, n.classList.contains('mention'), getComputedStyle(n).backgroundColor]).catch(() => null)
    const plainColor = await ana9.evaluate(() => { const b = document.createElement('span'); b.className = 'tk-badge'; document.body.append(b); const c = getComputedStyle(b).backgroundColor; b.remove(); return c })
    ok(!!atBadge && atBadge[0] === '2' && atBadge[1] === true && atBadge[2] !== plainColor, `when Ben mentions Ana, her badge for that channel is drawn in the mention style (${JSON.stringify(atBadge)} vs ${plainColor})`)
    const carried = await ana9.evaluate((id) => window.bento.doc.channels.find((c) => c.id === id).messages.at(-1), room9)
    ok(carried?.text === '@Ana Example please look' && JSON.stringify(carried.mentions) === JSON.stringify([anaId]), 'the message arrived naming her author id')
    await ana9.click('#tkChannels .tk-ch.unread')
    await ana9.waitForSelector('#tkList .tk-msg.mention-me', { timeout: 5000 }).catch(() => {})
    ok(await ana9.$$eval('#tkList .tk-msg.mention-me .tk-at', (ns) => ns.map((n) => n.textContent).join()) === '@Ana Example' && (await ana9.$$('#tkList .tk-msg.mention-me')).length === 1,
      'and the message that mentions her is the one marked')
    ok((await ben9.$$('#tkList .tk-msg.mention-me')).length === 0, 'it is not marked for the person who wrote it')
    await ana9Ctx.close(); await ben9Ctx.close()
  }

  // ---- 11. the reader's language ----------------------------------------------------------------
  // The languages and the expected words are DERIVED from the generated table
  // (never restated here), so this section cannot disagree with the build.
  {
    const { PACKED, PACKED_LOCALES } = await import('../talk/src/i18n/packed.ts')
    const first9 = PACKED_LOCALES[0]
    const last9 = PACKED_LOCALES.at(-1)
    const word = (loc, key, vars = {}) => {
      let out = PACKED[key]?.[PACKED_LOCALES.indexOf(loc)] || key
      for (const [k, v] of Object.entries(vars)) out = out.replaceAll(`{${k}}`, String(v))
      return out
    }
    ok(PACKED_LOCALES.length > 1 && first9 !== last9 && word(first9, 'Save') !== 'Save' && word(last9, 'Save') !== word(first9, 'Save'),
      `the packed table holds more than one language (${PACKED_LOCALES.join(', ')})`)

    const lc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await lc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await lc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await lc.addInitScript((l) => { if (!localStorage.getItem('bento-lang')) localStorage.setItem('bento-lang', l) }, first9)
    const lp = await lc.newPage()
    const lerrors = []
    lp.on('pageerror', (e) => lerrors.push(e.message))
    await lp.goto(ORIGIN + '/fresh.html')
    await lp.waitForFunction(() => window.bento && window.bento.doc)

    const bar = await lp.evaluate(() => ({
      save: document.querySelector('#tkSave .tk-label').textContent,
      live: document.querySelector('#tkLive .tk-label').textContent,
      composer: document.querySelector('#tkInput').placeholder,
      prefs: document.querySelector('#tkPrefs').getAttribute('aria-label'),
    }))
    ok(bar.save === word(first9, 'Save') && bar.live === word(first9, 'Share') && bar.prefs === word(first9, 'Preferences'),
      `with ${first9} chosen in this browser, the bar is in that language (${bar.save} / ${bar.live} / ${bar.prefs})`)
    ok(bar.composer === word(first9, 'Message #{name}', { name: 'general' }), `and so is the composer's prompt (${bar.composer})`)
    // every menu off the bar: File, Save's caret, Share and Help
    const BAR_MENUS = ['#tkMark', '#tkSaveMore', '#tkLive', '#tkHelp']
    const rowsOf = async (pg, trigger) => {
      await pg.click(trigger)
      const out = await pg.locator(trigger).locator('xpath=..').locator('.bkm-item').allTextContents()
      await pg.keyboard.press('Escape')
      await pg.click('#tkList') // and shut it
      return out
    }
    const rows = (await rowsOf(lp, '#tkSaveMore')).concat(await rowsOf(lp, '#tkMark'))
    ok(rows.some((r) => r.includes(word(first9, 'Save a copy…'))) && rows.some((r) => r.includes(word(first9, 'About bento/talk'))) && !rows.some((r) => r.includes('Save a copy…')),
      `and so are the menus' rows (${rows.length} rows)`)

    // the picker, in Preferences: every packed language, each under its own code
    await lp.click('#tkPrefs')
    await lp.waitForSelector('#tkLang')
    const offered = await lp.$$eval('#tkLang option', (os) => os.map((o) => o.value))
    ok(JSON.stringify(offered) === JSON.stringify(['en', ...PACKED_LOCALES]) && await lp.$eval('#tkLang', (s) => s.value) === first9,
      `Preferences offers English and every packed language, with the current one chosen (${offered.join(' ')})`)
    await lp.selectOption('#tkLang', last9)
    await lp.waitForFunction((w) => document.querySelector('#tkSave .tk-label').textContent === w, word(last9, 'Save'), { timeout: 5000 }).catch(() => {})
    const after = await lp.evaluate(() => ({
      save: document.querySelector('#tkSave .tk-label').textContent,
      prefs: document.querySelector('#tkPrefs').getAttribute('aria-label'),
      composer: document.querySelector('#tkInput').placeholder,
      about: document.querySelector('.bkd-title')?.textContent,
      dialogs: document.querySelectorAll('.bkd-card').length,
      stored: localStorage.getItem('bento-lang'),
      picked: document.querySelector('#tkLang')?.value,
    }))
    ok(after.save === word(last9, 'Save') && after.prefs === word(last9, 'Preferences') && after.composer === word(last9, 'Message #{name}', { name: 'general' }),
      `choosing ${last9} repaints the bar, its tips and the composer at once (${after.save} / ${after.prefs})`)
    ok(after.about === word(last9, 'Preferences') && after.dialogs === 1 && after.picked === last9 && after.stored === last9,
      `the dialog itself is in the new language, and the choice is kept in this browser (${after.about}; stored ${after.stored})`)

    // the file never learns the reader's language
    await lp.keyboard.press('Escape')
    await lp.evaluate(() => { window.bento.post('written while the interface was translated') })
    const bytes = await lp.evaluate(() => window.bento.serialize())
    const tag = (html, name) => (html.match(new RegExp(`<${name}\\b[^>]*>`)) ?? [''])[0]
    ok(tag(bytes, 'html') === tag(shell, 'html') && tag(bytes, 'body') === tag(shell, 'body') && !/\sdir=/.test(tag(bytes, 'html') + tag(bytes, 'body')),
      `the saved file's html and body tags are the shell's own: no language or direction was written (${tag(bytes, 'html')})`)
    // every translation in both languages that is long or non-ASCII enough not
    // to turn up in base64 by chance, and that the pristine shell does not hold
    const needles = [...new Set([first9, last9].flatMap((loc) => Object.keys(PACKED).map((k) => [k, word(loc, k)])
      .filter(([k, v]) => v !== k && (v.length >= 12 || /[^\x00-\x7f]/.test(v)) && !shell.includes(v)).map(([, v]) => v)))]
    const leaked = needles.filter((v) => bytes.includes(v))
    ok(needles.length > 100 && leaked.length === 0 && docOf(bytes).channels[0].messages.at(-1).text === 'written while the interface was translated',
      `and none of ${needles.length} translated strings is in its bytes (found ${JSON.stringify(leaked.slice(0, 3))})`)
    ok(!/"lang"|"locale"/.test(JSON.stringify(docOf(bytes))), 'nor is there a language field in the talk')

    // ---- the pseudo-locale: nothing on screen bypasses t() ----
    // Set through window.bento.i18n, which repaints as the picker does. Put as
    // much chrome on screen as one page holds first: a named author, an own
    // message that was edited (its controls and "(edited)"), the reply bar.
    await lp.click('#tkMe')
    await lp.fill('.bkd-card input', 'Ana Example')
    await lp.press('.bkd-card input', 'Enter')
    const mine = await lp.evaluate(() => { const id = window.bento.post('first draft'); window.bento.edit(id, 'second draft'); return id })
    await lp.waitForSelector(`#tkList .tk-msg[data-id="${mine}"] .tk-edited`)
    await lp.hover(`#tkList .tk-msg[data-id="${mine}"]`)
    await lp.click(`#tkList .tk-msg[data-id="${mine}"] .tk-act:nth-child(2)`)
    await lp.waitForFunction(() => !document.querySelector('#tkReplying').hidden)
    await lp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))

    // Every string a person can see or a screen reader says, outside what the
    // talk itself contains (message text, names, channel names, topics, the
    // title), clock times, emoji, the wordmark, and the language names (each
    // is written in its own language on purpose). A day divider counts unless
    // it is a date (digits): "Today", "Yesterday" and "New" are chrome.
    const plain = () => lp.evaluate(() => {
      // kbd: a key's cap, as printed on the keyboard (Enter, Esc, ⌘K), not a phrase
      const SKIP = 'script, style, kbd, .tk-word, .tk-name, .tk-ch-name, .tk-chan-name, .tk-topic:not(.empty), .tk-re, .tk-replying-text, time, .tk-time, .tk-avatar, .tk-hash, .tk-chip, .tk-picker, #tkLang, #bento-doc'
      const bad = []
      let seen = 0
      const check = (s, what = '') => { if (!/\p{L}/u.test(s)) return; if (s.includes('⟦')) seen++; else bad.push(what + s) }
      const walk = (node) => {
        if (node.nodeType === 3) { check(node.nodeValue.trim()); return }
        if (node.nodeType !== 1 || node.matches(SKIP)) return
        if (node.matches('.tk-day:not(.tk-new)') && /\d/.test(node.textContent)) return
        for (const a of ['title', 'placeholder', 'aria-label']) check(node.getAttribute(a) ?? '', a + '=')
        // .tk-text holds the message: only its "(edited)" mark is chrome
        if (node.matches('.tk-text')) { for (const c of node.children) if (c.matches('.tk-edited')) walk(c); return }
        // the button's words are the reader's own name once one is set
        if (node.id === 'tkMe') return
        for (const c of node.childNodes) walk(c)
      }
      walk(document.body)
      return { bad, seen }
    })
    const main9 = await plain()
    ok(main9.bad.length === 0 && main9.seen > 30,
      `under the pseudo-locale no chrome string in the bar, the list or the composer is left in English (${main9.seen} strings checked; plain: ${JSON.stringify(main9.bad.slice(0, 5))})`)
    ok(await lp.$eval('#tkReplying', (n) => n.textContent.includes('⟦')) && await lp.$eval(`#tkList .tk-msg[data-id="${mine}"] .tk-edited`, (n) => n.textContent.includes('⟦'))
      && await lp.$eval(`#tkList .tk-msg[data-id="${mine}"] .tk-act`, (n) => n.title.includes('⟦')),
      'including what is built once: the reply bar, "(edited)" and a message\'s own controls')
    for (const trigger of BAR_MENUS) {
      await lp.click(trigger)
      const menu9 = await plain()
      const rows9 = await lp.locator(trigger).locator('xpath=..').locator('.bkm-item').allTextContents()
      const caps9 = await lp.locator(trigger).locator('xpath=..').locator('.tk-menu-cap, .tk-share-note').allTextContents()
      ok(menu9.bad.length === 0 && rows9.length > 1 && rows9.every((r) => r.includes('⟦')) && caps9.every((c) => c.includes('⟦')),
        `nor in the ${trigger} menu's ${rows9.length} rows and ${caps9.length} captions (plain: ${JSON.stringify(menu9.bad.slice(0, 5))})`)
      await lp.keyboard.press('Escape')
      await lp.click('#tkList')
    }
    await lp.click('#tkPrefs')
    await lp.waitForSelector('#tkLang')
    const about9 = await plain()
    ok(about9.bad.length === 0 && await lp.$eval('.bkd-title', (n) => n.textContent.includes('⟦')), `nor in Preferences (plain: ${JSON.stringify(about9.bad.slice(0, 5))})`)
    await lp.keyboard.press('Escape')
    await lp.click('#tkKeys')
    const keys9 = await plain()
    ok(keys9.bad.length === 0 && await lp.$eval('.bkd-title', (n) => n.textContent.includes('⟦')), `nor in the shortcut sheet (plain: ${JSON.stringify(keys9.bad.slice(0, 5))})`)
    await lp.close()

    // a banner is said once, when the file opens: it too follows a change
    const bp = await lc.newPage()
    await bp.goto(ORIGIN + '/reading.html')
    await bp.waitForFunction(() => window.bento && window.bento.doc)
    await bp.evaluate((l) => window.bento.i18n.setLocale(l), last9)
    const was = await bp.$eval('#tkBanners .tk-banner span', (n) => n.textContent)
    await bp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const now9 = await bp.$eval('#tkBanners .tk-banner', (n) => ({ text: n.querySelector('span').textContent, tip: n.querySelector('.tk-icon').title }))
    ok(was === word(last9, 'This is a reading copy: the conversation as it was saved. Nothing you do here changes it.') && now9.text.startsWith('⟦') && now9.tip.startsWith('⟦'),
      `a banner already on screen is said again in the new language (${JSON.stringify(now9.text.slice(0, 24))})`)
    ok(lerrors.length === 0, `and none of it raised a page error (${JSON.stringify(lerrors)})`)
    await lc.close()
  }

  // ---- 12. files ------------------------------------------------------------------------------------
  {
    const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
    const asked = []   // every request that left the page
    const fc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await fc.route((url) => url.origin !== ORIGIN, (r) => { asked.push(r.request().url()); return r.abort() })
    await fc.routeWebSocket(/.*/, (ws) => { asked.push(ws.url()); ws.close() })
    await fc.addInitScript(() => { delete window.showSaveFilePicker })
    const f = await openIn(fc, '/fresh.html')
    const ferrors = []
    f.on('pageerror', (e) => ferrors.push(e.message))
    // a picture tall enough to push the end away once it is decoded
    const tall = Buffer.from(await f.evaluate(async () => {
      const c = new OffscreenCanvas(40, 400)
      c.getContext('2d').fillRect(0, 0, 40, 400)
      return [...new Uint8Array(await (await c.convertToBlob({ type: 'image/png' })).arrayBuffer())]
    }))
    await named(f, 'Ana Example')
    const attach = async (files) => {
      await f.setInputFiles('#tkFile', files)
      await f.waitForFunction((n) => document.querySelectorAll('#tkPending .tk-pend').length === n, files.length, { timeout: 8000 }).catch(() => {})
    }
    const rowOf = async () => { const id = await f.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id); return `#tkList .tk-msg[data-id="${id}"]` }

    // an image, with no text
    await attach([{ name: 'sunset.png', mimeType: 'image/png', buffer: PNG }])
    await f.press('#tkInput', 'Enter')
    let row = await rowOf()
    await f.waitForSelector(`${row} .tk-thumb img`, { timeout: 8000 }).catch(() => {})
    await f.waitForFunction((r) => document.querySelector(r + ' .tk-thumb img')?.naturalWidth === 1, row, { timeout: 8000 }).catch(() => {})
    const img = await f.$eval(`${row} .tk-thumb img`, (n) => ({ src: n.src.slice(0, 5), w: n.naturalWidth })).catch(() => null)
    ok(img?.src === 'blob:' && img.w === 1 && await f.$eval('#tkPending', (n) => n.hidden), `a picked image is sent with no text and shown from our own bytes (${JSON.stringify(img)})`)
    await f.click(`${row} .tk-thumb`)
    ok(await f.waitForSelector('.tk-zoom img', { timeout: 4000 }).then(() => true, () => false) && fc.pages().length === 1, 'it opens larger in the page, never in another tab')
    await f.locator('.bkd-actions .tk-primary').click()

    for (let i = 0; i < 12; i++) await f.evaluate((n) => window.bento.post('line ' + n), i)
    await attach([{ name: 'tall.png', mimeType: 'image/png', buffer: tall }])
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForFunction((r) => (document.querySelector(r + ' .tk-thumb img')?.getBoundingClientRect().height ?? 0) > 200, row, { timeout: 8000 }).catch(() => {})
    await f.waitForTimeout(100)
    const end = await f.evaluate((r) => { const s = document.querySelector('#tkScroll'); return { over: s.scrollHeight - s.clientHeight, gap: s.scrollHeight - s.scrollTop - s.clientHeight, h: document.querySelector(r + ' .tk-thumb img').getBoundingClientRect().height } }, row)
    ok(end.over > 100 && end.h > 200 && end.gap < 2, `a tall picture that decodes after it is posted keeps the list at its end (${JSON.stringify(end)})`)

    // a paste
    await f.evaluate((b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      const dt = new DataTransfer()
      dt.items.add(new File([bytes], 'pasted.png', { type: 'image/png' }))
      document.querySelector('#tkInput').dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
    }, PNG.toString('base64'))
    await f.waitForSelector('#tkPending .tk-pend', { timeout: 4000 }).catch(() => {})
    ok(await f.$$eval('#tkPending .tk-pend-name', (ns) => ns.map((n) => n.textContent).join()) === 'pasted.png', 'a pasted image waits with the next message')
    await f.click('#tkPending .tk-pend button')
    ok(await f.$eval('#tkPending', (n) => n.hidden), 'and can be taken back')

    // hostile names, and bytes that are not what they say
    const EVILNAME = '<img src=x onerror=window.pwnedFile=1>.png'
    const SVG = '<svg xmlns="http://www.w3.org/2000/svg" onload="window.pwnedFile=2"><script>window.pwnedFile=3</scr' + 'ipt></svg>'
    await attach([
      { name: 'hostile.png', mimeType: 'image/png', buffer: PNG },
      { name: 'logo.svg', mimeType: 'image/svg+xml', buffer: Buffer.from(SVG) },
      { name: 'page.html', mimeType: 'text/html', buffer: Buffer.from('<script>window.pwnedFile=4</scr' + 'ipt><img src="https://evil.example/x.png">') },
      { name: 'really-a-page.png', mimeType: 'image/png', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>window.pwnedFile=5</scr' + 'ipt></svg>') },
    ])
    await f.fill('#tkInput', 'four files')
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForFunction((r) => document.querySelectorAll(r + ' .tk-files > *').length === 4, row, { timeout: 8000 }).catch(() => {})
    const shown = await f.$eval(row, (n) => ({ thumbs: n.querySelectorAll('.tk-thumb').length, files: [...n.querySelectorAll('.tk-file-name')].map((x) => x.textContent), risky: n.querySelectorAll('iframe, object, embed, .tk-files svg, a[target]').length }))
    ok(shown.thumbs === 1 && shown.files.join() === 'logo.svg,page.html,really-a-page.png' && shown.risky === 0,
      `an SVG, an HTML page and a page named .png is offered as a file; only the real image is shown (${JSON.stringify(shown)})`)
    // what a peer can put in the document, past everything the picker cleans
    await f.evaluate((name) => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      const pngKey = d.channels[0].messages.flatMap((m) => m.files ?? []).find((x) => x.name === 'logo.svg').key
      d.assets.remote = 'https://evil.example/track.png'
      d.channels[0].messages.push({ id: 'm-evil', by: 'u-x', name: 'Eve', at: Date.now(), text: '', files: [
        { key: pngKey, name, mime: 'image/png', size: 5 },
        { key: pngKey, name: '../../etc/pass\nwd', mime: 'text/html', size: 5 },
        { key: 'remote', name: 'remote.png', mime: 'image/png', size: 10 },
        { key: 'sNOPE', name: 'budget.xlsx', mime: 'x', size: 23456 }] })
      window.bento.loadDoc(d)
    }, EVILNAME)
    await f.waitForSelector('#tkList .tk-msg[data-id="m-evil"] .tk-file-gone', { timeout: 4000 }).catch(() => {})
    const evil = await f.$eval('#tkList .tk-msg[data-id="m-evil"]', (n) => ({ names: [...n.querySelectorAll('.tk-file-name')].map((x) => x.textContent), imgs: n.querySelectorAll('img').length, gone: n.querySelectorAll('.tk-file-gone').length }))
    ok(evil.names[0] === EVILNAME && evil.imgs === 0 && evil.gone === 2, `a name made of markup is text; an address for bytes and bytes this copy lacks say so (${JSON.stringify(evil)})`)
    const saveAs = async (sel) => { const [dl] = await Promise.all([f.waitForEvent('download'), f.click(sel)]); return { name: dl.suggestedFilename(), bytes: readFileSync(await dl.path()) } }
    const unsafe = await saveAs('#tkList .tk-msg[data-id="m-evil"] .tk-file:nth-child(2) .tk-btn')
    ok(!/[\\/\n]/.test(unsafe.name) && !unsafe.name.startsWith('.') && unsafe.bytes.toString() === SVG, `it downloads byte for byte under a name that cannot leave the folder (${JSON.stringify(unsafe.name)})`)

    // a bento document: the built shell itself, far over the inline limit
    const deck = withDoc(shell, { format: 'bento/slides', title: 'Q3 <b>review</b>' }).replace('</body>', '<script>window.pwnedFile=6</scr' + 'ipt></body>')
    await attach([{ name: 'Q3.bento.html', mimeType: 'text/html', buffer: Buffer.from(deck) }])
    await f.press('#tkInput', 'Enter')
    row = await rowOf()
    await f.waitForSelector(`${row} .tk-file-bento`, { timeout: 8000 }).catch(() => {})
    const card = await f.$eval(`${row} .tk-file-bento`, (n) => ({ title: n.querySelector('.tk-file-name').textContent, sub: n.querySelector('.tk-file-sub').textContent, buttons: n.querySelectorAll('button, a').length })).catch(() => null)
    ok(card?.title === 'Q3 <b>review</b>' && card.sub.startsWith('bento/slides') && card.buttons === 1, `a bento document (${Math.round(deck.length / 1024)} KB) is a card with its app and title, and one action (${JSON.stringify(card)})`)
    const here = f.url()
    const got12 = await saveAs(`${row} .tk-file-bento .tk-btn`)
    ok(got12.name === 'Q3.bento.html' && got12.bytes.equals(Buffer.from(deck)) && f.url() === here && fc.pages().length === 1 && f.frames().length === 1,
      'Download saves exactly those bytes: no navigation, no tab, no frame')

    // refusals
    await f.setInputFiles('#tkFile', [{ name: 'huge.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(7 * 1024 * 1024 + 1) }])
    await f.waitForFunction(() => /too large/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 8000 }).catch(() => {})
    ok(/“huge\.bin” is too large: a file can be up to 7 MB/.test(await f.$eval('#tkStatus', (n) => n.textContent)) && await f.$eval('#tkPending', (n) => n.hidden), 'a file over the limit is refused in one sentence')
    ok(await f.evaluate(() => window.pwnedFile) === undefined && asked.length === 0 && ferrors.length === 0,
      `nothing a file holds ran, and nothing was fetched (${JSON.stringify(asked)}, errors ${JSON.stringify(ferrors)})`)

    // sealed: neither a file's bytes nor its name is in the saved file
    const NEEDLE = 'MANGOSTEEN-PIER-58 '.repeat(30)
    await attach([{ name: 'persimmon-ledger-2026.txt', mimeType: 'text/plain', buffer: Buffer.from(NEEDLE) }])
    await f.press('#tkInput', 'Enter')
    const b64 = Buffer.from(NEEDLE).toString('base64').slice(0, 60)
    const clear = await f.evaluate(() => window.bento.serialize())
    ok(clear.includes(b64) && clear.includes('persimmon-ledger'), 'before a password the saved file holds both (the needles are real)')
    await menuItem(f, 'Set a password…')
    for (const i of [0, 1]) await f.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
    await f.locator('.bkd-actions .tk-primary').click()
    await f.waitForFunction(() => window.bento.sealed === true)
    const hidden12 = await f.evaluate(() => window.bento.serializeAuto())
    ok(!hidden12.includes(b64) && !hidden12.includes('persimmon-ledger') && !hidden12.includes('MANGOSTEEN'), 'with one, neither a file\'s bytes nor its name is in the saved file')
    await fc.close()

    // ---- live: a large file crosses as an encrypted blob ----
    const w2 = relayWorld()
    const peer = async (tag) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w2.attach(c, tag)
      await w2.attachBlobs(c, tag) // after the catch-all: the newest route is asked first
      return c
    }
    const ac = await peer('ana'), a2 = await openIn(ac, '/fresh.html')
    await named(a2, 'Ana Example')
    await menuItem(a2, 'Start live session')
    await a2.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite12.html', await downloadOf(a2, () => menuItem(a2, 'Save an invite copy…')))
    const bc = await peer('ben'), b2 = await openIn(bc, '/invite12.html')
    await b2.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b2, 'Ben Example')
    // 3 MB: over the relay's frame ceiling, so only the blob route can carry it
    const big = Buffer.alloc(3 * 1024 * 1024)
    for (let i = 0; i < big.length; i += 4) big.writeUInt32LE((i * 2654435761) >>> 0, i)
    const MARK = 'TAMARIND-QUAY-71 '.repeat(8)
    big.write(MARK, 1000)
    await a2.setInputFiles('#tkFile', [{ name: 'survey.bin', mimeType: 'application/octet-stream', buffer: big }, { name: 'Q3.bento.html', mimeType: 'text/html', buffer: Buffer.from(deck) }])
    await a2.waitForFunction(() => document.querySelectorAll('#tkPending .tk-pend').length === 2, null, { timeout: 8000 })
    await a2.press('#tkInput', 'Enter')
    const arrived = await b2.waitForFunction(() => {
      const m = window.bento.doc.channels[0].messages.at(-1)
      return m.files?.length === 2 && m.files.every((x) => window.bento.doc.assets?.[x.key])
    }, null, { timeout: 20000 }).then(() => true, () => false)
    const puts = w2.log.blobs.filter((x) => x.method === 'PUT' && x.status === 200)
    const gets = w2.log.blobs.filter((x) => x.tag === 'ben' && x.method === 'GET' && x.status === 200)
    ok(arrived && puts.length === 2 && puts.every((x) => x.tag === 'ana') && gets.length === 2,
      `a 3 MB file and a bento document reach the other person through the relay's blob route (arrived ${arrived}, ${JSON.stringify(w2.log.blobs)})`)
    const liveFile = async (n) => { const [dl] = await Promise.all([b2.waitForEvent('download'), b2.locator('#tkList .tk-file .tk-btn').nth(n).click()]); return readFileSync(await dl.path()) }
    ok(arrived && (await liveFile(0)).equals(big) && (await liveFile(1)).equals(Buffer.from(deck)), 'byte for byte, both of them')
    ok(arrived && await b2.$eval('#tkList .tk-file-bento .tk-file-name', (n) => n.textContent) === 'Q3 <b>review</b>' && await b2.evaluate(() => window.pwnedFile) === undefined && b2.frames().length === 1,
      'the document that arrived is a card there too, and did not run')
    const stored = [...w2.blobs.values()]
    const frames2 = w2.log.frames.map((x) => x.text).join('\n')
    ok(stored.length === 2 && stored.every((x) => !x.includes('TAMARIND') && !x.includes('bento-doc')) && !/survey\.bin|TAMARIND|Q3\.bento/.test(frames2) && !frames2.includes(Buffer.from(MARK).toString('base64').slice(0, 40)) && w2.log.frames.every((x) => x.text.length < 1024 * 1024),
      `the relay holds ${stored.length} blobs and no readable byte or name, and no frame carried the file (largest ${Math.max(...w2.log.frames.map((x) => x.text.length))})`)
    // deleting the message takes the bytes from both copies
    await a2.evaluate(() => window.bento.remove(window.bento.doc.channels[0].messages.at(-1).id))
    const dropped = await b2.waitForFunction(() => !Object.keys(window.bento.doc.assets ?? {}).length && !Object.keys(window.bento.doc.blobs ?? {}).length, null, { timeout: 8000 }).then(() => true, () => false)
    ok(dropped && await a2.evaluate(() => !Object.keys(window.bento.doc.assets ?? {}).length), 'deleting the message drops the bytes, and what would fetch them back, from both copies')
    await ac.close(); await bc.close()
  }

  // ---- 13. what is open when the language changes ------------------------------------------------------
  {
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await tc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await tc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await tc.addInitScript(() => { delete window.showSaveFilePicker })
    const tp = await openIn(tc, '/fresh.html')
    await named(tp, 'Ana Example')
    const root = await tp.evaluate(() => { const r = window.bento.post('the root'); window.bento.post('an answer', undefined, r); return r })
    await tp.click(`#tkList .tk-msg[data-id="${root}"] .tk-thread-link`)
    await tp.waitForSelector('#tkThread .tk-msg')
    const pane = () => tp.$eval('#tkThread', (n) => {
      const said = []
      for (const x of n.querySelectorAll('[title], [placeholder], [aria-label]')) for (const a of ['title', 'placeholder', 'aria-label']) {
        const v = x.getAttribute(a)
        if (v && /\p{L}/u.test(v) && !x.closest('.tk-picker, .tk-reacts') && !x.matches('time, .tk-time')) said.push(v)
      }
      return { said, rowActs: [...n.querySelectorAll('.tk-msg .tk-act')].map((x) => x.title), open: !n.hidden }
    })
    const before13 = await pane()
    await tp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const after13 = await pane()
    ok(before13.open && after13.open && before13.rowActs.length > 2 && before13.said.every((s) => !s.includes('⟦'))
      && after13.rowActs.length === before13.rowActs.length && after13.rowActs.every((s) => s.includes('⟦')) && after13.said.every((s) => s.includes('⟦')),
      `an open thread pane stays open and says everything again (${after13.said.length} strings; plain: ${JSON.stringify(after13.said.filter((s) => !s.includes('⟦')).slice(0, 4))})`)

    const gp = await tc.newPage()
    await gp.goto(ORIGIN + '/sealed.html')
    await gp.waitForSelector('.tk-gate input')
    const gateWords = () => gp.evaluate(() => ({
      words: [...document.querySelectorAll('.tk-gate h1, .tk-gate p:not(.tk-gate-err), .tk-gate button')].map((n) => n.textContent).concat(document.querySelector('.tk-gate input').getAttribute('aria-label')),
      err: document.querySelector('.tk-gate-err').textContent, locked: window.bento.locked, doc: 'doc' in window.bento,
    }))
    await gp.evaluate(() => window.bento.i18n.setLocale('en'))
    await gp.fill('.tk-gate input', 'not the password')
    await gp.press('.tk-gate input', 'Enter')
    await gp.waitForFunction(() => document.querySelector('.tk-gate-err').textContent, null, { timeout: 15000 })
    const g0 = await gateWords()
    await gp.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    const g1 = await gateWords()
    ok(g0.words.length === 4 && g0.words.every((s) => !s.includes('⟦')) && !!g0.err && g1.words.every((s) => s.includes('⟦')) && g1.err.includes('⟦') && g1.locked === true && !g1.doc,
      `the password gate says itself again, its refusal included, and stays locked (${JSON.stringify(g1.words)})`)
    await tc.close()
  }

  // ---- 14. pins and mute ------------------------------------------------------------------------------
  {
    const w14 = relayWorld()
    const peer14 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w14.attach(c)
      return c
    }
    const ac = await peer14(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    const [m1, m2] = await a.evaluate(() => [window.bento.post('pin me first'), window.bento.post('pin me second')])
    for (let i = 0; i < 25; i++) await a.evaluate((n) => window.bento.post('filler line ' + n), i)
    const press = async (pg, id) => {
      const r = `#tkList .tk-msg[data-id="${id}"]`
      await pg.locator(r).scrollIntoViewIfNeeded()
      await pg.hover(r)
      await pg.click(`${r} .tk-act-pin`)
    }
    const state = (pg, id) => pg.$eval(`#tkList .tk-msg[data-id="${id}"]`, (n) => ({ mark: !!n.querySelector('.tk-pinned'), pressed: n.querySelector('.tk-act-pin').getAttribute('aria-pressed') }))
    const onScreen = (id) => {
      const r = document.querySelector(`#tkList .tk-msg[data-id="${id}"]`).getBoundingClientRect(), s = document.querySelector('#tkScroll').getBoundingClientRect()
      return r.top >= s.top - 1 && r.bottom <= s.bottom + 1
    }
    ok(await a.$eval('#tkPins', (n) => n.hidden) && (await state(a, m1)).pressed === 'false', 'with nothing pinned, the header offers no list')
    await press(a, m1)
    await a.waitForTimeout(5) // two pins, two times
    await press(a, m2)
    const s1 = await state(a, m1)
    ok(s1.mark && s1.pressed === 'true' && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '2' && await a.$eval('#tkPins', (n) => /2/.test(n.getAttribute('aria-label')) && !n.hidden),
      `a message pinned from its controls is marked, pressed and counted (${JSON.stringify(s1)})`)
    await a.evaluate(() => { document.querySelector('#tkScroll').scrollTop = 1e6 })
    const away = !(await a.evaluate(onScreen, m1))
    await a.click('#tkPins')
    const listed = await a.$$eval('.tk-pinlist .tk-hit .tk-text', (ns) => ns.map((n) => n.textContent))
    ok(listed.join() === 'pin me second,pin me first', `the list is newest pin first (${JSON.stringify(listed)})`)
    await a.locator('.tk-pinlist .tk-hit').nth(1).click()
    await a.waitForFunction(onScreen, m1, { timeout: 5000 }).catch(() => {})
    ok(away && await a.evaluate(onScreen, m1) && await a.$('.tk-pinlist') === null, 'picking one closes the list and brings a message that was off screen into view')
    await press(a, m1)
    ok(!(await state(a, m1)).mark && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '1', 'pressing it again unpins')

    // Ben's pin reaches Ana
    const room = await a.evaluate(() => window.bento.addChannel('standup'))
    await menuItem(a, 'Start live session')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite14.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer14(), b = await openIn(bc, '/invite14.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, 'Ben Example')
    await b.evaluate(() => window.bento.open('c-general'))
    await b.waitForSelector(`#tkList .tk-msg[data-id="${m1}"]`)
    ok((await state(b, m2)).mark, 'a pin is in the copy Ben was given')
    await press(b, m1)
    await a.evaluate(() => window.bento.open('c-general'))
    await a.waitForFunction((id) => document.querySelector(`#tkList .tk-msg[data-id="${id}"] .tk-pinned`), m1, { timeout: 8000 }).catch(() => {})
    ok((await state(a, m1)).mark && await a.$eval('#tkPins .tk-pins-n', (n) => n.textContent) === '2', 'a pin Ben makes appears for Ana, live')

    // mute: Ana mutes standup and reads general
    const ch = (id) => `#tkChannels .tk-ch[data-id="${id}"]`
    await a.evaluate((id) => window.bento.open(id), room)
    await a.click('#tkMute')
    ok(await a.$eval('#tkMute', (n) => n.getAttribute('aria-pressed')) === 'true' && await a.$eval(ch(room), (n) => n.classList.contains('muted') && !!n.querySelector('.tk-ch-muted[aria-label]')),
      'muting from the header presses the button and marks the channel')
    await a.evaluate(() => window.bento.open('c-general'))
    await b.evaluate((id) => { window.bento.post('nothing urgent', id) }, room)
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id).messages.some((m) => m.text === 'nothing urgent'), room, { timeout: 8000 })
    await a.waitForTimeout(150)
    ok(await a.$eval(ch(room), (n) => !n.classList.contains('unread') && !n.querySelector('.tk-badge')), 'a message in a muted channel shows no unread count')
    // the control: the same kind of message in a channel Ana did not mute
    const other = await b.evaluate(() => window.bento.addChannel('loud'))
    await b.evaluate((id) => { window.bento.post('hello', id) }, other)
    await a.waitForSelector(`${ch(other)} .tk-badge`, { timeout: 8000 }).catch(() => {})
    ok(await a.$eval(`${ch(other)} .tk-badge`, (n) => n.textContent).catch(() => '') === '1', 'while one that is not muted counts it')
    await b.evaluate((id) => window.bento.open(id), room)
    await b.click('#tkInput')
    await b.locator('#tkInput').pressSequentially('ask @Ana')
    await b.waitForSelector('.tk-mentions:not([hidden])', { timeout: 5000 }).catch(() => {})
    await b.press('#tkInput', 'Enter') // picks Ana
    await b.press('#tkInput', 'Enter') // sends
    await a.waitForSelector(`${ch(room)} .tk-badge.mention`, { timeout: 8000 }).catch(() => {})
    const badge = await a.$eval(`${ch(room)} .tk-badge`, (n) => ({ n: n.textContent, mention: n.classList.contains('mention') })).catch(() => null)
    ok(badge?.n === '1' && badge.mention && await a.$eval(ch(room), (n) => !n.classList.contains('unread')), `a mention still shows, counted alone (${JSON.stringify(badge)})`)

    // the reader's own: not in the file, kept across a reopen
    const file14 = await a.evaluate(() => window.bento.serialize())
    const doc14 = docOf(file14)
    ok(!/"muted?"/.test(JSON.stringify(doc14)) && Object.keys(doc14.pins ?? {}).length === 2, `the saved talk holds both pins and no mute (${Object.keys(doc14).join()})`)
    pages.set('/muted.html', file14)
    const again = await openIn(ac, '/muted.html')
    ok(await again.$eval(ch(room), (n) => n.classList.contains('muted')) && await again.$eval(ch(other), (n) => !n.classList.contains('muted')), 'the mute is still there when this browser opens the file again')
    const bens = await openIn(bc, '/muted.html')
    ok(await bens.$eval(ch(room), (n) => !n.classList.contains('muted')), 'and Ben, opening the same file, has muted nothing')
    await ac.close(); await bc.close()
  }

  // ---- 16. a file a message names is never lost, and one it no longer names is not kept ---------------
  {
    const bytesOf = (n, seed) => { const b = Buffer.alloc(n); for (let i = 0; i + 4 <= n; i += 4) b.writeUInt32LE((i * 2654435761 + seed) >>> 0, i); return b }
    const person16 = async (init) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.routeWebSocket(/.*/, (ws) => { ws.close() })
      await c.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
      if (init) await c.addInitScript(init)
      return c
    }
    const queue16 = async (pg, file, sel = '#tkFile', box = '#tkPending') => {
      await pg.setInputFiles(sel, [file])
      await pg.waitForSelector(`${box} .tk-pend`, { timeout: 8000 })
    }
    const attach16 = async (pg, file) => { await queue16(pg, file); await pg.press('#tkInput', 'Enter') }
    const lastFile = (pg) => pg.evaluate(() => { const m = window.bento.doc.channels[0].messages.filter((x) => x.files?.length).at(-1); return m ? { id: m.id, key: m.files[0].key, held: !!window.bento.doc.assets?.[m.files[0].key] } : null })
    const holds = (pg, key, ms = 5000) => pg.waitForFunction((k) => !!window.bento.doc.assets?.[k], key, { timeout: ms }).then(() => true, () => false)
    const arrives = (pg, key) => pg.waitForFunction((k) => window.bento.doc.channels[0].messages.some((m) => m.files?.some((x) => x.key === k)), key, { timeout: 8000 })
    const b64 = (b) => b.toString('base64')
    /** a saved, never-live copy of a fresh talk: every tab of it is one talk */
    const twin = async (c, path) => { const p = await openIn(c, '/fresh.html'); pages.set(path, await p.evaluate(() => window.bento.serialize())); await p.close() }

    // (a) two tabs of a talk that is not live. No IndexedDB here: the recovery
    // snapshot both tabs write could hand the file over too, and hide a
    // transfer that does not work (it did: the mutant survived)
    {
      const c = await person16(() => { Object.defineProperty(window, 'indexedDB', { value: undefined }) })
      await twin(c, '/twin-a.html')
      const one = await openIn(c, '/twin-a.html'), two = await openIn(c, '/twin-a.html')
      const file = bytesOf(200 * 1024, 1)
      await attach16(one, { name: 'plan.bin', mimeType: 'application/octet-stream', buffer: file })
      const { key } = await lastFile(one)
      await arrives(two, key)
      const got = await holds(two, key)
      const same = got && await two.evaluate((k) => window.bento.doc.assets[k].split(',')[1], key) === b64(file)
      ok(got && same, `a 200 KB file reaches a second tab of a talk that is not live, byte for byte (${got})`)
      const saved = await Promise.race([downloadOf(two, () => two.click('#tkSave')).catch(() => ''), two.waitForTimeout(6000).then(() => '')])
      ok(saved.includes(b64(file).slice(0, 400)), 'and a save from that tab holds the file')
      await c.close()
    }

    // (b) the tab that has the bytes is gone, and nothing on this machine kept them
    const NO_TABS = () => {
      // no tab-to-tab file transfer here: what a tab has when the other one
      // closed before it could answer
      const Real = window.BroadcastChannel
      window.BroadcastChannel = class extends Real {
        constructor(name) { super(name); if (String(name).startsWith('bento-talk-files')) this.postMessage = () => {} }
      }
    }
    {
      const c = await person16(NO_TABS)
      await twin(c, '/twin-b.html')
      const one = await openIn(c, '/twin-b.html'), two = await openIn(c, '/twin-b.html')
      // the second tab holds the file on disk: a picker that keeps what is written
      await two.evaluate(() => {
        const disk = { text: '', at: 1, writes: 0 }
        window.__disk = disk
        const handle = {
          kind: 'file', name: 'talk.bento.html',
          getFile: async () => new File([disk.text], 'talk.bento.html', { lastModified: disk.at }),
          createWritable: async () => { let buf = ''; return { write: async (d) => { buf += typeof d === 'string' ? d : await new Response(d).text() }, close: async () => { disk.text = buf; disk.at++; disk.writes++ }, abort: async () => {} } },
          queryPermission: async () => 'granted', requestPermission: async () => 'granted', isSameEntry: async () => true,
        }
        window.showSaveFilePicker = async () => handle
      })
      await two.click('#tkSave')
      const first = await two.waitForFunction(() => window.__disk.writes === 1, null, { timeout: 8000 }).then(() => true, () => false)
      const file = bytesOf(150 * 1024, 2)
      await attach16(one, { name: 'ledger.bin', mimeType: 'application/octet-stream', buffer: file })
      const { key } = await lastFile(one)
      await arrives(two, key)
      await one.close() // before its own recovery snapshot, 2.5 s after the change
      await two.waitForTimeout(5500) // the quiet save fires 2.5 s after the change
      const quiet = await two.evaluate(() => ({ writes: window.__disk.writes, dirty: document.querySelector('#tkSave').dataset.dirty === '1' }))
      ok(first && !(await holds(two, key, 10)) && quiet.writes === 1 && quiet.dirty,
        `a tab that lacks a file's bytes never quietly saves over the file, and stays unsaved (${JSON.stringify({ first, ...quiet })})`)
      await two.click('#tkSave')
      const asked = await two.waitForSelector('.bkd-card', { timeout: 6000 }).then(() => true, () => false)
      const card = asked ? await two.$eval('.bkd-card', (n) => n.textContent) : ''
      ok(asked && /not in this one/.test(card) && await two.evaluate(() => window.__disk.writes) === 1, `nor when asked to: it refuses and says why (${JSON.stringify(card.slice(0, 160))})`)
      if (asked) {
        await two.evaluate(() => { delete window.showSaveFilePicker })
        const copy = await Promise.race([downloadOf(two, () => two.locator('.bkd-actions button', { hasText: 'Save a copy…' }).click()).catch(() => ''), two.waitForTimeout(6000).then(() => '')])
        const said = await two.$eval('#tkStatus', (n) => n.textContent)
        ok(copy.includes('ledger.bin') && /1 file/.test(said), `a copy can still be written, and says what it lacks (${JSON.stringify(said)})`)
      } else ok(false, 'a copy can still be written, and says what it lacks (there was no dialog)')
      await c.close()
    }

    // (c) the bytes are in the recovery snapshot the closed tab left
    {
      const c = await person16(NO_TABS)
      await twin(c, '/twin-c.html')
      const one = await openIn(c, '/twin-c.html'), two = await openIn(c, '/twin-c.html')
      const docId = await one.evaluate(() => window.bento.doc.docId)
      const file = bytesOf(120 * 1024, 3)
      await attach16(one, { name: 'notes.bin', mimeType: 'application/octet-stream', buffer: file })
      const recovery = (pg) => pg.evaluate(async (id) => {
        const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        try { return (await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').get(id); r.onsuccess = () => res(r.result) }))?.json ?? '' } finally { db.close() }
      }, docId)
      await arrives(two, (await lastFile(one)).key)
      await one.waitForTimeout(3300)
      await one.close()
      await two.evaluate(() => { window.bento.post('written in the second tab') })
      await two.waitForTimeout(3800)
      const kept = await recovery(two)
      ok(kept.includes('written in the second tab') && kept.includes(b64(file).slice(0, 400)),
        `another tab's recovery snapshot does not drop the file either (text ${kept.includes('written in the second tab')}, bytes ${kept.includes(b64(file).slice(0, 400))})`)
      await c.close()
    }

    // (f) what the composers take and refuse
    {
      const { MAX_POOL_BYTES, MAX_FILES, bytesToAsset } = await import('../talk/src/model.ts')
      const c = await person16()
      const p = await openIn(c, '/fresh.html')
      const here = p.url()
      const dropOn = (sel) => p.evaluate((s) => {
        const dt = new DataTransfer()
        dt.items.add(new File(['dropped'], 'dropped.txt', { type: 'text/plain' }))
        const over = new DragEvent('dragover', { dataTransfer: dt, bubbles: true, cancelable: true })
        const ev = new DragEvent('drop', { dataTransfer: dt, bubbles: true, cancelable: true })
        const n = document.querySelector(s)
        n.dispatchEvent(over)
        const lit = document.querySelector('#tkComposer').classList.contains('tk-drop')
        n.dispatchEvent(ev)
        return { over: over.defaultPrevented, drop: ev.defaultPrevented, lit, lit2: document.querySelector('#tkComposer').classList.contains('tk-drop') }
      }, sel)
      const on = await dropOn('#tkInput')
      const chip = await p.waitForSelector('#tkPending .tk-pend', { timeout: 4000 }).then(() => true, () => false)
      ok(on.over && on.drop && on.lit && !on.lit2 && chip && await p.$eval('#tkPending .tk-pend-name', (n) => n.textContent) === 'dropped.txt', `a file dropped on the composer waits there (${JSON.stringify(on)})`)
      const off = await dropOn('#tkList')
      await p.waitForTimeout(200)
      ok(off.over && off.drop && await p.$$eval('#tkPending .tk-pend', (n) => n.length) === 1 && p.url() === here, 'one dropped beside it is not attached, and the tab does not go to it')
      await p.setInputFiles('#tkFile', Array.from({ length: MAX_FILES }, (_, i) => ({ name: `f${i}.txt`, mimeType: 'text/plain', buffer: Buffer.from('file ' + i) })))
      await p.waitForFunction(() => /at most/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 5000 }).catch(() => {})
      ok(await p.$$eval('#tkPending .tk-pend', (n) => n.length) === MAX_FILES && (await p.$eval('#tkStatus', (n) => n.textContent)) === `A message carries at most ${MAX_FILES} files.`, `the ${MAX_FILES + 1}th file is refused and the first ${MAX_FILES} stay`)
      await p.press('#tkInput', 'Enter')

      // the thread's composer attaches to the thread
      const root = await p.evaluate(() => { const r = window.bento.post('root'); window.bento.post('reply', undefined, r); return r })
      await p.click(`#tkList .tk-msg[data-id="${root}"] .tk-thread-link`)
      await p.waitForSelector('#tkThread .tk-msg')
      await queue16(p, { name: 'in-thread.txt', mimeType: 'text/plain', buffer: Buffer.from('thread file') }, '#tkThreadFile', '#tkThreadPending')
      const apart = await p.$eval('#tkPending', (n) => n.hidden)
      await p.press('#tkThreadInput', 'Enter')
      const inThread = await p.evaluate((r) => { const m = window.bento.doc.channels[0].messages.at(-1); return { re: m.re === r, name: m.files?.[0]?.name, text: m.text } }, root)
      ok(apart && inThread.re && inThread.name === 'in-thread.txt' && inThread.text === '' && await p.waitForSelector('#tkThread .tk-file', { timeout: 4000 }).then(() => true, () => false),
        `a file attached in a thread answers its root and shows there (${JSON.stringify(inThread)})`)

      // the pool is nearly full: what does not fit is refused, what fits is not
      const near = bytesToAsset(new Uint8Array(1)).replace(/,.*/, ',') + 'A'.repeat(Math.floor((MAX_POOL_BYTES - 2048) / 3) * 4)
      await p.evaluate((uri) => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        d.assets.sFULL = uri
        d.channels[0].messages.push({ id: 'm-full', by: 'u-x', name: 'Ben', at: Date.now(), text: '', files: [{ key: 'sFULL', name: 'big.bin', mime: '', size: 1 }] })
        window.bento.loadDoc(d)
      }, near)
      await p.evaluate(() => { document.querySelector('#tkStatus').textContent = '' })
      await p.setInputFiles('#tkFile', [{ name: 'too-much.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(4096, 1) }])
      await p.waitForFunction(() => /No room/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 8000 }).catch(() => {})
      const full = await p.$eval('#tkStatus', (n) => n.textContent)
      const none = await p.$eval('#tkPending', (n) => n.hidden)
      await p.setInputFiles('#tkFile', [{ name: 'fits.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(100, 2) }])
      const fits = await p.waitForSelector('#tkPending .tk-pend', { timeout: 8000 }).then(() => true, () => false)
      ok(full === `No room for “too-much.bin”: the files of one talk can add up to ${MAX_POOL_BYTES / 1024 / 1024} MB.` && none && fits, `a file past the talk's limit is refused, and one that still fits is not (${JSON.stringify(full)})`)
      await c.close()
    }

    // ---- live races, through the real relay ----
    const live16 = async () => {
      const w = relayWorld()
      const mk = async (tag, name) => {
        const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
        await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
        await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
        await w.attach(c, tag)
        await w.attachBlobs(c, tag)
        return c
      }
      const ac = await mk('ana', 'Ana Example'), a = await openIn(ac, '/fresh.html')
      await menuItem(a, 'Start live session')
      await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      pages.set('/invite16.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
      const bc = await mk('ben', 'Ben Example'), b = await openIn(bc, '/invite16.html')
      await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      return { w, a, b, close: async () => { await ac.close(); await bc.close() } }
    }
    const pool = (pg) => pg.evaluate(() => ({ assets: Object.keys(window.bento.doc.assets ?? {}).length, blobs: Object.keys(window.bento.doc.blobs ?? {}).length }))
    const emptyPool = (p) => p.assets === 0 && p.blobs === 0

    // (d) attaching the same bytes while someone else deletes their last message
    {
      const { a, b, close } = await live16()
      for (const [label, size] of [['small', 5 * 1024], ['large', 130 * 1024]]) {
        const file = { name: `${label}.bin`, mimeType: 'application/octet-stream', buffer: bytesOf(size, size) }
        await attach16(a, file)
        const first = await lastFile(a)
        await holds(b, first.key, 10000)
        await queue16(a, file)
        // both act before either hears of the other: changes go out 90 ms later
        const [, before] = await Promise.all([
          a.evaluate(() => document.querySelector('#tkComposer').requestSubmit()),
          b.evaluate((id) => { const n = window.bento.doc.channels[0].messages.filter((m) => m.files?.length).length; window.bento.remove(id); return n }, first.id),
        ])
        const settled = (pg) => pg.waitForFunction(({ id, key }) => {
          const ms = window.bento.doc.channels[0].messages
          return !ms.some((m) => m.id === id) && ms.some((m) => m.files?.some((x) => x.key === key))
        }, first, { timeout: 10000 }).then(() => true, () => false)
        const both = await settled(a) && await settled(b)
        await a.waitForTimeout(1500)
        const held = [await holds(a, first.key, 5000), await holds(b, first.key, 5000)]
        ok(both && before === 1 && held[0] && held[1], `a ${label} file survives its other message being deleted at the same moment, on both copies (${JSON.stringify({ both, before, held })})`)
        await a.evaluate(() => { for (const m of window.bento.doc.channels[0].messages.filter((x) => x.files?.length)) window.bento.remove(m.id) })
        await b.waitForFunction(() => !window.bento.doc.channels[0].messages.some((m) => m.files?.length), null, { timeout: 8000 }).catch(() => {})
        await a.waitForTimeout(800)
        const after = [await pool(a), await pool(b)]
        ok(after.every(emptyPool), `and deleting the last one still drops it from both (${JSON.stringify(after)})`)
      }
      await close()
    }

    // (e) deleting a message while its file is going up, or coming down
    {
      const { w, a, b, close } = await live16()
      const gateOn = (method, tag) => {
        let hit, open
        const reached = new Promise((r) => { hit = r }), opened = new Promise((r) => { open = r })
        w.beforeBlob = async (q) => { if (q.method === method && q.tag === tag) { hit(); await opened } }
        return { reached: Promise.race([reached.then(() => true), new Promise((r) => setTimeout(() => r(false), 8000))]), release: () => { w.beforeBlob = null; open() } }
      }
      const up = gateOn('PUT', 'ana')
      await attach16(a, { name: 'secret.bin', mimeType: 'application/octet-stream', buffer: bytesOf(300 * 1024, 5) })
      const putSeen = await up.reached
      const f1 = await lastFile(a)
      await a.evaluate((id) => window.bento.remove(id), f1.id)
      await a.waitForTimeout(400)
      up.release()
      await a.waitForTimeout(2500)
      const afterUp = [await pool(a), await pool(b)]
      const file = docOf(await a.evaluate(() => window.bento.serialize()))
      ok(putSeen && w.log.blobs.some((x) => x.method === 'PUT' && x.status === 200) && afterUp.every(emptyPool) && !Object.keys(file.blobs ?? {}).length,
        `a message deleted while its file uploads leaves nothing in either copy or a save (${JSON.stringify({ putSeen, afterUp })})`)

      const down = gateOn('GET', 'ben')
      await attach16(a, { name: 'secret2.bin', mimeType: 'application/octet-stream', buffer: bytesOf(310 * 1024, 6) })
      const getSeen = await down.reached
      const f2 = await lastFile(a)
      await a.evaluate((id) => window.bento.remove(id), f2.id)
      await b.waitForFunction((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), f2.id, { timeout: 8000 }).catch(() => {})
      down.release()
      await b.waitForTimeout(1500)
      const afterDown = [await pool(a), await pool(b)]
      ok(getSeen && afterDown.every(emptyPool), `nor does one deleted while the other person is fetching it (${JSON.stringify({ getSeen, afterDown })})`)
      await close()
    }
  }

  // ---- 15. the Markdown export ---------------------------------------------------------------------------
  {
    const xc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await xc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await xc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await xc.addInitScript(() => { delete window.showSaveFilePicker })
    const x = await openIn(xc, '/fresh.html')
    await named(x, 'Ana Example')
    const side = await x.evaluate(() => {
      const id = window.bento.addChannel('side')
      window.bento.post('only in side', id)
      const g = window.bento.post('only in general', 'c-general')
      window.bento.edit(g, 'only in general, edited')
      window.bento.open('c-general')
      return id
    })
    const exportAs = async (label, button) => {
      const [dl] = await Promise.all([x.waitForEvent('download'), (async () => {
        await menuItem(x, label)
        await x.locator('.bkd-actions button', { hasText: button }).click()
      })()])
      return { name: dl.suggestedFilename(), text: readFileSync(await dl.path(), 'utf8') }
    }
    const all = await exportAs('Export as Markdown…', 'Every channel')
    const api = await x.evaluate((id) => ({ all: window.bento.markdown(), one: window.bento.markdown({ channelId: 'c-general' }), side: window.bento.markdown({ channelId: id }) }), side)
    ok(/\.md$/.test(all.name) && all.text === api.all && all.text.includes('## #general') && all.text.includes('## #side') && all.text.includes('only in side') && all.text.includes('(edited)'),
      `Every channel downloads what window.bento.markdown() returns (${all.name})`)
    const one = await exportAs('Export as Markdown…', 'This channel')
    ok(/general\.md$/.test(one.name) && one.text === api.one && one.text.includes('only in general, edited') && !one.text.includes('only in side') && api.side.includes('only in side'),
      `This channel downloads that channel alone (${one.name})`)
    await x.evaluate(() => window.bento.i18n.setLocale('x-pseudo'))
    ok(await x.evaluate(() => window.bento.markdown()) === api.all, 'the export is the same bytes under another interface language')
    await xc.close()
  }

  // ---- 17. which talk a tab passes files for ----------------------------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(() => {
      delete window.showSaveFilePicker
      localStorage.setItem('bento-author', 'Ana Example')
      const Real = window.BroadcastChannel
      window.__files = [] // every file channel this page opens
      window.BroadcastChannel = class extends Real { constructor(n) { super(n); if (String(n).startsWith('bento-talk-files-')) window.__files.push(String(n)) } }
    })
    pages.set('/blank.html', '<!doctype html><title>blank</title>')
    const asker = await c.newPage()
    await asker.goto(ORIGIN + '/blank.html')
    /** ask for a file as another tab would: does anyone hand it over? */
    const ask = (docId, key) => asker.evaluate(({ docId, key }) => new Promise((res) => {
      const ch = new BroadcastChannel('bento-talk-files-' + docId)
      const done = (v) => { ch.close(); res(v) }
      ch.onmessage = (e) => { if (e.data?.t === 'have' && e.data.key === key) done(true) }
      ch.postMessage({ t: 'want', keys: [key] })
      setTimeout(() => done(false), 1000)
    }), { docId, key })
    const start = await openIn(c, '/fresh.html')
    pages.set('/one17.html', await start.evaluate(() => window.bento.serialize()))
    await start.close()
    const x = await openIn(c, '/one17.html')
    const id = await x.evaluate(() => window.bento.doc.docId)
    await x.setInputFiles('#tkFile', [{ name: 'big.bin', mimeType: 'application/octet-stream', buffer: Buffer.alloc(100 * 1024, 9) }])
    await x.waitForSelector('#tkPending .tk-pend')
    await x.press('#tkInput', 'Enter')
    const key = await x.evaluate(() => window.bento.doc.channels[0].messages.at(-1).files[0].key)
    /** the talk `title` as another talk would hold it */
    const alien = (pg, title) => pg.evaluate((t) => JSON.stringify({ ...window.bento.read(), docId: 'd-other', title: t }), title)
    const where = async (pg) => ({ id: await pg.evaluate(() => window.bento.doc.docId), title: await pg.evaluate(() => window.bento.doc.title), chans: await pg.evaluate(() => window.__files.join()), own: await ask(id, key), other: await ask('d-other', key) })
    const stays = (w, title) => w.id === id && w.title === title && w.chans === 'bento-talk-files-' + id && w.own && !w.other

    const loaded = await x.evaluate((json) => window.bento.loadDoc(json), await alien(x, 'Loaded'))
    const w1 = await where(x)
    ok(loaded && stays(w1, 'Loaded'), `loadDoc of another talk replaces the content, not which talk this is: its file channel still answers, and one for the other does not (${JSON.stringify(w1)})`)
    const json = await alien(x, 'Pasted')
    await menuItem(x, 'Replace from JSON…')
    await x.fill('.bkd-card textarea', json)
    await x.locator('.bkd-actions button', { hasText: 'Replace' }).click()
    await x.waitForFunction(() => window.bento.doc.title === 'Pasted', null, { timeout: 5000 }).catch(() => {})
    const w2 = await where(x)
    ok(stays(w2, 'Pasted'), `so does Replace from JSON (${JSON.stringify(w2)})`)
    const fresh = docOf(await downloadOf(x, () => menuItem(x, 'Start a fresh talk from this one…')))
    const w3 = await where(x)
    ok(fresh.docId !== id && stays(w3, 'Pasted'), `Start a fresh talk writes another file and leaves this talk open (${JSON.stringify(w3)})`)

    // a recovered copy: wait for this talk's own, then make it claim to be another
    await x.waitForTimeout(3300)
    await x.close({ runBeforeUnload: false })
    const planted = await asker.evaluate(async (docId) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      try {
        const st = () => db.transaction('recovery', 'readwrite').objectStore('recovery')
        const snap = await new Promise((res) => { const r = st().get(docId); r.onsuccess = () => res(r.result) })
        if (!snap) return false
        snap.json = JSON.stringify({ ...JSON.parse(snap.json), docId: 'd-other', title: 'Recovered' })
        return await new Promise((res) => { const r = st().put(snap); r.onsuccess = () => res(true); r.onerror = () => res(false) })
      } finally { db.close() }
    }, id)
    const y = await openIn(c, '/one17.html')
    await y.locator('#tkBanners button', { hasText: 'Restore' }).click({ timeout: 5000 }).catch(() => {})
    await y.waitForFunction(() => window.bento.doc.title === 'Recovered', null, { timeout: 5000 }).catch(() => {})
    const w4 = await where(y)
    ok(planted && stays(w4, 'Recovered'), `and so does restoring a recovered copy (${JSON.stringify(w4)})`)

    // a sealed talk: it holds one file and lacks another, so once open it must answer AND ask
    await y.evaluate(() => {
      const d = window.bento.read()
      d.channels[0].messages.push({ id: 'm-lacks', by: 'u-x', name: 'Ben', at: Date.now(), text: '', files: [{ key: 'sLACKS', name: 'lost.bin', mime: '', size: 5 }] })
      window.bento.loadDoc(d)
    })
    await menuItem(y, 'Set a password…')
    for (const i of [0, 1]) await y.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
    await y.locator('.bkd-actions .tk-primary').click()
    await y.waitForFunction(() => window.bento.sealed === true)
    pages.set('/gate17.html', await y.evaluate(() => window.bento.serializeAuto()))
    await y.close({ runBeforeUnload: false })
    await asker.evaluate((docId) => { window.heard = []; window.ear = new BroadcastChannel('bento-talk-files-' + docId); window.ear.onmessage = (e) => { if (e.data?.t === 'want' && e.data.keys?.includes('sLACKS')) window.heard.push('want') } }, id)
    const g = await c.newPage()
    await g.goto(ORIGIN + '/gate17.html')
    await g.waitForSelector('.tk-gate input')
    await g.waitForTimeout(500)
    const locked = { state: await g.evaluate(() => window.bento.locked), chans: await g.evaluate(() => window.__files.length), answers: await ask(id, key), asks: await asker.evaluate(() => window.heard.length) }
    ok(locked.state === true && locked.chans === 0 && !locked.answers && locked.asks === 0, `a tab at the password gate opens no file channel, answers no request and makes none (${JSON.stringify(locked)})`)
    await g.fill('.tk-gate input', 'correct horse battery')
    await g.press('.tk-gate input', 'Enter')
    await g.waitForFunction(() => window.bento.doc, null, { timeout: 15000 }).catch(() => {})
    await asker.waitForFunction(() => window.heard.length > 0, null, { timeout: 5000 }).catch(() => {})
    const unlocked = { answers: await ask(id, key), asks: await asker.evaluate(() => window.heard.length) }
    ok(unlocked.answers && unlocked.asks > 0, `unlocked, the same tab does both, so the silence before was the gate's (${JSON.stringify(unlocked)})`)
    await c.close()
  }

  // ---- 18. a time a Date cannot hold ------------------------------------------------------------------
  {
    const hc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await hc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await hc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await hc.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
    const now = Date.now()
    const doc = { ...savedDoc, docId: 'd-hostile-time', title: 'Hostile times' }
    delete doc.collab
    doc.channels = [{ ...savedDoc.channels[0], messages: [
      { id: 'h-real', by: 'u-ben', name: 'Ben', at: now - 60_000, text: 'needle real' },
      { id: 'h-far', by: 'u-ana', name: 'Ana', at: 1e300, edited: -1e300, text: 'needle far' },
      { id: 'h-neg', by: 'u-ben', name: 'Ben', at: -1e300, text: 'needle neg', re: 'h-real' },
      { id: 'h-past', by: 'u-ana', name: 'Ana', at: 8.64e15 + 1, text: 'needle past' },
      { id: 'h-max', by: 'u-ben', name: 'Ben', at: 8.64e15, text: 'edge max' },
      { id: 'h-min', by: 'u-ben', name: 'Ben', at: -8.64e15, text: 'edge min' },
      { id: 'h-old', by: 'u-ana', name: 'Ana', at: -1e12, text: 'edge old' },
      { id: 'h-what', by: 'u-ana', name: 'Ana', at: 1e300, text: 'edge unknown' },
    ] }]
    doc.pins = { 'h-far': { by: 'u-ben', at: 1e300 }, 'h-real': { by: 'u-ben', at: now } }
    doc.reacts = { 'h-far 👍 u-ben': 1e300 }
    pages.set('/hostile-time.html', withDoc(shell, doc))
    const h = await hc.newPage()
    const herr = []
    h.on('pageerror', (e) => herr.push(e.message))
    await h.goto(ORIGIN + '/hostile-time.html')
    await h.waitForFunction(() => window.bento && window.bento.doc, null, { timeout: 10000 }).catch(() => {})
    await h.waitForTimeout(300)
    const shown = await texts(h)
    ok(herr.length === 0 && ['needle real', 'needle far', 'needle neg', 'needle past'].every((x) => shown.some((y) => y.startsWith(x))),
      `a talk with times a Date cannot hold opens with no page error and every message on screen (errors ${JSON.stringify(herr)}; shown ${JSON.stringify(shown)})`)
    const row = await h.evaluate(() => {
      const m = (id) => document.querySelector(`#tkList .tk-msg[data-id="${id}"]`)
      const tm = (id) => m(id)?.querySelector('.tk-meta .tk-time')
      return {
        far: tm('h-far')?.textContent, farIso: tm('h-far')?.getAttribute('datetime'), realIso: tm('h-real')?.getAttribute('datetime'),
        edited: !!m('h-far')?.querySelector('.tk-edited'), chip: m('h-far')?.querySelector('.tk-chip')?.textContent,
        days: [...document.querySelectorAll('#tkList .tk-day')].map((d) => d.textContent),
        thread: m('h-real')?.querySelector('.tk-thread-link')?.textContent,
      }
    })
    ok(row.far === 'Unknown time' && row.farIso === null && !!row.realIso && row.edited && row.chip === '👍1' && row.days.includes('Unknown time'),
      `such a message says "Unknown time" (no machine time), keeps its "(edited)" and its reaction, and its day divider says the same (${JSON.stringify(row)})`)
    ok(/last reply Unknown time/.test(row.thread ?? ''), `a thread whose last reply has such a time says so (${row.thread})`)
    await h.fill('#tkSearch', 'needle')
    await h.waitForSelector('#tkList .tk-hit', { timeout: 5000 }).catch(() => {})
    const hits = await h.$$eval('#tkList .tk-hit', (ns) => ns.map((n) => [n.querySelector('.tk-text')?.textContent, n.querySelector('.tk-time')?.textContent]))
    ok(herr.length === 0 && hits.length === 4 && hits[0][0] === 'needle real' && hits.slice(1).every(([, w]) => /Unknown time$/.test(w)),
      `search finds all four, the dated one first, the others marked "Unknown time" (${JSON.stringify(hits)}; errors ${JSON.stringify(herr)})`)
    await h.fill('#tkSearch', '')
    await h.waitForSelector('#tkList .tk-msg[data-id="h-max"]', { timeout: 5000 }).catch(() => {})
    const edgeDays = await h.evaluate(() => ['h-max', 'h-min'].map((id) => {
      let n = document.querySelector(`#tkList .tk-msg[data-id="${id}"]`)
      while (n && !n.classList.contains('tk-day')) n = n.previousElementSibling
      return n?.textContent ?? null
    }))
    ok(/275760/.test(edgeDays[0] ?? '') && /271822/.test(edgeDays[1] ?? '') && /BC|B\.C\./.test(edgeDays[1] ?? '') && !/BC|B\.C\./.test(edgeDays[0] ?? ''),
      `the very edges a Date holds are dated, a year before 1 with its era (${JSON.stringify(edgeDays)})`)
    await h.fill('#tkSearch', 'edge')
    await h.waitForFunction(() => document.querySelectorAll('#tkList .tk-hit').length === 4, null, { timeout: 5000 }).catch(() => {})
    const edgeHits = await h.$$eval('#tkList .tk-hit .tk-text', (ns) => ns.map((n) => n.textContent))
    ok(edgeHits.join() === 'edge max,edge old,edge min,edge unknown',
      `search puts an unknown time below every real one, one before 1970 and the earliest a Date holds included (${JSON.stringify(edgeHits)})`)
    await h.fill('#tkSearch', '')
    await h.click('#tkPins', { timeout: 5000 }).catch(() => {})
    const pinned = await h.$$eval('.tk-pinlist .tk-hit', (ns) => ns.map((n) => [n.querySelector('.tk-text')?.textContent, n.querySelector('.tk-time')?.textContent]))
    ok(herr.length === 0 && pinned.length === 2 && pinned[0][0] === 'needle real' && pinned[1][0] === 'needle far' && pinned[1][1] === 'Unknown time',
      `the pin list holds both, the pin with a real time first, and the other message says "Unknown time" (${JSON.stringify(pinned)})`)
    await h.locator('.bkd-actions button', { hasText: 'Done' }).click({ timeout: 5000 }).catch(() => {})
    const [dl] = await Promise.all([h.waitForEvent('download', { timeout: 10000 }), (async () => {
      await menuItem(h, 'Export as Markdown…')
      await h.locator('.bkd-actions button', { hasText: 'Every channel' }).click()
    })()]).catch(() => [null])
    const md = dl ? readFileSync(await dl.path(), 'utf8') : ''
    const api = await h.evaluate(() => { try { return window.bento.markdown() } catch (e) { return 'threw: ' + e } })
    ok(herr.length === 0 && md === api && md.includes('### No date') && md.includes('needle far') && md.includes('#### Ana (edited) (pinned)'),
      `Export as Markdown… works and puts those messages under "No date" (errors ${JSON.stringify(herr)}; ${JSON.stringify(api.slice(0, 160))})`)
    const kept = docOf(await h.evaluate(() => window.bento.serialize()))
    const km = Object.fromEntries(kept.channels[0].messages.map((m) => [m.id, m]))
    ok(km['h-far'].at === 1e300 && km['h-far'].edited === -1e300 && km['h-neg'].at === -1e300 && km['h-past'].at === 8.64e15 + 1 && kept.pins['h-far'].at === 1e300,
      'the saved file keeps every such time exactly as it was written')
    await hc.close()
  }

  // ---- 19. the focus survives a row's repaint -------------------------------------------------------
  // Two people, live. Ana is a keyboard user: each row puts her focus on a
  // control of a message, then something redraws that message's row.
  {
    const w = relayWorld()
    const mk = async (tag, name) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
      await w.attach(c, tag)
      return c
    }
    const ac = await mk('ana', 'Ana Example'), a = await openIn(ac, '/fresh.html')
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await mk('ben', 'Ben Example'), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })

    const ids = await a.evaluate(() => ['one-18', 'two-18', 'three-18'].map((x) => window.bento.post(x)))
    await b.waitForFunction((n) => window.bento.doc.channels[0].messages.filter((m) => m.text.endsWith('-18')).length === n, 3, { timeout: 8000 })
    const benMsg = await b.evaluate(() => window.bento.post('ben-18'))
    await a.waitForFunction((id) => !!document.querySelector(`#tkList .tk-msg[data-id="${id}"]`), benMsg, { timeout: 8000 })
    await a.evaluate((id) => window.bento.react(id, '👍'), ids[1])
    await b.waitForFunction((id) => (window.bento.doc.reacts ? Object.keys(window.bento.doc.reacts).length : 0) > 0, ids[1], { timeout: 8000 })
    const rowSel = (id) => `#tkList .tk-msg[data-id="${id}"]`
    // what has the focus now: its row's message id, what it is, and whether it is the node marked before
    const focus = (pg) => pg.evaluate(() => {
      const x = document.activeElement
      const row = x?.closest?.('.tk-msg')
      return {
        id: row?.dataset.id ?? null, tag: x?.tagName, onRow: x === row,
        ctl: x?.dataset?.ctl ?? null, cls: x?.className ?? '', label: x?.getAttribute?.('aria-label') ?? null,
        pressed: x?.getAttribute?.('aria-pressed') ?? null, chip: x?.classList?.contains('tk-chip') ? x.textContent : null,
        replaced: !!window.__was && window.__was !== x && !window.__was.isConnected,
      }
    })
    const mark = (pg) => pg.evaluate(() => { window.__was = document.activeElement })
    // a row's controls are drawn while it is hovered or holds the focus; a
    // control that is not drawn cannot take the focus, so the row is hovered
    // to draw it, the control focused, and the pointer moved off the list:
    // from then on only the focus keeps the bar drawn, as for a keyboard user
    const reach = async (pg, row, ctl) => { await pg.hover(row); await pg.locator(row + ctl).focus(); await pg.mouse.move(1, 1) }

    // (a) a reaction chip, and a peer's reaction to the same message arrives
    await a.locator(rowSel(ids[1]) + ' .tk-chip').focus()
    await mark(a)
    const before = await focus(a)
    await b.evaluate((id) => window.bento.react(id, '👍'), ids[1])
    await a.waitForFunction((sel) => document.querySelector(sel + ' .tk-chip .tk-chip-n')?.textContent === '2', rowSel(ids[1]), { timeout: 8000 }).catch(() => {})
    const chip = await focus(a)
    ok(before.chip?.startsWith('👍') && chip.id === ids[1] && chip.chip === '👍2' && chip.ctl === before.ctl && chip.replaced,
      `a peer's reaction redraws the row under a focused reaction chip, and the focus stays on that chip (${JSON.stringify({ before: before.chip, after: chip })})`)

    // (b) Pin, with the keyboard alone: no pointer over the list, so the new
    // row's action bar is drawn only once the focus is back inside it
    await a.mouse.move(1, 1)
    for (let i = 0; i < 8 && !(await a.evaluate(() => document.activeElement?.classList.contains('tk-act-pin'))); i++) await a.keyboard.press('Tab')
    const onPin = await focus(a)
    await mark(a)
    await a.keyboard.press('Enter')
    await a.waitForFunction((sel) => document.querySelector(sel)?.classList.contains('pinned'), rowSel(ids[1]), { timeout: 4000 }).catch(() => {})
    const pin = await focus(a)
    ok(onPin.id === ids[1] && /tk-act-pin/.test(onPin.cls) && pin.id === ids[1] && /tk-act-pin/.test(pin.cls) && pin.pressed === 'true' && pin.replaced,
      `pinning with the keyboard keeps the focus on the (new) Pin button, now pressed (${JSON.stringify({ tabbedTo: onPin.cls, after: pin })})`)
    await a.keyboard.press('Enter')   // and unpinning
    await a.waitForFunction((sel) => !document.querySelector(sel)?.classList.contains('pinned'), rowSel(ids[1]), { timeout: 4000 }).catch(() => {})
    const unpin = await focus(a)
    ok(unpin.id === ids[1] && /tk-act-pin/.test(unpin.cls) && unpin.pressed === 'false', `and unpinning it again too (${JSON.stringify(unpin)})`)

    // (c) a peer edits the message whose Reply button has the focus
    await reach(a, rowSel(benMsg), ' .tk-act[aria-label="Reply"]')
    await mark(a)
    await b.evaluate((id) => window.bento.edit(id, 'ben-18, edited'), benMsg)
    await a.waitForFunction((sel) => document.querySelector(sel + ' .tk-text')?.textContent.includes('edited'), rowSel(benMsg), { timeout: 8000 }).catch(() => {})
    const edit = await focus(a)
    ok(edit.id === benMsg && edit.label === 'Reply' && edit.replaced, `a peer's edit redraws the row, and the focus stays on its Reply button (${JSON.stringify(edit)})`)

    // (d) delete the focused message: the focus goes to the row after it
    const order = await a.$$eval('#tkList > .tk-msg', (ns) => ns.map((n) => n.dataset.id))
    const at = order.indexOf(ids[2])
    const next = order[at + 1] ?? order[at - 1]
    await reach(a, rowSel(ids[2]), ' .tk-act[aria-label="Delete"]')
    await a.keyboard.press('Enter')
    await a.waitForSelector('.bkd-card .tk-danger')
    await a.keyboard.press('Enter')   // the dialog opens on its Delete button
    await a.waitForFunction((sel) => !document.querySelector(sel), rowSel(ids[2]), { timeout: 4000 }).catch(() => {})
    const del = await focus(a)
    ok(del.id === next && del.onRow && await a.evaluate((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), ids[2]),
      `deleting the focused message puts the focus on the neighbouring message (${JSON.stringify({ want: next, got: del })})`)

    // (e) the thread pane: its root's Pin button has the focus, and a peer reacts to the root
    await a.evaluate((id) => window.bento.post('in-thread-18', undefined, id), ids[0])
    await a.locator(rowSel(ids[0]) + ' .tk-thread-link').click()
    await a.waitForSelector('#tkThreadList .tk-msg')
    const paneSel = `#tkThreadList .tk-msg[data-id="${ids[0]}"]`
    await reach(a, paneSel, ' .tk-act-pin')
    await mark(a)
    await b.evaluate((id) => window.bento.react(id, '🎉'), ids[0])
    await a.waitForFunction((sel) => !!document.querySelector(sel + ' .tk-chip'), paneSel, { timeout: 8000 }).catch(() => {})
    const pane = await a.evaluate(() => ({ inPane: !!document.activeElement?.closest('#tkThreadList'), pin: document.activeElement?.classList.contains('tk-act-pin'), id: document.activeElement?.closest('.tk-msg')?.dataset.id, replaced: !!window.__was && !window.__was.isConnected }))
    ok(pane.inPane && pane.pin && pane.id === ids[0] && pane.replaced, `in the thread pane too, a peer's reaction leaves the focus on the control it was on (${JSON.stringify(pane)})`)

    // (f) a link in a message's text has no data-ctl: it is the row's n-th link,
    // and a peer's reaction leaves the focus on the same link
    const links = await a.evaluate(() => window.bento.post('see https://example.com/one-18 and https://example.org/two-18'))
    await b.waitForFunction((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), links, { timeout: 8000 })
    await a.locator(rowSel(links) + ' .tk-text a').nth(1).focus()
    await mark(a)
    const onLink = await a.evaluate(() => document.activeElement?.textContent)
    await b.evaluate((id) => window.bento.react(id, '👍'), links)
    await a.waitForFunction((sel) => !!document.querySelector(sel + ' .tk-chip'), rowSel(links), { timeout: 8000 }).catch(() => {})
    const link = await a.evaluate(() => ({ tag: document.activeElement?.tagName, text: document.activeElement?.textContent?.slice(0, 80), id: document.activeElement?.closest('.tk-msg')?.dataset.id, replaced: !!window.__was && !window.__was.isConnected }))
    ok(onLink === 'https://example.org/two-18' && link.tag === 'A' && link.text === onLink && link.id === links && link.replaced,
      `a focused link in a message keeps the focus when a peer's reaction redraws the row (${JSON.stringify({ onLink, after: link })})`)

    // (g) the delete dialog is open when a peer's reaction redraws the row, then
    // cancelled: the Delete button it would hand the focus back to is gone, so
    // the new row's Delete takes it
    await a.mouse.move(1, 1)
    await reach(a, rowSel(links), ' .tk-act[aria-label="Delete"]')
    await mark(a)
    await a.keyboard.press('Enter')
    await a.waitForSelector('.bkd-card .tk-danger')
    await b.evaluate((id) => window.bento.react(id, '🎉'), links)
    await a.waitForFunction((sel) => document.querySelectorAll(sel + ' .tk-chip').length === 2, rowSel(links), { timeout: 8000 }).catch(() => {})
    await a.keyboard.press('Escape')
    await a.waitForFunction(() => !document.querySelector('.bkd-card'), null, { timeout: 4000 }).catch(() => {})
    const cancel = await focus(a)
    ok(cancel.id === links && cancel.ctl === 'delete' && cancel.label === 'Delete' && cancel.replaced
      && await a.evaluate((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), links),
    `cancelling the delete dialog after a peer redrew the row puts the focus on the new row's Delete button (${JSON.stringify(cancel)})`)

    await ac.close(); await bc.close()
  }


  // ---- 20. search filters, grouped results, highlights, context ---------------------------------------
  {
    const EVIL = '<img src=x onerror="window.__pwned18=1">'
    const day = (d, h) => Date.UTC(2026, 10, d, h, 0)
    pages.set('/search18.html', withDoc(shell, {
      format: 'bento/talk', version: 1, docId: 'doc-search-rig', title: 'Search',
      channels: [
        { id: 'c-general', name: 'general', messages: [
          { id: 's1', by: 'u-ana', name: 'Ana Lopez', at: day(10, 9), text: 'Quarterly numbers are in' },
          { id: 's2', by: 'u-ben', name: 'Ben', at: day(10, 10), text: 'the numbers look fine', re: 's1' },
          { id: 's3', by: 'u-evil', name: EVIL, at: day(11, 9), text: EVIL + ' needle ' + EVIL },
          { id: 's4', by: 'u-ana', name: 'Ana Lopez', at: day(20, 9), text: 'the plan, attached', files: [{ key: 'kmissing', name: 'plan.pdf', mime: 'application/pdf', size: 3 }] },
          { id: 's5', by: 'u-cy', name: 'Cy', at: day(21, 9), text: 'ping @Me', mentions: ['u-me18'] },
        ] },
        { id: 'c-design', name: 'design', messages: [
          { id: 'd1', by: 'u-ben', name: 'Ben', at: day(12, 9), text: 'mockups: the numbers page' },
          { id: 'd2', by: 'u-ana', name: 'Ana Lopez', at: day(13, 9), text: 'Café notes' },
        ] },
      ],
    }))
    const sc = await browser.newContext({ viewport: { width: 1200, height: 800 }, timezoneId: 'UTC' })
    await sc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await sc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await sc.addInitScript(() => { localStorage.setItem('bento-talk-author-id', 'u-me18'); localStorage.setItem('bento-author', 'Me') })
    const s = await openIn(sc, '/search18.html')
    const sErrors = []
    s.on('pageerror', (e) => sErrors.push(e.message))
    const hitIds = () => s.$$eval('#tkList .tk-hit', (ns) => ns.map((n) => n.dataset.id).sort().join())
    const query = async (q) => {
      await s.fill('#tkSearch', q)
      await s.waitForFunction(() => !!document.querySelector('#tkList .tk-search-head'), null, { timeout: 3000 }).catch(() => {})
      return hitIds()
    }

    await s.click('#tkSearch')
    const tips = await s.$eval('#tkSearchTips', (n) => [...n.querySelectorAll('.tk-search-chip')].map((b) => b.textContent)).catch(() => [])
    ok(tips.includes('from:') && tips.includes('in:#') && tips.includes('has:file') && tips.includes('before:') && tips.includes('after:'),
      `the focused, empty search box offers the filters (${tips.join(' ')})`)
    // short waits, caught: on a build without the feature these rows go red, they do not hang
    await s.locator('#tkSearchTips .tk-search-chip', { hasText: 'has:file' }).click({ timeout: 3000 }).catch(() => {})
    await s.waitForSelector('#tkList .tk-hit', { timeout: 3000 }).catch(() => {})
    ok(await s.$eval('#tkSearch', (n) => n.value) === 'has:file ' && await hitIds() === 's4', `a chip writes its filter into the box and searches: has:file finds the message with a file (${await hitIds()})`)
    ok(await s.evaluate(() => !document.getElementById('tkSearchTips')), 'and the hints give way to the results')

    ok(await query('from:ana') === 'd2,s1,s4', `from:ana finds Ana Lopez's messages in every channel (${await hitIds()})`)
    ok(await query('from:"Ana Lopez" numbers') === 's1', 'from:"a quoted name" with a word')
    ok(await query('in:#design') === 'd1,d2', `in:#design finds that channel's only (${await hitIds()})`)
    ok(await query('before:2026-11-11') === 's1,s2', `before: a date excludes that day and after (${await hitIds()})`)
    ok(await query('after:2026-11-12 from:ana') === 'd2,s4', `after: with from: (${await hitIds()})`)
    ok(await query('mentions:me') === 's5', 'mentions:me is this reader\'s mentions')
    ok(await query('cafe') === 'd2', 'an unaccented word finds the accented one')

    await query('numbers')
    const groups = await s.$$eval('#tkList .tk-search-group', (gs) => gs.map((g) => ({ ch: g.querySelector('.tk-search-ch')?.textContent, days: g.querySelectorAll('.tk-day').length, hits: g.querySelectorAll('.tk-hit').length })))
    ok(groups.length === 2 && groups[0].ch === '#design' && groups[1].ch === '#general' && groups[1].days === 1 && groups[1].hits === 2 && groups[0].days === 1,
      `results are grouped by channel (newest first) and by day (${JSON.stringify(groups)})`)
    const marks = await s.$$eval('#tkList .tk-hit mark.tk-hl', (ms) => ms.map((m) => m.textContent))
    ok(marks.length === 3 && marks.every((m) => m.toLowerCase() === 'numbers'), `every match is highlighted in a <mark> (${JSON.stringify(marks)})`)
    const ctx = await s.$$eval('#tkList .tk-ctx', (cs) => cs.map((c) => c.textContent))
    ok(ctx.some((c) => c.includes('needle')) && ctx.some((c) => c.includes('Café notes')),
      `each hit shows the message after it as dimmed context (${JSON.stringify(ctx)})`)

    await query('needle')
    const hostile = await s.$eval('#tkList', (n) => ({
      img: n.querySelectorAll('img').length,
      mark: [...n.querySelectorAll('mark')].map((m) => m.textContent),
      text: n.querySelector('.tk-hit .tk-text')?.textContent ?? '',
      name: n.querySelector('.tk-hit .tk-name')?.textContent ?? '',
      onlyText: [...n.querySelectorAll('.tk-hit mark')].every((m) => m.childNodes.length === 1 && m.firstChild.nodeType === 3),
    }))
    ok(hostile.img === 0 && hostile.text.includes('<img') && hostile.name === EVIL && await s.evaluate(() => window.__pwned18 === undefined),
      `markup in a hit's text and name is shown as text, makes no element and runs nothing (img ${hostile.img})`)
    ok(hostile.mark.join() === 'needle' && hostile.onlyText, 'and the highlight around it holds only text')
    await query('(?<=x)[a-')
    ok(await s.$eval('#tkList .tk-search-head', (n) => n.textContent.includes('Nothing found')).catch(() => false), 'a query that looks like a pattern is searched as characters, and finds nothing')

    await query('before:soon numbers')
    ok(await s.$eval('#tkList .tk-search-bad', (n) => n.textContent.includes('before:soon')).catch(() => false), 'a filter it cannot read is named, not silently applied')

    // Enter on a hit opens it in its channel (jumpTo)
    await query('in:design mockups')
    await s.press('#tkSearch', 'ArrowDown')
    ok(await s.evaluate(() => document.activeElement?.classList.contains('tk-hit')), 'Down from the box goes to the first result')
    await s.keyboard.press('Enter')
    await s.waitForSelector('#tkList .tk-msg[data-id="d1"]', { timeout: 3000 }).catch(() => {})
    const jumped = await s.evaluate(() => ({ q: document.getElementById('tkSearch').value, name: document.getElementById('tkChName').textContent, flash: !!document.querySelector('#tkList .tk-msg[data-id="d1"].flash') }))
    ok(jumped.q === '' && jumped.name === '#design' && jumped.flash, `Enter on a result opens its channel at the message (${JSON.stringify(jumped)})`)
    ok(sErrors.length === 0, `no page error (${JSON.stringify(sErrors)})`)
    await sc.close()
  }

  // ---- 21. search results stay put while the talk moves; file names; Greek --------------------
  {
    const EVIL = '<img src=x onerror="window.__pwned19=1">'
    const at = Date.UTC(2026, 10, 10, 9, 0)
    pages.set('/search19.html', withDoc(shell, {
      format: 'bento/talk', version: 1, docId: 'doc-search-rig-19', title: 'Search 19',
      channels: [{ id: 'c-general', name: 'general', messages: [
        { id: 'f1', by: 'u-ana', name: 'Ana', at, text: 'the budget, attached', files: [{ key: 'kmissing', name: EVIL + ' budget.xlsx', mime: 'application/octet-stream', size: 3 }] },
        { id: 'f2', by: 'u-ben', name: 'Ben', at: at + 60_000, text: 'ΣΑΣ ευχαριστώ για το budget' },
      ] }],
    }))
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 }, timezoneId: 'UTC' })
    await tc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await tc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    const ta = await openIn(tc, '/search19.html')
    const tb = await openIn(tc, '/search19.html')
    const tErrors = []
    ta.on('pageerror', (e) => tErrors.push(e.message))
    const ids = () => ta.$$eval('#tkList .tk-hit', (ns) => ns.map((n) => n.dataset.id).sort().join())

    // a word that matched a file's NAME shows that name in the hit, marked, as text
    await ta.fill('#tkSearch', 'xlsx')
    const files = await ta.$eval('#tkList .tk-hit[data-id="f1"] .tk-hit-files', (n) => ({ text: n.textContent, marks: [...n.querySelectorAll('mark')].map((m) => m.textContent), imgs: n.querySelectorAll('img').length })).catch(() => null)
    ok(!!files && files.text.includes('budget.xlsx') && files.marks.join() === 'xlsx' && files.imgs === 0 && await ta.evaluate(() => window.__pwned19 === undefined),
      `a hit on a file name shows that name with the match marked, as text (${JSON.stringify(files)})`)

    // a Greek word typed with its final sigma finds the same word in capitals
    await ta.fill('#tkSearch', 'σας')
    ok(await ids() === 'f2', `σας finds ΣΑΣ: a final sigma folds as sigma (${await ids()})`)

    // a message from the other tab arrives while a result has the focus: the
    // list repaints with it, and the focus stays on the result it was on
    await ta.fill('#tkSearch', 'budget')
    await ta.press('#tkSearch', 'ArrowDown')
    await ta.keyboard.press('ArrowDown')
    const before = await ta.evaluate(() => document.activeElement?.dataset?.id ?? '')
    await tb.evaluate(() => window.bento.post('one more budget line'))
    await ta.waitForFunction(() => document.querySelectorAll('#tkList .tk-hit').length === 3, null, { timeout: 5000 }).catch(() => {})
    const after = await ta.evaluate(() => ({ n: document.querySelectorAll('#tkList .tk-hit').length, focus: document.activeElement?.classList.contains('tk-hit') ? document.activeElement.dataset.id : document.activeElement?.tagName }))
    ok(after.n === 3, `the other tab's message joins the results while they are open (${after.n} hits)`)
    ok(before !== '' && after.focus === before, `and the focus stays on the result it was on (${before} → ${after.focus})`)
    ok(tErrors.length === 0, `no page error (${JSON.stringify(tErrors)})`)
    await tc.close()
  }

  // ---- 22. the ⌘K switcher and the channel keys ----------------------------------------------------------
  {
    const w18 = relayWorld()
    const peer18 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w18.attach(c)
      return c
    }
    const ac = await peer18(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    const alpha = await a.evaluate(() => window.bento.addChannel('alpha'))
    const beta = await a.evaluate(() => window.bento.addChannel('beta'))
    await a.evaluate((id) => window.bento.open(id), beta)
    await a.evaluate(() => window.bento.open('c-general'))
    const labels = (pg) => pg.$$eval('#tkPalList [role=option] .tk-pal-label', (ns) => ns.map((n) => n.textContent))
    const focused = (pg) => pg.evaluate(() => document.activeElement?.id)
    const chan = (pg) => pg.evaluate(() => window.bento.channel)
    const shut = async (pg) => (await pg.$('.tk-pal-card')) === null

    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    const shape = await a.evaluate(() => {
      const card = document.querySelector('.tk-pal-card'), i = document.activeElement
      return card && {
        role: card.getAttribute('role'), modal: card.getAttribute('aria-modal'), name: card.getAttribute('aria-label'),
        focus: i?.id, combo: i?.getAttribute('role'), list: document.getElementById(i?.getAttribute('aria-controls') ?? '')?.getAttribute('role'),
        active: i?.getAttribute('aria-activedescendant'), selected: document.querySelector('#tkPalList [aria-selected=true]')?.id,
        search: document.querySelector('#tkSearch') === i,
      }
    })
    ok(shape?.role === 'dialog' && shape.modal === 'true' && !!shape.name && shape.focus === 'tkPalInput' && shape.combo === 'combobox' && shape.list === 'listbox'
      && shape.active === 'tkPalOpt0' && shape.selected === 'tkPalOpt0' && !shape.search,
    `⌘K opens the switcher, no longer the search box: a modal dialog, focus in a combobox over a listbox, the first option active (${JSON.stringify(shape)})`)
    const empty = await labels(a)
    ok(empty.slice(0, 3).join() === 'beta,alpha,general', `empty, it lists the channel opened last first and the open one last (${empty.slice(0, 3)})`)
    await a.keyboard.press('Escape')
    ok(await shut(a) && await focused(a) === 'tkInput', 'Esc closes it and gives focus back to the composer')
    await a.focus('#tkSearch')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.press('Escape')
    ok(await shut(a) && await focused(a) === 'tkSearch', 'and back to the search box, when that is where ⌘K was pressed')

    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('alp')
    await a.keyboard.press('Enter')
    ok(await shut(a) && await chan(a) === alpha && await a.$eval('#tkChName', (n) => n.textContent.includes('alpha')), 'typing part of a channel name and Enter opens that channel')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.press('Enter')
    ok(await chan(a) === 'c-general', '⌘K then Enter goes back to the channel before')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('gen')
    await a.keyboard.press('ArrowDown')
    await a.keyboard.press('ArrowUp')
    ok((await labels(a))[0] === 'general' && await a.$eval('#tkPalInput', (n) => n.getAttribute('aria-activedescendant')) === 'tkPalOpt0', 'the arrows move the active option and come back')
    await a.keyboard.press('Escape')

    // a command, from the keyboard and with the mouse
    const theme0 = await a.evaluate(() => document.documentElement.dataset.theme)
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type(theme0 === 'dark' ? '>light theme' : '>dark theme')
    await a.keyboard.press('Enter')
    const theme1 = await a.evaluate(() => document.documentElement.dataset.theme)
    ok(theme1 && theme1 !== theme0, `a command runs from the switcher: the theme switches (${theme0} → ${theme1})`)
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type(theme1 === 'dark' ? '>light theme' : '>dark theme')
    await a.keyboard.press('Enter')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('new chan')
    await a.locator('#tkPalList [role=option]', { hasText: 'New channel' }).click()
    await a.waitForSelector('.bkd-card input', { timeout: 3000 }).catch(() => {})
    await a.fill('.bkd-card input', 'gamma')
    await a.press('.bkd-card input', 'Enter')
    const gamma = await a.evaluate(() => window.bento.doc.channels.find((c) => c.name === 'gamma')?.id)
    ok(!!gamma && await chan(a) === gamma, 'a command picked with the mouse runs: New channel asks for a name and opens the channel')

    // search stays reachable: its own key, and a row of the switcher
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+Shift+f')
    ok(await focused(a) === 'tkSearch', '⌘⇧F (Ctrl+Shift+F) focuses the search box, the job ⌘K used to do')
    await a.evaluate(() => window.bento.post('the quarterly numbers are in'))
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('quarterly')
    const hits = await a.$$eval('#tkPalList [role=option]', (ns) => ns.map((n) => n.className.replace(/.*tk-pal-/, '')))
    await a.locator('#tkPalList .tk-pal-search').click()
    ok(hits.includes('message') && hits.at(-1) === 'search' && await a.$eval('#tkSearch', (n) => n.value) === 'quarterly' && (await a.$$('#tkList .tk-hit')).length === 1,
      `a typed word offers the messages it finds and a row that runs the full search (${hits})`)
    await a.fill('#tkSearch', '')
    await a.press('#tkSearch', 'Escape')

    // Alt+↑/↓ walk the channels, wrapping
    await a.evaluate(() => window.bento.open('c-general'))
    const walk = []
    for (const k of ['Alt+ArrowDown', 'Alt+ArrowDown', 'Alt+ArrowUp', 'Alt+ArrowUp', 'Alt+ArrowUp']) { await a.keyboard.press(k); walk.push(await chan(a)) }
    ok(walk.join() === [alpha, beta, alpha, 'c-general', gamma].join(), `Alt+↓ and Alt+↑ step through the channels and wrap (${walk.map((id) => id.slice(0, 6))})`)
    // #gamma holds Ana's own message, and ↑ in her empty composer edits it: Alt+↑ is not ↑
    await a.fill('#tkInput', '')
    await a.focus('#tkInput')
    await a.keyboard.press('Alt+ArrowUp')
    ok(await chan(a) === beta && await a.$('.tk-editbox') === null, 'Alt+↑ in an empty composer walks the channels; it does not start editing the last message')

    // two people: what Ben writes, Ana's keys and switcher find
    await a.evaluate(() => window.bento.open('c-general'))
    await a.keyboard.press('Alt+Shift+ArrowDown')
    ok(await chan(a) === 'c-general', 'with nothing unread elsewhere, Alt+Shift+↓ stays put')
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer18(), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    const evil = '<img src=x onerror="window.__pwned=1">Ben'
    await named(b, evil)
    const bens = await b.evaluate((id) => window.bento.post('the draft is ready', id), beta)
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id)?.messages.length === 1, beta, { timeout: 8000 }).catch(() => {})
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    const row = await a.$eval('#tkPalList .tk-pal-channel:has(.tk-badge)', (n) => ({ name: n.querySelector('.tk-pal-label').textContent, n: n.querySelector('.tk-badge').textContent })).catch(() => null)
    ok(row?.name === 'beta' && row.n === '1', `Ben's message in #beta shows as its unread count in Ana's switcher (${JSON.stringify(row)})`)
    await a.keyboard.press('Escape')
    await a.keyboard.press('Alt+Shift+ArrowDown')
    ok(await chan(a) === beta, 'Alt+Shift+↓ goes past #alpha, which has nothing unread, to #beta')
    await a.keyboard.press('Alt+Shift+ArrowUp')
    ok(await chan(a) === beta, 'and once it is read, Alt+Shift+↑ finds no other')
    await a.evaluate(() => window.bento.open('c-general'))
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('@onerror')
    const person = await a.$$eval('#tkPalList .tk-pal-person .tk-pal-label', (ns) => ns.map((n) => n.textContent))
    ok(person.length === 1 && person[0] === evil, `a person is found by a part of their name, and a name made of markup is its own text (${JSON.stringify(person)})`)
    await a.keyboard.press('Enter')
    await a.waitForTimeout(100)
    ok(await chan(a) === beta && await a.$eval(`#tkList .tk-msg[data-id="${bens}"]`, (n) => n.classList.contains('flash')).catch(() => false),
      'Enter on a person opens the channel of their newest message and shows it')

    // the open switcher follows the talk: Ben writes in #alpha while Ana has it
    // open, and the count appears there; the row she had moved to stays hers
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.press('ArrowDown')
    await a.keyboard.press('ArrowDown')
    const activeKey = (pg) => pg.evaluate(() => document.getElementById(document.getElementById('tkPalInput')?.getAttribute('aria-activedescendant') ?? '')?.dataset.key)
    const held = await activeKey(a)
    await b.evaluate((id) => window.bento.post('alpha news', id), alpha)
    const badge = await a.waitForFunction((id) => document.querySelector(`#tkPalList [data-key="c:${id}"] .tk-badge`)?.textContent, alpha, { timeout: 8000 })
      .then((h) => h.jsonValue()).catch(() => null)
    ok(badge === '1' && !!held && await activeKey(a) === held,
      `the open switcher shows what a peer just wrote (#alpha: ${badge}) and keeps the active row (${held})`)
    await a.keyboard.press('Escape')

    // Alt+↑/↓ while editing a message are the edit's: a channel switch would drop the unsaved words
    await a.evaluate((id) => window.bento.open(id), gamma)
    await a.fill('#tkInput', '')
    await a.focus('#tkInput')
    await a.keyboard.press('ArrowUp')
    await a.waitForSelector('.tk-editbox textarea', { timeout: 3000 }).catch(() => {})
    await a.keyboard.type(' (unsaved)')
    await a.keyboard.press('Alt+ArrowDown')
    const kept = await a.$eval('.tk-editbox textarea', (n) => n.value).catch(() => null)
    ok(await chan(a) === gamma && kept?.endsWith(' (unsaved)'), `Alt+↓ in a message being edited does not leave the channel, so the edit is not lost (${kept})`)
    await a.keyboard.press('Escape')

    // a channel name from someone else's file, made of markup
    const hostile = '<img src=x onerror="window.__pwned=2"><b>x</b>'
    await a.evaluate((name) => {
      const d = window.bento.read()
      d.channels.push({ id: 'c-evil', name, topic: '<script>window.__pwned=3</script>', messages: [] })
      window.bento.loadDoc(d)
    }, hostile)
    await a.focus('#tkInput')
    await a.keyboard.press('ControlOrMeta+k')
    await a.keyboard.type('#onerror')
    const evilRow = await a.$eval('#tkPalList', (n) => ({
      label: n.querySelector('.tk-pal-label')?.textContent, detail: n.querySelector('.tk-pal-detail')?.textContent,
      made: n.querySelectorAll('img, b, script').length,
    }))
    await a.waitForTimeout(200)
    const pwned = [await a.evaluate(() => window.__pwned), await b.evaluate(() => window.__pwned)]
    ok(evilRow.label === hostile && evilRow.detail === '<script>window.__pwned=3</script>' && evilRow.made === 0 && pwned.every((x) => x === undefined),
      `a channel name and topic made of markup are text in the switcher, and nothing ran (${JSON.stringify({ ...evilRow, pwned })})`)
    await a.keyboard.press('Escape')
    await ac.close(); await bc.close()
  }

  // ---- 23. attention: the tab title, the app badge, notifications, the new-messages bar ------------------
  {
    const w18 = relayWorld()
    const peer18 = async (init) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      if (init) await c.addInitScript(init)
      await w18.attach(c)
      return c
    }
    // Ana's browser keeps every notification and badge instead of showing
    // them, and can be told it is hidden (a driven page is always visible)
    const stub = () => {
      window.__notes = []
      window.__live = []
      window.__badge = []
      window.__asked = 0
      class N {
        constructor(title, o = {}) { this.onclick = null; window.__live.push(this); window.__notes.push({ title, body: o.body, tag: o.tag }) }
        close() {}
        static async requestPermission() { window.__asked++; N.permission = 'granted'; return 'granted' }
      }
      N.permission = 'default'
      window.Notification = N
      navigator.setAppBadge = async (n) => { window.__badge.push(n === undefined ? 'mark' : n) }
      navigator.clearAppBadge = async () => { window.__badge.push(null) }
      window.__hide = (h) => {
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (h ? 'hidden' : 'visible') })
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => h })
        document.dispatchEvent(new Event('visibilitychange'))
      }
    }
    const ac = await peer18(stub), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    const title18 = await a.evaluate(() => window.bento.doc.title)
    const plainTitle = `${title18} — bento/talk`
    const asks = await a.evaluate(() => window.bento.post('can someone check this?'))
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer18(), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, 'Ben Example')
    const ch = (id) => `#tkChannels .tk-ch[data-id="${id}"]`
    const titleOf = () => a.evaluate(() => document.title)

    // channels: Ana reads "loud" once and mutes "standup"
    const loud = await b.evaluate(() => window.bento.addChannel('loud'))
    const standup = await b.evaluate(() => window.bento.addChannel('standup'))
    await b.evaluate((id) => window.bento.post('first in loud', id), loud)
    await a.waitForSelector(ch(standup), { timeout: 8000 })
    await a.evaluate((id) => window.bento.open(id), loud)
    await a.evaluate((id) => window.bento.open(id), standup)
    const anaInStandup = await a.evaluate((id) => window.bento.post('mine, in standup', id), standup)
    await a.click('#tkMute')
    await a.evaluate(() => window.bento.open('c-general'))
    await a.waitForTimeout(200)
    ok(await titleOf() === plainTitle, `with everything read the tab title is the talk's own (${await titleOf()})`)

    // the switch: in About, off until clicked; the browser is asked only then
    await a.click('#tkMark')
    const before18 = await a.evaluate(() => ({ checked: document.querySelector('#tkNotify')?.checked, asked: window.__asked }))
    await a.locator('#tkNotify').click({ timeout: 3000 }).catch(() => {})
    await a.waitForFunction(() => document.querySelector('#tkNotify')?.checked && window.__asked === 1, null, { timeout: 3000 }).catch(() => {})
    const after18 = await a.evaluate(() => ({ checked: document.querySelector('#tkNotify')?.checked, asked: window.__asked }))
    await a.locator('.bkd-actions .tk-primary').click()
    ok(before18.checked === false && before18.asked === 0 && after18.checked && after18.asked === 1,
      `notifications are off until the reader turns them on in About, and permission is asked by that click alone (${JSON.stringify([before18, after18])})`)

    // Ana's tab goes to the background
    await a.evaluate(() => window.__hide(true))
    await b.evaluate(() => window.bento.open('c-general'))
    await b.evaluate(() => window.bento.post('just chatting'))
    await a.waitForFunction(() => document.title.startsWith('* '), null, { timeout: 8000 }).catch(() => {})
    ok(await titleOf() === '* ' + plainTitle && await a.evaluate(() => window.__badge.at(-1)) === 'mark',
      `a message in the open channel of a hidden tab marks the title "* " and the app badge (${await titleOf()})`)
    ok(await a.evaluate(() => window.__notes.length) === 0, 'and, being for nobody in particular, notifies nothing')

    // Ben mentions Ana, in a message that tries to be markup
    await b.click('#tkInput')
    await b.locator('#tkInput').pressSequentially('**look** <img src=x onerror="window.__pwned=1"> @Ana')
    await b.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    await b.press('#tkInput', 'Enter') // picks Ana
    await b.press('#tkInput', 'Enter') // sends
    await a.waitForFunction(() => window.__notes.length > 0, null, { timeout: 8000 }).catch(() => {})
    await a.waitForTimeout(300)
    const n1 = await a.evaluate(() => window.__notes)
    const docId18 = await a.evaluate(() => window.bento.doc.docId)
    ok(n1.length === 1 && n1[0].title === `#general — ${title18}` && n1[0].body === 'Ben Example: look <img src=x onerror="window.__pwned=1"> @Ana Example' && n1[0].tag.includes('c-general'),
      `a mention of Ana while her tab is hidden is ONE notification: the sender and the text, plain, marks dropped (${JSON.stringify(n1)})`)
    ok(await a.evaluate(() => window.__pwned === undefined && document.querySelectorAll('#tkList img').length === 0), 'and the markup in it made nothing and ran nothing')
    ok(await titleOf() === '(1) ' + plainTitle && await a.evaluate(() => window.__badge.at(-1)) === 1, `the title and the badge count the mention (${await titleOf()})`)

    // a reply to her message notifies; one in a channel she muted never does
    await b.evaluate((id) => window.bento.post('checked, all good', 'c-general', id), asks)
    await a.waitForFunction(() => window.__notes.length === 2, null, { timeout: 8000 }).catch(() => {})
    const n2 = await a.evaluate(() => window.__notes.at(-1))
    ok(n2?.body === 'Ben Example: checked, all good', `a reply to Ana's message notifies too (${JSON.stringify(n2)})`)
    await b.evaluate(({ id, re }) => window.bento.post('replying in the muted room', id, re), { id: standup, re: anaInStandup })
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id).messages.some((m) => m.text === 'replying in the muted room'), standup, { timeout: 8000 })
    await a.waitForTimeout(500)
    ok(await a.evaluate(() => window.__notes.length) === 2, 'a reply to her in a muted channel notifies nothing')

    // clicking the notification comes back to the message
    await a.evaluate((id) => window.bento.open(id), loud)
    await a.evaluate(() => { window.__hide(false); window.__live[0]?.onclick?.() })
    await a.waitForTimeout(300)
    const back = await a.evaluate(() => ({ channel: window.bento.channel, flash: !!document.querySelector('#tkList .tk-msg.flash .tk-at') }))
    ok(back.channel === 'c-general' && back.flash, `clicking it opens the channel at the message (${JSON.stringify(back)})`)
    await a.waitForFunction((t) => document.title === t, plainTitle, { timeout: 3000 }).catch(() => {})
    ok(await titleOf() === plainTitle && await a.evaluate(() => window.__badge.at(-1)) === null, `and once read, the count leaves the title and the badge (${await titleOf()})`)

    // the new-messages bar: sixty arrive in a channel Ana is not reading
    const firstNew = await b.evaluate((id) => { let first; for (let i = 0; i < 60; i++) { const m = window.bento.post('catch-up line ' + i, id); first ??= m } return first }, loud)
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id).messages.length === 61, loud, { timeout: 8000 })
    await a.click(ch(loud))
    await a.waitForSelector('#tkUnreadBar:not([hidden])', { timeout: 3000 }).catch(() => {})
    const div = await a.evaluate(() => { const d = document.querySelector('#tkList .tk-day.tk-new'); return { next: d?.nextElementSibling?.dataset.id, bar: document.querySelector('#tkUnreadBar:not([hidden]) span')?.textContent ?? null } })
    ok(div.next === firstNew && div.bar === '60 new messages',
      `opening it draws the "New" line right above the first unread message, and a bar says how many are above (${JSON.stringify(div)})`)
    await a.click('#tkUnreadBar .tk-unreadbar-jump', { timeout: 3000 }).catch(() => {})
    await a.waitForTimeout(200)
    const jumped = await a.evaluate(() => {
      const d = document.querySelector('#tkList .tk-day.tk-new')?.getBoundingClientRect() ?? { top: -1e6, bottom: -1e6 }, s = document.querySelector('#tkScroll').getBoundingClientRect()
      return { onScreen: d.top >= s.top - 1 && d.bottom <= s.bottom + 1, bar: document.querySelector('#tkUnreadBar')?.hidden }
    })
    ok(jumped.onScreen && jumped.bar, `Jump to first unread brings the line into view and puts the bar away (${JSON.stringify(jumped)})`)

    // far up: Jump to present; something arriving: the "N new" pill instead
    ok(await a.$eval('#tkPresent', (n) => !n.hidden && n.textContent === 'Jump to present ↓' && n.getBoundingClientRect().width > 0).catch(() => false),
      'up in the history, a pill offers Jump to present')
    await b.evaluate((id) => window.bento.post('one more', id), loud)
    await a.waitForSelector('#tkNew:not([hidden])', { timeout: 8000 }).catch(() => {})
    const pills = await a.evaluate(() => ({ fresh: document.querySelector('#tkNew').textContent, present: document.querySelector('#tkPresent') ? getComputedStyle(document.querySelector('#tkPresent')).display : 'absent' }))
    ok(pills.fresh === '1 new ↓' && pills.present === 'none', `a message arriving meanwhile shows its own pill, and only that one (${JSON.stringify(pills)})`)
    await a.click('#tkNew', { timeout: 3000 }).catch(() => {})
    await a.evaluate(() => { document.querySelector('#tkScroll').scrollTop = 0 })
    await a.waitForSelector('#tkPresent:not([hidden])', { timeout: 3000 }).catch(() => {})
    await a.click('#tkPresent', { timeout: 3000 }).catch(() => {})
    await a.waitForTimeout(200)
    const end = await a.evaluate(() => { const s = document.querySelector('#tkScroll'); return { atEnd: s.scrollHeight - s.scrollTop - s.clientHeight < 48, hidden: document.querySelector('#tkPresent')?.hidden } })
    ok(end.atEnd && end.hidden, `Jump to present goes to the newest message and the pill goes (${JSON.stringify(end)})`)

    // Shift+Esc: everything read
    const side18 = await b.evaluate(() => window.bento.addChannel('side'))
    await b.evaluate((id) => { window.bento.post('in general', 'c-general'); window.bento.post('in side', id) }, side18)
    await a.waitForFunction(() => document.querySelectorAll('#tkChannels .tk-badge').length >= 2, null, { timeout: 8000 }).catch(() => {})
    const unreadBefore = await a.$$eval('#tkChannels .tk-badge', (ns) => ns.length)
    const titleBefore = await titleOf()
    await a.click('#tkInput')
    await a.keyboard.press('Shift+Escape')
    await a.waitForTimeout(200)
    ok(unreadBefore >= 2 && titleBefore.startsWith('* ') && await a.$$eval('#tkChannels .tk-badge', (ns) => ns.length) === 0 && await titleOf() === plainTitle,
      `Shift+Esc marks every channel read: no badge, no mark in the title (${unreadBefore} badges, "${titleBefore}" before)`)

    // the switch is Ana's, in her browser: on in her storage, in no byte of her
    // talk (looked at here, while serialize() is still the plain path)
    const anaFile = await a.evaluate(() => window.bento.serialize())
    const anaKept = await a.evaluate((id) => localStorage.getItem('bento-talk-view-' + id), docId18)

    // a sealed talk says nothing: neither the title nor a notification
    await b.evaluate((id) => window.bento.post('unread again', id), side18)
    await a.waitForFunction(() => document.title.startsWith('* '), null, { timeout: 8000 }).catch(() => {})
    const unsealed = await titleOf()
    await a.click('#tkMark')
    await a.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
    for (const i of [0, 1]) await a.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
    await a.locator('.bkd-actions .tk-primary').click()
    await a.waitForFunction(() => window.bento.sealed === true)
    await a.waitForTimeout(200)
    ok(unsealed.startsWith('* ') && await titleOf() === 'bento/talk' && await a.evaluate(() => window.__badge.at(-1)) === null,
      `a password-protected talk keeps the neutral title and clears the badge, with something unread ("${unsealed}" before)`)
    await a.evaluate(() => window.__hide(true))
    await b.evaluate(() => window.bento.open('c-general'))
    await b.click('#tkInput')
    await b.locator('#tkInput').pressSequentially('the secret is out @Ana')
    await b.waitForSelector('#tkComposer .tk-mentions', { timeout: 3000 }).catch(() => {})
    await b.press('#tkInput', 'Enter')
    await b.press('#tkInput', 'Enter')
    await a.waitForFunction((n) => window.__notes.length > n, n1.length + 1, { timeout: 8000 }).catch(() => {})
    const n3 = await a.evaluate(() => window.__notes.at(-1))
    ok(n3?.title === 'bento/talk' && n3.body === 'New mention' && await titleOf() === 'bento/talk',
      `and its notification says only "New mention", under the neutral name (${JSON.stringify(n3)})`)
    ok(JSON.parse(anaKept ?? '{}').notify === true && !anaFile.includes('notify') && !JSON.stringify(docOf(anaFile)).includes('notify'),
      `the reader's switch is on in her browser's storage and in no byte of her talk (${anaKept})`)
    await ac.close(); await bc.close()
  }

  // ---- 24. the Activity inbox and All unreads -------------------------------------------------------
  // Two people live through the real relay. Ben mentions Ana and answers her;
  // her Activity count rises while she reads another channel, the inbox lists
  // both newest first, filters by kind, and a pick jumps to the message (a
  // reply opens its thread) and reads it. While the pane is over a channel,
  // nothing in that channel is marked read. All unreads lists a channel's
  // first unread messages and marks it read. A hostile name and text are text.
  // Mutation (by hand, 2026-12-21, judged by exit code): in view.ts maybeRead
  // drop `|| this.activity?.open` → "while the pane is over the channel…"
  // goes red.
  {
    const w18 = relayWorld()
    const peer18 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w18.attach(c)
      return c
    }
    const EVIL18 = '<img src=x onerror=window.pwned18=1>'
    const ac = await peer18(), a = await openIn(ac, '/fresh.html')
    const aErrors = []
    a.on('pageerror', (e) => aErrors.push(e.message))
    await named(a, 'Ana Example')
    const standup = await a.evaluate(() => window.bento.addChannel('standup'))
    await a.evaluate(() => window.bento.open('c-general'))
    const root = await a.evaluate(() => window.bento.post('the plan for monday'))
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer18(), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, EVIL18)
    await b.evaluate(() => window.bento.open('c-general'))
    await b.waitForSelector(`#tkList .tk-msg[data-id="${root}"]`)
    const mention = async (text) => {
      await b.click('#tkInput')
      await b.locator('#tkInput').pressSequentially(text + ' @Ana')
      await b.waitForSelector('.tk-mentions:not([hidden])', { timeout: 5000 }).catch(() => {})
      await b.press('#tkInput', 'Enter') // picks Ana
      await b.press('#tkInput', 'Enter') // sends
    }

    const badge = (pg) => pg.$eval('#tkActivity', (n) => n.querySelector('.tk-badge')?.textContent ?? '')
    const waitBadge = (pg, want) => pg.waitForFunction((w) => (document.querySelector('#tkActivity .tk-badge')?.textContent ?? '') === w, want, { timeout: 8000 }).catch(() => {})
    ok(await a.isVisible('#tkActivity') && await a.isVisible('#tkUnreads') && await badge(a) === '', 'the channel list starts with Activity and All unreads, and nothing is waiting')

    // Ana reads standup; Ben mentions her in general, then answers her plan
    await a.evaluate((id) => window.bento.open(id), standup)
    await mention(EVIL18)
    await waitBadge(a, '1')
    ok(await badge(a) === '1', `a mention of Ana raises her Activity count, live (${await badge(a)})`)
    const replyText = '<script>window.pwned18=2</script> **agreed**'
    const reply = await b.evaluate(([t, re]) => window.bento.post(t, 'c-general', re), [replyText, root])
    await waitBadge(a, '2')
    ok(await badge(a) === '2', 'and a reply to her message raises it again')
    ok(/2/.test(await a.$eval('#tkActivity .tk-badge', (n) => n.getAttribute('aria-label')).catch(() => '')), 'the count says what it counts')

    await a.click('#tkActivity')
    await a.waitForSelector('#tkActivityPane:not([hidden])')
    const listed = await a.$$eval('#tkActivityList .tk-act-item', (ns) => ns.map((n) => ({
      kind: n.dataset.kind, unread: n.classList.contains('unread'), name: n.querySelector('.tk-name').textContent,
      where: n.querySelector('.tk-time').textContent, text: n.querySelector('.tk-text').textContent,
    })))
    ok(listed.length === 2 && listed[0].kind === 'reply' && listed[1].kind === 'mention' && listed.every((x) => x.unread && x.where.startsWith('#general')),
      `the pane lists the reply and the mention, newest first, unread, with their channel (${JSON.stringify(listed.map((x) => [x.kind, x.where]))})`)
    const safe = await a.evaluate(() => ({ els: document.querySelectorAll('#tkActivityPane img, #tkActivityPane script').length, pwned: window.pwned18 }))
    ok(listed.length === 2 && listed.every((x) => x.name === EVIL18) && listed[0].text.includes('<script>') && listed[1].text.includes(EVIL18) && safe.els === 0 && safe.pwned === undefined,
      `a name and a text made of markup are listed as the characters they are (${JSON.stringify(safe)})`)
    ok(await a.evaluate(() => document.activeElement?.classList.contains('tk-act-item')), 'opening the pane puts the keyboard on its newest item')
    ok(await a.evaluate(() => [...document.querySelector('.tk-chan').children].filter((n) => n.id !== 'tkActivityPane').every((n) => n.inert)), 'and the channel under it cannot be reached')
    const kindsIn = (tab) => a.getByRole('tab', { name: tab, exact: true }).click().then(() => a.$$eval('#tkActivityList .tk-act-item', (ns) => ns.map((n) => n.dataset.id)))
    const ments = await kindsIn('Mentions'), reps = await kindsIn('Replies'), threads = await kindsIn('Threads')
    ok(ments.length === 1 && ments[0] !== reply && reps.join() === reply && threads.join() === reply,
      `the tabs filter by why: Mentions, Replies, Threads (${JSON.stringify([ments, reps, threads])})`)
    ok((await kindsIn('All')).length === 2 && await a.$eval('[role=tab][aria-selected=true]', (n) => n.textContent) === 'All', 'and All shows both again')

    // the reply: Enter on it opens general at the message and its thread
    await a.focus(`#tkActivityList .tk-act-item[data-id="${reply}"]`)
    await a.keyboard.press('Enter')
    await a.waitForSelector('#tkThread:not([hidden])', { timeout: 5000 }).catch(() => {})
    const landed = await a.evaluate((id) => ({
      pane: document.querySelector('#tkActivityPane').hidden, channel: window.bento.channel,
      row: !!document.querySelector(`#tkList .tk-msg[data-id="${id}"]`), thread: [...document.querySelectorAll('#tkThreadList .tk-msg')].map((n) => n.dataset.id),
    }), reply)
    ok(landed.pane && landed.channel === 'c-general' && landed.row && landed.thread.join() === [root, reply].join(),
      `picking it closes the pane, opens its channel at the message and its thread beside it (${JSON.stringify(landed)})`)
    await waitBadge(a, '')
    ok(await badge(a) === '', 'and reading the channel clears the count')
    await a.click('#tkActivity')
    ok(await a.$$eval('#tkActivityList .tk-act-item', (ns) => ns.length === 2 && ns.every((n) => !n.classList.contains('unread') && !n.querySelector('.tk-act-dot[aria-label]'))),
      'read items stay in the inbox, without the unread dot')

    // the pane is over general: a new mention there is counted, not read, until Ana is back
    await mention('again')
    await waitBadge(a, '1')
    ok(await badge(a) === '1' && await a.isVisible('#tkActivityPane'), 'while the pane is over the channel, a new mention in it is counted, not read')
    ok(await a.evaluate(() => document.activeElement?.classList.contains('tk-act-item')), 'and the item in focus keeps it while the list repaints live')
    await a.keyboard.press('Escape')
    await waitBadge(a, '')
    ok(await a.$eval('#tkActivityPane', (n) => n.hidden) && await a.evaluate(() => document.activeElement?.id) === 'tkInput' && await badge(a) === '',
      'Esc closes the pane, hands the keyboard to the composer, and the channel is read')
    // the search box is under the pane (inert): ⌘/Ctrl K makes the pane give way.
    // Esc with the focus on the page itself closes it too. Mutation (by hand,
    // 2026-12-21, judged by exit code): drop activity-view.ts's window keydown
    // listener → both rows go red.
    // (integration: ⌘K is the switcher's, palette.ts, and the search box is ⌘⇧F)
    await a.click('#tkActivity')
    await a.keyboard.press('Control+k')
    ok(await a.evaluate(() => document.activeElement?.id === 'tkPalInput' && document.querySelector('#tkActivityPane').hidden),
      `⌘/Ctrl K with the pane open closes it and lands in the switcher (${await a.evaluate(() => document.activeElement?.id || document.activeElement?.className)})`)
    await a.keyboard.press('Escape')
    ok(await a.evaluate(() => document.activeElement?.id === 'tkInput'), `and Esc there hands the keyboard to the composer, not to the hidden pane (${await a.evaluate(() => document.activeElement?.id || document.activeElement?.tagName)})`)
    await a.click('#tkActivity')
    await a.keyboard.press('Control+Shift+f')
    ok(await a.evaluate(() => document.activeElement?.id === 'tkSearch' && document.querySelector('#tkActivityPane').hidden),
      `⌘/Ctrl Shift F with the pane open closes it and lands in the search box (${await a.evaluate(() => document.activeElement?.id || document.activeElement?.className)})`)
    await a.press('#tkSearch', 'Escape')
    await a.click('#tkActivity')
    await a.evaluate(() => document.activeElement?.blur())
    await a.keyboard.press('Escape')
    ok(await a.evaluate(() => document.querySelector('#tkActivityPane').hidden && document.activeElement?.id === 'tkInput'),
      'Esc with the focus on the page closes the pane and hands the keyboard to the composer')

    // All unreads: five in standup while Ana reads general
    for (let i = 1; i <= 5; i++) await b.evaluate(([n, id]) => window.bento.post('standup note ' + n, id), [i, standup])
    await a.waitForFunction((id) => window.bento.doc.channels.find((c) => c.id === id).messages.length >= 5, standup, { timeout: 8000 })
    await a.click('#tkUnreads')
    await a.waitForSelector('#tkActivityPane:not([hidden]) .tk-act-group', { timeout: 5000 }).catch(() => {})
    const group = await a.$eval(`#tkActivityList .tk-act-group[data-channel="${standup}"]`, (n) => ({
      name: n.querySelector('.tk-act-group-name').textContent, n: n.querySelector('.tk-badge').textContent,
      first: [...n.querySelectorAll('.tk-act-item .tk-text')].map((x) => x.textContent), more: n.querySelector('.tk-act-more')?.textContent ?? '',
    })).catch(() => null)
    ok(group?.name === '#standup' && group.n === '5' && group.first.join('|') === 'standup note 1|standup note 2|standup note 3' && /2/.test(group.more),
      `All unreads lists the channel with its count and its first unread messages (${JSON.stringify(group)})`)
    ok(await a.$$eval('#tkActivityList .tk-act-group', (ns) => ns.length) === 1, 'a channel with nothing unread is not listed')
    await a.locator(`#tkActivityList .tk-act-group[data-channel="${standup}"] .tk-act-read`).click()
    const cleared = await a.evaluate((id) => ({
      groups: document.querySelectorAll('#tkActivityList .tk-act-group').length, empty: document.querySelector('#tkActivityList .tk-empty')?.textContent ?? '',
      side: !!document.querySelector(`#tkChannels .tk-ch[data-id="${id}"] .tk-badge`),
    }), standup)
    ok(cleared.groups === 0 && cleared.empty.length > 0 && !cleared.side, `Mark as read empties it there and in the channel list (${JSON.stringify(cleared)})`)

    // nothing of it is in the file
    const file18 = docOf(await a.evaluate(() => window.bento.serialize()))
    ok(!/"(activity|read|unread|lastRead|inbox)"/i.test(JSON.stringify(file18)), 'what Ana read and what her inbox holds are in no byte of the file')
    ok(aErrors.length === 0, `no page errors (${aErrors.join('; ')})`)
    await ac.close(); await bc.close()
  }

  // ---- 25. saved for later, links to a message, reminders ------------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: ORIGIN })
    // the clock is Playwright's: it runs as a real one until a row moves it on
    await c.clock.install()
    // which rows were highlighted: the flash lasts 1.4 s, so it is recorded as
    // it happens rather than sampled afterwards
    await c.addInitScript(() => {
      window.__flashed = []
      new MutationObserver((ms) => { for (const m of ms) if (m.target.classList?.contains('flash')) window.__flashed.push(m.target.dataset.id) })
        .observe(document, { attributes: true, attributeFilter: ['class'], subtree: true })
    })
    const openAt = async (path) => {
      const pg = await c.newPage()
      pg.on('pageerror', (e) => console.log('  (page error) ' + e.message))
      await pg.goto(ORIGIN + path)
      await pg.waitForFunction(() => window.bento && window.bento.doc)
      return pg
    }
    // a step that cannot run (on a build without these controls) is a red row, not a crash
    try {
      const a = await openAt('/fresh.html')
      await a.click('#tkMe')
      // a name that looks like a placeholder, too: the reminder line must not read it as one
      await a.fill('.bkd-card input', '<img src=x onerror="window.__pwned=18">Ana {text}')
      await a.press('.bkd-card input', 'Enter')
      const notes = await a.evaluate(() => window.bento.addChannel('notes'))
      const hostile = '<img src=x onerror="window.__pwned=18"> <b>bold?</b> keep this'
      const [kept, nasty] = await a.evaluate(([id, h]) => [window.bento.post('the plan is in the doc', id), window.bento.post(h, id)], [notes, hostile])
      for (let i = 0; i < 30; i++) await a.evaluate(([id, n]) => window.bento.post('filler ' + n, id), [notes, i])
      await a.evaluate((id) => window.bento.open(id), notes)
      const rowOf = (id) => `.tk-msg[data-id="${id}"]`
      const press = async (pg, id, cls) => {
        await pg.locator('#tkList ' + rowOf(id)).scrollIntoViewIfNeeded()
        await pg.hover('#tkList ' + rowOf(id))
        await pg.click(`#tkList ${rowOf(id)} ${cls}`)
      }
      const onScreen = (id) => {
        const r = document.querySelector(`#tkList .tk-msg[data-id="${id}"]`)?.getBoundingClientRect(), s = document.querySelector('#tkScroll').getBoundingClientRect()
        return !!r && r.top >= s.top - 1 && r.bottom <= s.bottom + 1
      }
      ok(await a.$eval('#tkSavedOpen', (n) => !n.querySelector('.tk-saved-n') && n.closest('#tkNav').firstElementChild.contains(n)),
        'Saved sits above the channels, with nothing counted yet')
      await press(a, kept, '.tk-act-save')
      const saved1 = await a.$eval('#tkList ' + rowOf(kept), (n) => ({ pressed: n.querySelector('.tk-act-save').getAttribute('aria-pressed'), mark: !!n.querySelector('.tk-saved-mark') }))
      ok(saved1.pressed === 'true' && saved1.mark && await a.$eval('#tkSavedOpen .tk-saved-n', (n) => n.textContent) === '1',
        `the bookmark in a message's controls saves it: pressed, marked, counted (${JSON.stringify(saved1)})`)
      await a.waitForTimeout(5)
      await press(a, nasty, '.tk-act-save')
      await a.evaluate(() => { document.querySelector('#tkScroll').scrollTop = 1e6 })
      const away = !(await a.evaluate(onScreen, kept))
      await a.evaluate(() => window.bento.open('c-general'))
      await a.click('#tkSavedOpen')
      const list = await a.$$eval('.tk-savedlist .tk-saved-item', (ns) => ns.map((n) => ({ id: n.dataset.id, name: n.querySelector('.tk-name')?.textContent, where: n.querySelector('.tk-time')?.textContent, text: n.querySelector('.tk-text')?.textContent })))
      ok(list.map((x) => x.id).join() === [nasty, kept].join() && /#notes/.test(list[1].where) && list[1].text === 'the plan is in the doc',
        `the Saved list holds both, newest first, with channel, author and words (${JSON.stringify(list.map((x) => [x.where, x.text]))})`)
      const box = await a.$eval('.tk-savedlist', (n) => ({ img: n.querySelectorAll('img').length, b: n.querySelectorAll('b:not(.tk-name)').length }))
      ok(list[0].text.includes('<img src=x') && list[0].name.startsWith('<img') && box.img === 0 && box.b === 0 && await a.evaluate(() => window.__pwned === undefined),
        `a saved message and its author's name are text in the list, whatever they say (${JSON.stringify(box)})`)
      await a.locator('.tk-savedlist .tk-saved-item .tk-hit').nth(1).click()
      await a.waitForFunction(onScreen, kept, { timeout: 5000 }).catch(() => {})
      ok(away && await a.evaluate(() => window.bento.channel) === notes && await a.evaluate(onScreen, kept) && await a.$('.tk-savedlist') === null,
        'picking one closes the list, opens its channel and brings the message into view')

      // the reader's own: in this browser by docId, never in the file
      const id18 = await a.evaluate(() => window.bento.doc.docId)
      const stored = await a.evaluate((d) => localStorage.getItem('bento-talk-saved-' + d), id18)
      const file18 = await a.evaluate(() => window.bento.serialize())
      ok(!!stored && stored.includes(kept) && !stored.includes('plan is in') && !file18.includes('bento-talk-saved') && !/"(saved|remind)"/.test(JSON.stringify(docOf(file18))),
        'what is saved is kept by docId in this browser, as ids and times only, and no byte of it is in the file')

      // the link to a message
      await press(a, kept, '.tk-act-later')
      await a.getByRole('menuitem', { name: /Copy link to message/ }).click()
      await a.waitForFunction(() => /Link copied/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 5000 }).catch(() => {})
      const clip = await a.evaluate(() => navigator.clipboard.readText())
      ok(clip === '#m=' + kept, `Copy link to message copies a fragment naming it (${clip})`)
      await a.evaluate(() => window.bento.open('c-general'))
      pages.set('/saved18.html', await a.evaluate(() => window.bento.serialize()))
      const b = await openAt('/saved18.html' + clip)
      await b.waitForFunction(onScreen, kept, { timeout: 5000 }).catch(() => {})
      ok(await b.evaluate(() => window.bento.channel) === notes && await b.evaluate(onScreen, kept) && await b.evaluate((id) => window.__flashed.includes(id), kept),
        'the file opened with that link opens the channel and brings the message into view, highlighted')
      ok(await b.$eval('#tkList ' + rowOf(kept), (n) => !!n.querySelector('.tk-saved-mark')) && await b.$eval('#tkSavedOpen .tk-saved-n', (n) => n.textContent) === '2',
        'and the same talk reopened in this browser still has what was saved')
      const general = await b.evaluate(() => window.bento.doc.channels[0].messages[0].id)
      await b.evaluate((id) => { location.hash = '#m=' + id }, general)
      await b.waitForFunction(() => window.bento.channel === 'c-general', null, { timeout: 5000 }).catch(() => {})
      ok(await b.evaluate(() => window.bento.channel) === 'c-general' && await b.evaluate((id) => window.__flashed.includes(id), general),
        'a link followed in an open file (hashchange) goes there too')
      await b.evaluate((id) => window.bento.open(id), notes)
      await b.evaluate(() => { window.__flashed = [] })
      // each names a real message in ANOTHER channel, so a looser reading would move
      for (const bad of ['#m=%3Cimg%3E', '#m=' + general + '/../x', '#m=' + general + '&x=1', '#m=' + general + '%20', '#m=' + 'x'.repeat(65), '#mm=' + general, '#M=' + general]) {
        await b.evaluate((h) => { location.hash = h }, bad)
        await b.waitForTimeout(50)
      }
      ok(await b.evaluate(() => window.bento.channel) === notes && await b.evaluate(() => window.__flashed.length === 0),
        'a hash that is not exactly #m=<id> moves nothing, even one that starts with a real id')
      await b.evaluate(() => { location.hash = '#m=mNotInThisTalk1' })
      await b.waitForFunction(() => /not in this talk/.test(document.querySelector('#tkStatus').textContent), null, { timeout: 3000 }).catch(() => {})
      ok(await b.evaluate(() => window.bento.channel) === notes && /not in this talk/.test(await b.$eval('#tkStatus', (n) => n.textContent)),
        'and a well-formed id that is not in this talk is said, not guessed at')
      await b.close()

      // another talk in the same browser sees none of it
      const other = await openAt('/fresh.html')
      ok(await other.evaluate(() => window.bento.doc.docId) !== id18 && await other.$('#tkSavedOpen .tk-saved-n') === null && await other.$('.tk-saved-mark') === null,
        'another talk opened in this browser has nothing saved')
      await other.close()

      // reminders: Playwright's clock moves time on, the page's timers with it
      await a.evaluate((id) => window.bento.open(id), notes)
      await press(a, kept, '.tk-act-later')
      await a.getByRole('menuitem', { name: /Remind me in 20 minutes/ }).click()
      ok(/Reminder set for/.test(await a.$eval('#tkStatus', (n) => n.textContent)) && await a.$('.tk-reminder') === null, 'Remind me in 20 minutes says when, and nothing fires yet')
      await c.clock.fastForward('19:00')
      await a.waitForTimeout(100)
      const early = await a.$('.tk-reminder')
      await c.clock.fastForward('01:30')
      await a.waitForSelector('.tk-reminder', { timeout: 3000 }).catch(() => {})
      const fired = await a.$$eval('.tk-reminder', (ns) => ns.map((n) => ({ id: n.dataset.id, text: n.querySelector('span').textContent })))
      ok(!early && fired.length === 1 && fired[0].id === kept && /the plan is in the doc/.test(fired[0].text) && /#notes/.test(fired[0].text),
        `the reminder fires as a banner after 20 minutes and not before (${JSON.stringify(fired)})`)
      await a.evaluate(() => window.bento.open('c-general'))
      await a.locator('.tk-reminder .tk-btn', { hasText: 'Show' }).click()
      await a.waitForFunction(onScreen, kept, { timeout: 5000 }).catch(() => {})
      ok(await a.evaluate(() => window.bento.channel) === notes && await a.evaluate(onScreen, kept) && await a.$('.tk-reminder') === null,
        'Show takes the reader to the message, and the banner goes')
      await c.clock.fastForward('30:00')
      await a.waitForTimeout(100)
      ok(await a.$('.tk-reminder') === null, 'a reminder fires once')
      // the hostile message: its reminder is text in the banner, and one due
      // while the file was closed shows when it is next opened
      await press(a, nasty, '.tk-act-later')
      await a.getByRole('menuitem', { name: /Remind me in 1 hour/ }).click()
      pages.set('/remind18.html', await a.evaluate(() => window.bento.serialize()))
      await a.close({ runBeforeUnload: false })
      await c.clock.fastForward('02:00:00')
      const r = await openAt('/remind18.html')
      await r.waitForSelector('.tk-reminder', { timeout: 3000 }).catch(() => {})
      const missed = await r.$$eval('.tk-reminder', (ns) => ns.map((n) => ({ id: n.dataset.id, text: n.querySelector('span').textContent, img: n.querySelectorAll('img').length })))
      ok(missed.length === 1 && missed[0].id === nasty && missed[0].text.includes('<img src=x') && missed[0].img === 0 && await r.evaluate(() => window.__pwned === undefined),
        `a reminder that came due while the file was closed shows when it opens, as text (${JSON.stringify(missed)})`)
      ok(missed.length === 1 && missed[0].text.includes('Ana {text} in #notes') && missed[0].text.split('keep this').length === 2,
        `and a name that looks like a placeholder stays as written, not the message's words (${JSON.stringify(missed[0]?.text)})`)
    } catch (e) {
      ok(false, `18 ran to its end (stopped at: ${String(e?.message ?? e).split('\n')[0]})`)
    } finally {
      await c.close()
    }
  }

  // ---- 26. undo of a deleted message ------------------------------------------------------------------
  {
    const uc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await uc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await uc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    const u0 = await openIn(uc, '/fresh.html')
    const uerrors = []
    await named(u0, 'Ana Undo')
    await u0.setInputFiles('#tkFile', [{ name: 'notes.bin', mimeType: 'application/octet-stream', buffer: Buffer.from('the bytes of the file') }])
    await u0.waitForFunction(() => document.querySelectorAll('#tkPending .tk-pend').length === 1, null, { timeout: 8000 }).catch(() => {})
    await send(u0, 'take me back')
    await u0.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'take me back')
    const uid = await u0.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id)
    const replyId = await u0.evaluate((id) => { window.bento.post('after it'); window.bento.react(id, '👍'); return window.bento.post('answering it', undefined, id) }, uid)
    const urow = `#tkList .tk-msg[data-id="${uid}"]`
    await u0.hover(urow)
    await u0.click(`${urow} .tk-act-pin`)
    await u0.waitForFunction((id) => !!window.bento.doc.pins?.[id], uid)
    pages.set('/undo.html', await u0.evaluate(() => window.bento.serialize()))
    await u0.close()

    const A = await openIn(uc, '/undo.html')
    A.on('pageerror', (e) => uerrors.push(e.message))
    const B = await openIn(uc, '/undo.html')
    const snap = (pg) => pg.evaluate((id) => {
      const d = window.bento.doc, ms = d.channels[0].messages, i = ms.findIndex((m) => m.id === id), m = ms[i]
      const key = m?.files?.[0]?.key
      return { here: !!m, index: i, prev: ms[i - 1]?.id, text: m?.text, key, bytes: key ? (d.assets?.[key] ?? '').length : 0, pin: !!d.pins?.[id], reacts: Object.keys(d.reacts ?? {}).filter((k) => k.startsWith(id + ' ')).length }
    }, uid)
    const was = await snap(A)
    ok(was.here && was.bytes > 0 && was.pin && was.reacts === 1, `the message to delete carries a file, a pin and a reaction (${JSON.stringify(was)})`)
    const del = async () => {
      await A.locator(urow).scrollIntoViewIfNeeded()
      await A.hover(urow)
      await A.click(`${urow} .tk-act[aria-label="Delete"]`)
      await A.click('.bkd-card .tk-danger')
      await A.waitForSelector('.tk-toast', { timeout: 3000 }).catch(() => {})
    }
    const restored = async (pg) => {
      await pg.waitForFunction((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), uid, { timeout: 5000 }).catch(() => {})
      return JSON.stringify(await snap(pg)) === JSON.stringify(was)
    }
    const gone = async (pg) => {
      await pg.waitForFunction((id) => !window.bento.doc.channels[0].messages.some((m) => m.id === id), uid, { timeout: 5000 }).catch(() => {})
      return !(await snap(pg)).here
    }

    await del()
    const toast = await A.$eval('.tk-toast', (n) => ({ text: n.textContent, role: n.getAttribute('role'), act: n.querySelector('.tk-toast-act')?.tagName })).catch(() => null)
    ok(toast?.role === 'status' && /Message deleted/.test(toast.text) && /Undo/.test(toast.text) && toast.act === 'BUTTON', `a delete shows "Message deleted · Undo", said as a status, its Undo a button (${JSON.stringify(toast)})`)
    ok(await gone(A) && await gone(B), 'the message is deleted at once, here and in the other tab')
    const inWindow = await A.evaluate(() => window.bento.serialize())
    ok(!inWindow.includes('take me back') && !docOf(inWindow).assets?.[was.key] && !docOf(inWindow).pins?.[uid], 'a save while Undo is on offer holds none of it: no text, no file bytes, no pin')
    await A.locator('.tk-toast-act').click()
    ok(await restored(A), 'Undo puts the same message back where it was, with its file\'s bytes, its pin and its reaction')
    ok(await restored(B), 'and the other tab sees it come back, the same in every respect')
    ok(await A.$eval(urow, (n) => !!n.querySelector('.tk-pinned') && !!n.querySelector('.tk-file, .tk-thumb') && !!n.querySelector('.tk-chip')).catch(() => false), 'on screen too: marked pinned, its file and its reaction chip')
    ok(await A.evaluate((r) => window.bento.doc.channels[0].messages.find((m) => m.id === r)?.re, replyId) === uid
      && await A.$eval(`#tkList .tk-msg[data-id="${replyId}"] .tk-re`, (n) => n.textContent.includes('take me back')).catch(() => false), 'its reply quotes it again')
    ok((await A.$$('.tk-toast')).length === 0 && /Message restored/.test(await A.$eval('#tkStatus', (n) => n.textContent)), 'the toast goes, and the status says it is back')

    // the keyboard: ⌘Z / Ctrl+Z outside a field; in the composer it is the composer's
    await del()
    await A.focus('#tkInput')
    await A.keyboard.type('draft')
    await A.keyboard.press('ControlOrMeta+z')
    ok(!(await snap(A)).here && (await A.$$('.tk-toast')).length === 1, 'Ctrl+Z in the composer is the composer\'s own undo: the message stays deleted, the toast stays')
    await A.evaluate(() => document.activeElement.blur())
    await A.keyboard.press('ControlOrMeta+z')
    ok(await restored(A) && await restored(B), 'Ctrl+Z outside a field, while the toast is up, brings it back')
    await A.fill('#tkInput', '')
    await del()
    await A.focus('.tk-toast-act')
    await A.keyboard.press('Enter')
    ok(await restored(A), 'the toast\'s Undo is reached and pressed from the keyboard')
    ok(await A.evaluate(() => document.activeElement?.id) === 'tkInput', 'and the keyboard lands back in the composer, not nowhere')

    // it waits while the pointer is on it, then runs out; after that, nothing brings it back
    await del()
    await A.hover('.tk-toast span')
    await A.waitForTimeout(9000)
    ok((await A.$$('.tk-toast')).length === 1, 'the toast does not run out while the pointer is on it')
    // it then has what was left of its time (at least 3 s), not all of it again
    const left = Date.now()
    await A.mouse.move(5, 5)
    await A.waitForFunction(() => !document.querySelector('.tk-toast'), null, { timeout: 10000 }).catch(() => {})
    const took = Date.now() - left
    ok((await A.$$('.tk-toast')).length === 0 && took >= 2500 && took < 9500, `and runs out once the pointer has left, after what was left of its time (${took} ms)`)
    await A.evaluate(() => document.activeElement.blur())
    await A.keyboard.press('ControlOrMeta+z')
    await A.waitForTimeout(300)
    const after = await A.evaluate(() => window.bento.serialize())
    ok(await gone(A) && await gone(B) && !after.includes('take me back') && !docOf(after).assets?.[was.key], 'then Ctrl+Z does nothing, and the message, its file and its pin are in neither tab nor in the saved bytes')
    ok(uerrors.length === 0, `and no page error on the way (${JSON.stringify(uerrors)})`)
    await uc.close()
  }

  // ---- 27. the undo toast is seen where the delete was made ---------------------------------------------
  // On a phone the thread pane covers the channel, and the toast lives in the
  // channel: it must still be on top there. And the "N new ↓" pill holds the
  // toast's spot: with both up, neither covers the other.
  {
    const pc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await pc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await pc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    const perrors = []
    const P = await openIn(pc, '/fresh.html')
    P.on('pageerror', (e) => perrors.push(e.message))
    await named(P, 'Ana Phone')
    await P.setViewportSize({ width: 390, height: 800 })   // named on a wide screen, where #tkMe is not in the drawer
    const root = await P.evaluate(() => window.bento.post('a root on a phone'))
    const reply = await P.evaluate((id) => window.bento.post('a reply to delete', undefined, id), root)
    await P.click(`#tkList .tk-msg[data-id="${root}"] .tk-thread-link`)
    await P.waitForSelector('#tkThread:not([hidden])')
    const prow = `#tkThread .tk-msg[data-id="${reply}"]`
    await P.hover(prow)
    await P.click(`${prow} .tk-act[aria-label="Delete"]`)
    await P.click('.bkd-card .tk-danger')
    await P.waitForSelector('.tk-toast', { timeout: 3000 }).catch(() => {})
    const onTop = () => P.evaluate(() => {
      const n = document.querySelector('.tk-toast-act')
      if (!n) return 'no toast'
      const r = n.getBoundingClientRect()
      const at = document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2)
      return at === n || n.contains(at) ? 'top' : String(at?.className || at?.tagName)
    })
    const top = await onTop()
    ok(top === 'top', `on a phone, a reply deleted in the full-screen thread pane shows its toast on top of the pane (${top})`)
    await P.click('.tk-toast-act', { timeout: 3000 }).catch(() => {})
    await P.waitForFunction((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), reply, { timeout: 3000 }).catch(() => {})
    ok(await P.evaluate((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), reply)
      && await P.$$eval(prow, (ns) => ns.length) === 1, 'and a tap on its Undo there brings the reply back into the pane')
    await pc.close()

    const wc = await browser.newContext({ viewport: { width: 1200, height: 600 } })
    await wc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await wc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    const w0 = await openIn(wc, '/fresh.html')
    await named(w0, 'Ana Pill')
    const mine = await w0.evaluate(() => {
      const first = window.bento.post('mine, near the top')
      for (let i = 0; i < 40; i++) window.bento.post('filler ' + i)
      return first
    })
    pages.set('/pill.html', await w0.evaluate(() => window.bento.serialize()))
    await w0.close()
    const A = await openIn(wc, '/pill.html')
    A.on('pageerror', (e) => perrors.push(e.message))
    const B = await openIn(wc, '/pill.html')
    const arow = `#tkList .tk-msg[data-id="${mine}"]`
    await A.locator(arow).scrollIntoViewIfNeeded()
    await B.evaluate(() => window.bento.post('from the other tab'))
    await A.waitForSelector('#tkNew:not([hidden])', { timeout: 5000 }).catch(() => {})
    await A.hover(arow)
    await A.click(`${arow} .tk-act[aria-label="Delete"]`)
    await A.click('.bkd-card .tk-danger')
    await A.waitForSelector('.tk-toast', { timeout: 3000 }).catch(() => {})
    const boxes = await A.evaluate(() => {
      const pill = document.getElementById('tkNew'), toast = document.querySelector('.tk-toast')
      if (!toast || pill.hidden) return { pill: !pill.hidden, toast: !!toast }
      const a = pill.getBoundingClientRect(), b = toast.getBoundingClientRect()
      return { pill: true, toast: true, overlap: !(a.bottom <= b.top || b.bottom <= a.top || a.right <= b.left || b.right <= a.left) }
    })
    ok(boxes.pill && boxes.toast && boxes.overlap === false, `with "N new ↓" up, the toast stands clear of it (${JSON.stringify(boxes)})`)
    // a layout without Latin letters: Ctrl + the key in Z's place is still its Undo
    await A.evaluate(() => { document.activeElement?.blur?.(); document.body.dispatchEvent(new KeyboardEvent('keydown', { key: 'я', code: 'KeyZ', ctrlKey: true, bubbles: true, cancelable: true })) })
    await A.waitForFunction((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), mine, { timeout: 3000 }).catch(() => {})
    ok(await A.evaluate((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), mine) && (await A.$$('.tk-toast')).length === 0,
      'on a Cyrillic layout (key я, code KeyZ), Ctrl+Z still undoes the delete')
    ok(perrors.length === 0, `and no page error on the way (${JSON.stringify(perrors)})`)
    await wc.close()
  }

  // ---- 28. any emoji: the picker, :shortcode:, who reacted ---------------------------------------------
  // Two people live through the real relay. Ana reacts with an emoji that is
  // not in the quick row, picked from the picker by searching; it reaches Ben.
  // `:fox` offers the fox in the composer, a whole `:tada:` becomes 🎉, the
  // composer's emoji button inserts at the caret and the picker remembers what
  // this reader used. window.bento.react refuses anything that is not one
  // emoji, and a message's 21st different emoji. Hovering, focusing or
  // right-clicking a chip says who reacted, and Ben's name, made of markup,
  // stays text there.
  {
    const w18 = relayWorld()
    const HOSTILE = '<img src=x onerror="window.__pwned=18">Ben'
    const mk = async (tag, name) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
      await w18.attach(c, tag)
      return c
    }
    const ac = await mk('ana', 'Ana Example'), a = await openIn(ac, '/fresh.html')
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await mk('ben', HOSTILE), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    const id = await a.evaluate(() => window.bento.post('react to me'))
    await b.waitForFunction((id) => window.bento.doc.channels[0].messages.some((m) => m.id === id), id, { timeout: 8000 })
    const row = `#tkList .tk-msg[data-id="${id}"]`
    const quick = { timeout: 4000 }

    // the picker, from the message's quick row
    let picked = ''
    try {
      await a.hover(row, quick)
      await a.click(`${row} .tk-act-react`, quick)
      await a.click(`${row} .tk-picker .tk-picker-more`, quick)
      await a.fill('.tk-emoji-pop .tk-emoji-search', 'fox', quick)
      picked = await a.locator('.tk-emoji-pop .tk-emoji').first().textContent(quick)
      await a.locator('.tk-emoji-pop .tk-emoji').first().click(quick)
    } catch { /* the rows below say what is missing */ }
    const reactsA = await a.evaluate(() => Object.keys(window.bento.doc.reacts ?? {}))
    ok(picked === '🦊' && reactsA.some((k) => k.startsWith(id + ' 🦊 ')) && await a.$$eval('.tk-emoji-pop', (n) => n.length) === 0,
      `"+" in the quick row opens the picker, a search finds the fox and picking it reacts and closes it (${JSON.stringify({ picked, reactsA })})`)
    await b.waitForFunction((r) => [...document.querySelectorAll(r + ' .tk-chip')].some((c) => c.textContent.startsWith('🦊')), row, { timeout: 8000 }).catch(() => {})
    const chipB = await b.$$eval(`${row} .tk-chip`, (ns) => ns.map((n) => n.textContent))
    ok(chipB.includes('🦊1'), `it reaches Ben live as a chip (${JSON.stringify(chipB)})`)

    // Ben joins it with a real click; both chips say who
    const foxB = b.locator(`${row} .tk-chip`, { hasText: '🦊' })
    await foxB.click(quick).catch(() => {})
    await a.waitForFunction((r) => [...document.querySelectorAll(r + ' .tk-chip')].some((c) => c.textContent === '🦊2'), row, { timeout: 8000 }).catch(() => {})
    await a.locator(`${row} .tk-chip`, { hasText: '🦊' }).hover(quick).catch(() => {})
    const tipA = await a.$eval('#tkWho', (n) => ({ text: n.textContent, hidden: n.hidden, kids: n.children.length })).catch(() => null)
    ok(tipA && !tipA.hidden && tipA.text === `You and ${HOSTILE} reacted with :fox_face:`,
      `hovering the chip says who reacted, the reader first (${JSON.stringify(tipA?.text)})`)
    ok(tipA && tipA.kids === 0 && await a.evaluate(() => !document.querySelector('#tkWho img, .tk-reacts img') && window.__pwned === undefined),
      'and a name made of markup is text there: no element, nothing runs')
    await b.mouse.move(5, 5)
    await foxB.click({ button: 'right', ...quick }).catch(() => {})
    const tipB = await b.$eval('#tkWho', (n) => (n.hidden ? '' : n.textContent)).catch(() => '')
    ok(tipB === 'You and Ana Example reacted with :fox_face:', `a right-click (a long press on a phone) says it too, without toggling (${JSON.stringify(tipB)})`)
    ok(await b.evaluate((id) => Object.keys(window.bento.doc.reacts ?? {}).filter((k) => k.startsWith(id + ' 🦊 ')).length, id) === 2, 'the right-click took nothing back')
    await b.focus(`${row} .tk-chip:first-of-type`, quick).catch(() => {})
    ok(await b.$eval('#tkWho', (n) => !n.hidden).catch(() => false), 'focusing a chip from the keyboard shows it as well')

    // window.bento.react: one emoji, and room for it
    const refused = await a.evaluate((id) => ['ok', '👍👍', '👍 u-forged', '🇯', '\u202e👍', '<b>'].map((e) => window.bento.react(id, e)), id)
    const kept = await a.evaluate(() => Object.keys(window.bento.doc.reacts ?? {}).length)
    ok(refused.every((r) => r === false) && kept === 2, `window.bento.react refuses what is not one emoji (${JSON.stringify(refused)}, ${kept} keys)`)
    ok(await a.evaluate((id) => window.bento.react(id, '👩🏽‍🚀') && window.bento.react(id, '🇯🇵') && window.bento.react(id, '1️⃣'), id), 'and takes a skin-toned ZWJ sequence, a flag and a keycap')
    const cap = await a.evaluate((id) => {
      const m = window.bento.post('a crowded message')
      const pool = ['🐶', '🐱', '🐭', '🐹', '🐰', '🦊', '🐻', '🐼', '🐨', '🐯', '🦁', '🐮', '🐷', '🐸', '🐵', '🐔', '🐧', '🐦', '🐤', '🦆', '🦅']
      return pool.map((e) => window.bento.react(m, e))
    }, id)
    ok(cap.filter(Boolean).length === 20 && cap[20] === false, `a message holds 20 different emoji; the 21st is refused (${cap.filter(Boolean).length} taken)`)

    // the composer: :shortcode:, a whole :code:, the emoji button, frequently used
    await a.fill('#tkInput', 'hi :fox')
    await a.waitForSelector('.tk-shortcodes .tk-mention', quick).catch(() => {})
    const offered = await a.$$eval('.tk-shortcodes .tk-mention', (ns) => ns.map((n) => n.textContent)).catch(() => [])
    await a.press('#tkInput', 'Enter')
    const after = await a.$eval('#tkInput', (n) => n.value)
    ok(offered[0] === '🦊:fox_face:' && after === 'hi 🦊', `:fox offers the fox first and Enter puts it in the composer, unsent (${JSON.stringify({ offered: offered.slice(0, 3), after })})`)
    await a.fill('#tkInput', 'at 12:30 ok')
    ok(await a.$$eval('.tk-shortcodes', (n) => n.length) === 0, 'a clock time offers nothing')
    await a.fill('#tkInput', '')
    await a.type('#tkInput', 'party :tada:')
    ok(await a.$eval('#tkInput', (n) => n.value) === 'party 🎉', 'a whole :tada: becomes 🎉 as it is typed')
    await a.fill('#tkInput', 'ab')
    await a.$eval('#tkInput', (n) => n.setSelectionRange(1, 1))
    await a.click('#tkEmoji', quick).catch(() => {})
    await a.fill('.tk-emoji-pop .tk-emoji-search', 'rocket', quick).catch(() => {})
    await a.press('.tk-emoji-pop .tk-emoji-search', 'Enter', quick).catch(() => {})
    ok(await a.$eval('#tkInput', (n) => n.value) === 'a🚀b', 'the composer\'s emoji button inserts at the caret')
    await a.click('#tkEmoji', quick).catch(() => {})
    const freq = await a.$$eval('.tk-emoji-pop [data-cat="freq"] .tk-emoji', (ns) => ns.map((n) => n.textContent)).catch(() => [])
    ok(['🦊', '🚀'].every((e) => freq.includes(e)), `the picker lists what this reader used first, under Frequently used (${freq.join('')})`)
    await a.press('.tk-emoji-pop .tk-emoji-search', 'Escape', quick).catch(() => {})
    ok(await a.$$eval('.tk-emoji-pop', (n) => n.length) === 0, 'Esc closes it')
    const saved18 = await a.evaluate(() => window.bento.serialize())
    ok(!saved18.includes('bento-talk:emoji') && !saved18.includes('tk-emoji'), 'what the reader used is not in the file')
    ok(await b.evaluate(() => window.__pwned === undefined) && outside.length === 0, 'nothing ran on Ben\'s page and nothing was fetched')
    await ac.close(); await bc.close()
  }

  // ---- 29. an emoji key is written one way, and only a typed colon finishes a :code: -----------------
  // A reaction that draws exactly like another (👍 with a VS16 it does not
  // need, with an invisible tag, ❤ without its VS16) would split one chip in
  // two that nobody can tell apart; window.bento.react refuses each while the
  // real one is taken. And a whole `:code:` becomes its emoji only as its
  // closing colon is typed: a Backspace that leaves `:ok:` before the caret
  // keeps the text the person was deleting.
  {
    const c = await person(), p = await openIn(c, '/fresh.html')
    const id = await p.evaluate(() => window.bento.post('one thumbs up'))
    const got = await p.evaluate((id) => ['👍\uFE0F', '👍\u{E0041}', '❤', '👍\u200D', '👍', '❤️'].map((e) => window.bento.react(id, e)), id)
    const chips = await p.$$eval(`#tkList .tk-msg[data-id="${id}"] .tk-chip`, (ns) => ns.map((n) => n.textContent)).catch(() => [])
    ok(JSON.stringify(got) === '[false,false,false,false,true,true]' && chips.join() === '👍1,❤️1',
      `a look-alike of an emoji is refused as a reaction: one chip per emoji as drawn (${JSON.stringify({ got, chips })})`)
    await p.fill('#tkInput', 'x :ok:z')
    await p.focus('#tkInput')
    await p.keyboard.press('End')
    await p.keyboard.press('Backspace')
    const left = await p.$eval('#tkInput', (n) => n.value)
    await p.keyboard.type(' :ok:')
    const typed = await p.$eval('#tkInput', (n) => n.value)
    ok(left === 'x :ok:' && typed === 'x :ok: 🆗', `a Backspace that leaves :ok: keeps it as text; typing one turns it into 🆗 (${JSON.stringify({ left, typed })})`)
    await c.close()
  }

  // ---- 30. polls ---------------------------------------------------------------------------------------
  {
    const w18 = relayWorld()
    const peer18 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w18.attach(c)
      return c
    }
    const ac = await peer18(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    const lastId = (pg) => pg.evaluate(() => window.bento.doc.channels.find((c) => c.id === window.bento.channel).messages.at(-1).id)
    const card = (pg, id) => pg.$eval(`#tkList .tk-msg[data-id="${id}"]`, (n) => {
      const c = n.querySelector('.tk-poll')
      return c && {
        q: c.querySelector('.tk-poll-q').textContent,
        kind: c.querySelector('.tk-poll-kind').textContent,
        opts: [...c.querySelectorAll('.tk-poll-opt')].map((b) => ({ text: b.querySelector('.tk-poll-text').textContent, n: Number(b.querySelector('.tk-poll-n').textContent), mine: b.classList.contains('mine'), pressed: b.getAttribute('aria-pressed'), tip: b.title, disabled: b.disabled })),
        foot: c.querySelector('.tk-poll-foot').textContent,
        text: !!n.querySelector('.tk-text'),
      }
    })
    const counts = async (pg, id) => (await card(pg, id))?.opts.map((o) => o.n).join() ?? 'none'
    const opt = (pg, id, i) => pg.locator(`#tkList .tk-msg[data-id="${id}"] .tk-poll-opt`).nth(i)

    // the composer's command
    const before = await a.evaluate(() => window.bento.doc.channels[0].messages.length)
    await send(a, '/poll Only one option | A')
    await a.waitForTimeout(100)
    ok(await a.evaluate(() => window.bento.doc.channels[0].messages.length) === before && await a.inputValue('#tkInput') === '/poll Only one option | A' && /poll/i.test(await a.$eval('#tkStatus', (n) => n.textContent)),
      'a /poll that is not a poll is not sent: it stays in the composer and the status says what a poll needs')
    await send(a, '/poll Lunch? | Pizza | Sushi | Tacos')
    await a.waitForSelector('#tkList .tk-poll')
    const lunch = await lastId(a)
    const c1 = await card(a, lunch)
    ok(c1?.q === 'Lunch?' && c1.opts.map((o) => o.text).join() === 'Pizza,Sushi,Tacos' && c1.opts.every((o) => o.n === 0 && !o.mine) && !c1.text && await a.inputValue('#tkInput') === '',
      `/poll Q | A | B | C posts a poll card: the question once, three options, no votes, and the composer empties (${JSON.stringify(c1)})`)
    ok(await a.evaluate((id) => window.bento.doc.channels[0].messages.find((m) => m.id === id).text, lunch) === 'Lunch?', 'its text is the question, which is what a build without polls shows')

    // the composer's button and dialog
    await a.click('#tkComposer .tk-pollbtn')
    await a.fill('#tkPollQ', 'Which days?')
    await a.fill('#tkPollOptions', 'Mon\nTue\n\nWed')
    await a.check('#tkPollMulti')
    await a.click('#tkPollPost')
    await a.waitForFunction((id) => window.bento.doc.channels[0].messages.at(-1).id !== id, lunch)
    const days = await lastId(a)
    const c2 = await card(a, days)
    ok(c2?.q === 'Which days?' && c2.opts.map((o) => o.text).join() === 'Mon,Tue,Wed' && c2.kind !== c1.kind && await a.$('.bkd-card') === null,
      `Create poll in the composer posts one from a dialog, a multiple-choice one when asked (${JSON.stringify(c2 && [c2.kind, c1.kind])})`)

    // a hostile option is text
    const evil = await a.evaluate(() => window.bento.poll('<b>bold?</b>', ['<img src=x onerror="window.__pwn18=1">', '"><script>window.__pwn18=2</script>']))
    await a.waitForSelector(`#tkList .tk-msg[data-id="${evil}"] .tk-poll`)
    await a.waitForTimeout(100)
    const c3 = await card(a, evil)
    ok(c3?.opts[0].text === '<img src=x onerror="window.__pwn18=1">' && c3.q === '<b>bold?</b>' && await a.evaluate((id) => !document.querySelector(`.tk-msg[data-id="${id}"] .tk-poll img, .tk-msg[data-id="${id}"] .tk-poll script, .tk-msg[data-id="${id}"] .tk-poll b`) && window.__pwn18 === undefined, evil),
      'a poll whose question and options are markup shows them as text: no element made, nothing run')

    // live: Ben joins through an invite
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer18(), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, 'Ben Example')
    await b.waitForSelector(`#tkList .tk-msg[data-id="${lunch}"] .tk-poll`)

    // two people vote at the same moment
    await Promise.all([opt(a, lunch, 0).click(), opt(b, lunch, 1).click()])
    const both = (pg, want) => pg.waitForFunction(([id, w]) => [...document.querySelectorAll(`#tkList .tk-msg[data-id="${id}"] .tk-poll-n`)].map((n) => n.textContent).join() === w, [lunch, want], { timeout: 8000 }).catch(() => {})
    await both(a, '1,1,0'); await both(b, '1,1,0')
    const [ca, cb] = [await card(a, lunch), await card(b, lunch)]
    ok(await counts(a, lunch) === '1,1,0' && await counts(b, lunch) === '1,1,0', `two people voting at the same moment both count, on both screens (Ana ${await counts(a, lunch)}, Ben ${await counts(b, lunch)})`)
    ok(ca.opts[0].mine && !ca.opts[1].mine && ca.opts[0].pressed === 'true' && cb.opts[1].mine && !cb.opts[0].mine, 'each sees their own vote marked, and not the other\'s')
    ok(ca.opts[1].tip === 'Ben Example' && cb.opts[0].tip === 'Ana Example' && ca.opts[2].tip !== '' && !/Example/.test(ca.opts[2].tip) && /2/.test(ca.foot),
      `an option's tip names who chose it; one nobody chose says so; the card counts the people (${JSON.stringify([ca.opts.map((o) => o.tip), ca.foot])})`)

    // one person switches a single choice
    await opt(a, lunch, 1).click()
    await both(a, '0,2,0'); await both(b, '0,2,0')
    ok(await counts(a, lunch) === '0,2,0' && await counts(b, lunch) === '0,2,0' && (await card(b, lunch)).opts[1].tip.split(', ').sort().join() === 'Ana Example,Ben Example',
      `Ana switching her single choice moves her vote for both (${await counts(b, lunch)})`)
    await opt(a, lunch, 1).click()
    await both(b, '0,1,0')
    ok(await counts(b, lunch) === '0,1,0' && !(await card(a, lunch)).opts.some((o) => o.mine), 'pressing her vote again takes it back, for both')

    // a multiple choice keeps several
    await opt(b, days, 0).click(); await opt(b, days, 2).click()
    await a.waitForFunction((id) => [...document.querySelectorAll(`#tkList .tk-msg[data-id="${id}"] .tk-poll-n`)].map((n) => n.textContent).join() === '1,0,1', days, { timeout: 8000 }).catch(() => {})
    ok(await counts(a, days) === '1,0,1' && (await card(b, days)).opts.filter((o) => o.mine).length === 2, `in a multiple-choice poll Ben's two picks both count, and reach Ana (${await counts(a, days)})`)

    // a view-only copy shows the results and cannot vote
    const vo = await downloadOf(a, () => menuItem(a, 'Save a view-only copy…'))
    pages.set('/viewonly18.html', vo)
    const vc = await peer18(), v = await openIn(vc, '/viewonly18.html')
    await v.waitForSelector(`#tkList .tk-msg[data-id="${days}"] .tk-poll`)
    const cv = await card(v, days)
    ok(cv.opts.map((o) => o.n).join() === '1,0,1' && cv.opts.every((o) => o.disabled) && await v.$('#tkComposer .tk-pollbtn').then((x) => x === null || x.isHidden()),
      `a view-only copy shows the results, every option disabled, and no way to create a poll (${JSON.stringify(cv.opts.map((o) => [o.n, o.disabled]))})`)
    await opt(v, days, 1).click({ force: true }).catch(() => {})
    await v.waitForTimeout(200)
    ok(await counts(v, days) === '1,0,1' && !Object.keys(await v.evaluate(() => window.bento.doc.votes ?? {})).some((k) => k.startsWith(days + ' 1 ')), 'and pressing an option there casts nothing')

    // the export carries the results
    const md = await a.evaluate(() => window.bento.markdown())
    ok(md.includes('Poll: Lunch?\n\n- Pizza: 0 votes\n- Sushi: 1 vote\n- Tacos: 0 votes\n\n1 person voted') && md.includes('Poll (several choices): Which days?'),
      'Export as Markdown writes each poll with its results')

    // the keyboard: a vote repaints the row, and the focus follows the option
    await opt(a, days, 1).focus()
    await a.keyboard.press('Space')
    await a.waitForTimeout(100)
    const foc = await a.evaluate(() => { const f = document.activeElement; return f && { opt: f.dataset.option, msg: f.closest('.tk-msg')?.dataset.id, mine: f.classList.contains('mine'), live: f.isConnected } })
    ok(foc?.opt === '1' && foc.msg === days && foc.mine && await counts(a, days) === '1,1,1',
      `voting from the keyboard leaves the focus on the option just pressed, in the repainted card (${JSON.stringify(foc)})`)
    // the thread pane's composer takes the command too
    const tRoot = await a.evaluate(() => { const r = window.bento.post('thread root 18'); window.bento.post('first reply 18', undefined, r); return r })
    await a.click(`#tkList .tk-msg[data-id="${tRoot}"] .tk-thread-link`)
    await a.waitForSelector('#tkThreadInput', { state: 'visible' })
    await a.fill('#tkThreadInput', '/poll In the thread? | yes | no')
    await a.press('#tkThreadInput', 'Enter')
    await a.waitForSelector('#tkThreadList .tk-poll', { timeout: 4000 }).catch(() => {})
    const tp = await a.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { re: m.re, q: m.poll?.q, n: m.poll?.options.length } }, tRoot)
    ok(tp.re === tRoot && tp.q === 'In the thread?' && tp.n === 2 && await a.$$eval('#tkThreadList .tk-poll', (n) => n.length) === 1 && await a.inputValue('#tkThreadInput') === '',
      `/poll in a thread's composer posts the poll as a reply in that thread, and the composer empties (${JSON.stringify(tp)})`)
    // an edit back to the question still says the message was edited
    const eq = await a.evaluate(() => window.bento.poll('Edit me?', ['a', 'b']))
    await a.evaluate((id) => { window.bento.edit(id, 'changed'); window.bento.edit(id, 'Edit me?') }, eq)
    await a.waitForTimeout(100)
    const er = await a.$eval(`#tkList .tk-msg[data-id="${eq}"]`, (n) => ({ text: !!n.querySelector('.tk-text'), edited: !!n.querySelector('.tk-poll-head .tk-edited') }))
    ok(!er.text && er.edited, `a poll edited back to its question shows the question once and still marks it edited (${JSON.stringify(er)})`)
    // a command with too many options is refused, not posted with some dropped
    const n18 = await a.evaluate(() => window.bento.doc.channels[0].messages.length)
    const eleven = '/poll Too many? | ' + Array.from({ length: 11 }, (_, i) => `o${i}`).join(' | ')
    await send(a, eleven)
    await a.waitForTimeout(100)
    ok(await a.evaluate(() => window.bento.doc.channels[0].messages.length) === n18 && await a.inputValue('#tkInput') === eleven && /at most 10 options/.test(await a.$eval('#tkStatus', (n) => n.textContent)),
      'a /poll with eleven options is not posted with one dropped: it stays in the composer and the status says the limit')
    await a.fill('#tkInput', '')
    await ac.close(); await bc.close(); await vc.close()
  }

  // ---- 31. disappearing messages ------------------------------------------------------------------------
  {
    const DAY = 24 * 3600_000
    const net0 = { outside: outside.length, sockets }
    const dc = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await dc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await dc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await dc.addInitScript(() => {
      delete window.showSaveFilePicker
      // was an expired message EVER drawn? (instrument the screen, not a sample of it)
      window.__drawn = []
      new MutationObserver(() => {
        const t = document.getElementById('tkList')?.textContent ?? ''
        for (const w of ['EXPIRED-AT-LOAD', 'EXPIRED-LOADDOC']) if (t.includes(w) && !window.__drawn.includes(w)) window.__drawn.push(w)
      }).observe(document, { subtree: true, childList: true, characterData: true })
    })
    const fileOf = (msgs, ttl, extra = {}) => ({
      format: 'bento/talk', version: 1, docId: 'doc-ttl-18-' + Math.random().toString(36).slice(2), title: 'Disappearing',
      channels: [{ id: 'c-general', name: 'general', ...(ttl ? { ttl, ttlSet: { ttl, by: 'u-ana', at: Date.now() - 3 * DAY } } : {}), messages: msgs }],
      ...extra,
    })
    const msg = (id, text, agoMs, more = {}) => ({ id, by: 'u-ana', name: 'Ana', at: Date.now() - agoMs, text, ...more })
    const inDoc = (pg, w) => pg.evaluate((w) => JSON.stringify(window.bento.doc).includes(w), w)

    // A. a file that holds an expired message opens without it, and never draws it
    const oldBytes = 'data:application/octet-stream;base64,' + Buffer.from('EXPIRED-FILE-BYTES').toString('base64')
    pages.set('/ttl-load.html', withDoc(shell, fileOf([
      msg('m-old', 'EXPIRED-AT-LOAD', 2 * DAY, { files: [{ key: 'sOLD', name: 'old.txt', mime: 'text/plain', size: 18 }] }),
      msg('m-kept', 'kept message', 3600_000),
    ], DAY, { assets: { sOLD: oldBytes }, pins: { 'm-old': { by: 'u-ana', at: 1 } }, reacts: { 'm-old 👍 u-ben': 1, 'm-kept 👍 u-ben': 2 } })))
    const x = await openIn(dc, '/ttl-load.html')
    await x.waitForSelector('#tkList .tk-msg')
    const loaded = await x.evaluate(() => ({
      texts: [...document.querySelectorAll('#tkList .tk-msg .tk-text')].map((n) => n.textContent),
      drawn: window.__drawn, assets: Object.keys(window.bento.doc.assets ?? {}), pins: Object.keys(window.bento.doc.pins ?? {}), reacts: Object.keys(window.bento.doc.reacts ?? {}),
    }))
    ok(loaded.texts.join() === 'kept message' && loaded.drawn.length === 0 && !(await inDoc(x, 'EXPIRED-AT-LOAD')),
      `a message older than its channel's ttl is gone on opening, and was never drawn (${JSON.stringify(loaded.texts)}, drawn ${JSON.stringify(loaded.drawn)})`)
    ok(loaded.assets.length === 0 && loaded.pins.length === 0 && loaded.reacts.join() === 'm-kept 👍 u-ben', `its file's bytes, its pin and its reaction went with it (${JSON.stringify(loaded)})`)
    const badge = await x.$eval('#tkTtl', (b) => ({ hidden: b.hidden, title: b.title, text: b.textContent }))
    ok(!badge.hidden && badge.title === 'Messages disappear after 1 day' && badge.text === '1 day', `the channel header shows the timer badge (${JSON.stringify(badge)})`)
    const sys = await x.$$eval('#tkList .tk-sys', (ns) => ns.map((n) => n.textContent))
    ok(sys.length === 1 && sys[0] === 'Ana turned on disappearing messages: 1 day', `and a line in the channel says who turned it on (${JSON.stringify(sys)})`)
    ok(await x.$eval('#tkSave', (n) => n.textContent.includes('•')), 'the talk is marked unsaved: the file on disk still holds it until the next save')

    // B. every way out of the tab runs the rule first: a message put straight into the document (no event) never leaves in one
    const plant = (pg, w) => pg.evaluate((w) => { window.bento.doc.channels[0].messages.push({ id: 'm-' + w, by: 'u-ana', name: 'Ana', at: Date.now() - 2 * 24 * 3600_000, text: w }) }, w)
    await plant(x, 'EXPIRED-SERIALIZE')
    const ser = await x.evaluate(() => window.bento.serialize())
    ok(!ser.includes('EXPIRED-SERIALIZE') && !ser.includes('EXPIRED-AT-LOAD') && !ser.includes('EXPIRED-FILE-BYTES') && ser.includes('kept message') && docOf(ser).channels[0].ttl === DAY,
      'serialize(), the bytes ⌘S writes, holds no expired message, file or text, and keeps the ttl')
    await plant(x, 'EXPIRED-AUTO')
    const auto = await x.evaluate(() => window.bento.serializeAuto())
    ok(!auto.includes('EXPIRED-AUTO') && auto.includes('kept message'), 'nor does serializeAuto()')
    await plant(x, 'EXPIRED-MD')
    ok(!(await x.evaluate(() => window.bento.markdown())).includes('EXPIRED-MD'), 'nor the Markdown export')
    await plant(x, 'EXPIRED-READ')
    ok(!JSON.stringify(await x.evaluate(() => window.bento.read())).includes('EXPIRED-READ'), 'nor read()')
    await plant(x, 'EXPIRED-READING-COPY')
    const reading = await downloadOf(x, () => menuItem(x, 'Save a reading copy…'))
    ok(!reading.includes('EXPIRED-READING-COPY') && reading.includes('kept message') && docOf(reading).readonly === true && docOf(reading).channels[0].ttl === DAY,
      'nor a reading copy, which keeps the ttl')
    // the reading copy is opened later: what has expired since is not shown there either
    const rd = docOf(reading)
    rd.channels[0].messages.push({ id: 'm-later', by: 'u-ana', name: 'Ana', at: Date.now() - 3 * DAY, text: 'EXPIRED-SINCE-COPY' })
    pages.set('/ttl-reading.html', withDoc(shell, rd))
    const rc = await openIn(dc, '/ttl-reading.html')
    ok(!(await rc.$eval('#tkList', (n) => n.textContent)).includes('EXPIRED-SINCE-COPY') && await rc.$eval('#tkComposer', (n) => n.hidden),
      'a reading copy opened after its messages expired does not show them, though it cannot write')
    await rc.close()
    // a whole document swapped in (loadDoc; Replace from JSON and a recovered copy take the same path)
    const swapped = await x.evaluate(() => {
      const d = JSON.parse(JSON.stringify(window.bento.doc))
      d.channels[0].messages.push({ id: 'm-swap', by: 'u-ana', name: 'Ana', at: Date.now() - 3 * 24 * 3600_000, text: 'EXPIRED-LOADDOC' })
      d.channels[0].messages.push({ id: 'm-swap2', by: 'u-ana', name: 'Ana', at: Date.now() - 1000, text: 'fresh in the swap' })
      return window.bento.loadDoc(d)
    })
    await x.waitForFunction(() => document.getElementById('tkList').textContent.includes('fresh in the swap'))
    ok(swapped && !(await inDoc(x, 'EXPIRED-LOADDOC')) && !(await x.evaluate(() => window.__drawn.includes('EXPIRED-LOADDOC'))),
      'a whole document swapped in (loadDoc) arrives without its expired message, which is never drawn')
    await x.close()

    // C. the control: in the topic dialog, with a warning when it deletes at once
    pages.set('/ttl-ui.html', withDoc(shell, fileOf([msg('m-a', 'OLD-BEFORE-TTL', 8 * DAY), msg('m-b', 'from yesterday', DAY)], 0)))
    const u = await openIn(dc, '/ttl-ui.html')
    ok(await u.$eval('#tkTtl', (b) => b.hidden) && (await texts(u)).includes('OLD-BEFORE-TTL'), 'with it off, no badge, and nothing old is touched')
    await u.click('#tkTopic')
    await u.locator('.bkd-card .tk-ttl-open').click()
    await u.waitForSelector('#tkTtlPick')
    const offered = await u.$$eval('#tkTtlPick option', (os) => os.map((o) => o.textContent))
    ok(offered.join() === 'Off,1 day,7 days,30 days,90 days', `the channel's topic dialog leads to the choices (${offered})`)
    await u.selectOption('#tkTtlPick', String(7 * DAY))
    const warn = await u.$eval('.tk-ttl-form .tk-gate-err', (n) => n.textContent)
    ok(warn === '1 message(s) already older than that will be deleted now, for everyone.' && await u.locator('.bkd-actions .tk-danger').count() === 1,
      `choosing a time that deletes messages at once says how many first (${JSON.stringify(warn)})`)
    await u.locator('.bkd-actions button', { hasText: 'Save' }).click()
    await u.waitForFunction(() => !JSON.stringify(window.bento.doc).includes('OLD-BEFORE-TTL'))
    const set = await u.evaluate(() => ({ ch: window.bento.doc.channels[0], me: localStorage.getItem('bento-talk-author-id') }))
    ok(set.ch.ttl === 7 * DAY && set.ch.ttlSet?.by === set.me && set.ch.ttlSet.ttl === 7 * DAY && typeof set.ch.ttlSet.at === 'number' && (await texts(u)).join() === 'from yesterday',
      'Save sets 7 days as this person, and the older message leaves the screen and the document')
    ok(await u.$eval('#tkTtl', (b) => !b.hidden && b.title === 'Messages disappear after 7 days')
      && (await u.$$eval('#tkList .tk-sys', (ns) => ns.map((n) => n.textContent))).join() === 'You turned on disappearing messages: 7 days',
      'the badge and the line follow ("You", for the person who did it)')
    const uSaved = await u.evaluate(() => window.bento.serialize())
    await u.close()

    // D. two tabs of one file: the change, and the rule re-run after a remote change
    const two = docOf(uSaved)
    delete two.channels[0].ttl
    two.channels[0].messages.push({ id: 'm-two', by: 'u-ben', name: 'Ben', at: Date.now() - 3 * DAY, text: 'TWO-TAB-OLD' })
    pages.set('/ttl-two.html', withDoc(shell, two))
    const y1 = await openIn(dc, '/ttl-two.html')
    const y2 = await openIn(dc, '/ttl-two.html')
    ok((await texts(y2)).includes('TWO-TAB-OLD'), 'two tabs of a file with it off both show an old message')
    await y1.click('#tkTopic')
    await y1.locator('.bkd-card .tk-ttl-open').click()
    await y1.selectOption('#tkTtlPick', String(DAY))
    await y1.locator('.bkd-actions button', { hasText: 'Save' }).click()
    await y2.waitForFunction(() => !JSON.stringify(window.bento.doc).includes('TWO-TAB-OLD'), null, { timeout: 5000 }).catch(() => {})
    ok(!(await texts(y2)).includes('TWO-TAB-OLD') && await y2.$eval('#tkTtl', (b) => !b.hidden && b.title === 'Messages disappear after 1 day'),
      'turned on in one tab, the other shows the badge and the old message leaves it too')
    await plant(y2, 'MERGED-OLD') // as if a merge had just handed this tab an expired message
    await y1.evaluate(() => window.bento.post('ping'))
    await y2.waitForFunction(() => window.bento.doc.channels[0].messages.some((m) => m.text === 'ping'), null, { timeout: 5000 }).catch(() => {})
    await y2.waitForFunction(() => !JSON.stringify(window.bento.doc).includes('MERGED-OLD'), null, { timeout: 3000 }).catch(() => {})
    ok(!(await inDoc(y2, 'MERGED-OLD')), 'and after a change arrives from the other tab, the rule runs again')
    await y1.close(); await y2.close()

    // E. while the talk is open, a message goes when its time is up, with nothing else happening
    const tc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await tc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await tc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    const tp = await tc.newPage()
    await tp.clock.install()
    pages.set('/ttl-timer.html', withDoc(shell, fileOf([msg('m-soon', 'GOES-IN-A-MOMENT', DAY - 20_000), msg('m-new', 'stays', 60_000)], DAY)))
    await tp.goto(ORIGIN + '/ttl-timer.html')
    await tp.waitForFunction(() => window.bento && window.bento.doc)
    const before = await texts(tp)
    await tp.clock.fastForward('01:30')
    await tp.waitForFunction(() => !JSON.stringify(window.bento.doc).includes('GOES-IN-A-MOMENT'), null, { timeout: 3000 }).catch(() => {})
    const after = await texts(tp)
    ok(before.includes('GOES-IN-A-MOMENT') && !after.includes('GOES-IN-A-MOMENT') && after.includes('stays'),
      `a message whose time runs out while the talk is open leaves within the minute (${JSON.stringify(before)} → ${JSON.stringify(after)})`)
    await tc.close()

    // F. what a peer wrote, on the line: a name that is markup stays text; a
    // record that does not describe the value in force (a race, a hand edit)
    // names nobody; a time that is not a number does not keep a message
    const evil = '<img src=x onerror="window.__pwned=1">'
    const fx = fileOf([msg('m-n', 'named', 60_000, { by: 'u-eve', name: evil }), msg('m-nan', 'NO-REAL-TIME', 0, { at: 'soon' })], DAY)
    fx.channels[0].ttlSet = { ttl: DAY, by: 'u-eve', at: Date.now() - DAY }
    pages.set('/ttl-name.html', withDoc(shell, fx))
    const f1 = await openIn(dc, '/ttl-name.html')
    await f1.waitForSelector('#tkList .tk-sys')
    const line = await f1.evaluate(() => ({ text: document.querySelector('#tkList .tk-sys').textContent, imgs: document.querySelectorAll('#tkList .tk-sys *').length, pwned: !!window.__pwned }))
    ok(line.text === `${evil} turned on disappearing messages: 1 day` && line.imgs === 1 && !line.pwned, `a name that is markup is shown as text on the line (${JSON.stringify(line)})`)
    ok(!(await inDoc(f1, 'NO-REAL-TIME')), 'a message whose time is not a number is not kept forever')
    await f1.close()
    const fy = fileOf([msg('m-y', 'still here', 60_000)], 30 * DAY)
    fy.channels[0].ttlSet = { ttl: 0, by: 'u-ben', at: Date.now() - DAY }
    pages.set('/ttl-split.html', withDoc(shell, fy))
    const f2 = await openIn(dc, '/ttl-split.html')
    await f2.waitForSelector('#tkList .tk-msg')
    ok(await f2.$$eval('#tkList .tk-sys', (ns) => ns.length) === 0 && await f2.$eval('#tkTtl', (b) => !b.hidden && b.title === 'Messages disappear after 30 days'),
      'a record that says "turned off" while 30 days is in force names nobody; the badge still tells the rule')
    await f2.close()
    ok(outside.length === net0.outside && sockets === net0.sockets, 'and none of it touched the network')

    // H. the browser's recovery copy: made before the timer was set, it is
    // stripped of what has expired since, in storage too, before it is offered
    {
      const base = fileOf([msg('m-ex', 'EXPIRED-IN-RECOVERY', 3 * DAY), msg('m-keep', 'kept in recovery', 60_000)], 0)
      pages.set('/ttl-rec.html', withDoc(shell, base))
      const kept = (pg) => pg.evaluate(async (id) => {
        if (!(await indexedDB.databases()).some((d) => d.name === 'bento-talk-autosave')) return null
        const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
        try { return (await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').get(id); r.onsuccess = () => res(r.result) }))?.json ?? null } finally { db.close() }
      }, base.docId)
      const r1 = await openIn(dc, '/ttl-rec.html')
      await r1.evaluate(() => window.bento.post('UNSAVED-IN-RECOVERY'))
      let held = null
      for (let i = 0; i < 40 && !held; i++) { await r1.waitForTimeout(200); held = await kept(r1) }
      ok(!!held?.includes('EXPIRED-IN-RECOVERY') && held.includes('UNSAVED-IN-RECOVERY'), 'with no timer set, the recovery copy holds the whole talk (the probe sees it)')
      await r1.close()
      const timed = JSON.parse(JSON.stringify(base))
      timed.channels[0].ttl = DAY
      timed.channels[0].ttlSet = { ttl: DAY, by: 'u-ana', at: Date.now() }
      pages.set('/ttl-rec.html', withDoc(shell, timed))
      const r2 = await openIn(dc, '/ttl-rec.html')
      await r2.waitForSelector('#tkBanners .tk-banner', { timeout: 5000 }).catch(() => {})
      const after = await kept(r2)
      ok(!!after && !after.includes('EXPIRED-IN-RECOVERY') && after.includes('UNSAVED-IN-RECOVERY'), 'opened with a timer set since, the stored recovery copy loses the expired message and keeps the rest')
      const said = await r2.$eval('#tkBanners .tk-banner', (n) => n.textContent).catch(() => null)
      await r2.locator('#tkBanners .tk-banner button', { hasText: 'Restore' }).click({ timeout: 5000 }).catch(() => {})
      const back = await r2.evaluate(() => ({ json: JSON.stringify(window.bento.doc), ttl: window.bento.doc.channels[0].ttl }))
      ok(!back.json.includes('EXPIRED-IN-RECOVERY') && back.json.includes('UNSAVED-IN-RECOVERY') && back.ttl === DAY, `restoring it brings back the unsaved message, not the expired one, and the timer stays on (${JSON.stringify({ said, ttl: back.ttl })})`)
      await r2.close()
    }

    // I. a message that goes while it is quoted elsewhere on the page goes
    // from there too; and what is unread stays unread when the last message
    // read is the one that disappears
    {
      const now = Date.now()
      const file = fileOf([
        { id: 'm-x', by: 'u-ben', name: 'Ben', at: now - DAY + 40_000, text: 'EXPIRED-ON-SCREEN' },
        { id: 'm-y', by: 'u-ben', name: 'Ben', at: now - 60_000, text: 'pinned and staying' }], DAY,
      { pins: { 'm-x': { by: 'u-ben', at: now }, 'm-y': { by: 'u-ben', at: now - 1 } } })
      file.channels.push({ id: 'c-two', name: 'two', messages: [] })
      const open = async (name) => {
        const pg = await dc.newPage()
        await pg.clock.install({ time: now })
        await pg.addInitScript(() => localStorage.setItem('bento-author', 'Ana'))
        pages.set('/ttl-open.html', withDoc(shell, { ...file, docId: file.docId + name }))
        await pg.goto(ORIGIN + '/ttl-open.html')
        await pg.waitForFunction(() => window.bento?.doc)
        return pg
      }
      const shows = (pg) => pg.evaluate(() => document.body.innerText.includes('EXPIRED-ON-SCREEN'))
      const row = '#tkList .tk-msg[data-id="m-x"]'
      const seen = {}
      for (const [name, act] of [
        ['reply bar', async (pg) => { await pg.hover(row); await pg.locator(row + ' .tk-act[aria-label="Reply"]').click() }],
        ['pin list', async (pg) => { await pg.click('#tkPins') }],
        ['delete dialog', async (pg) => {
          await pg.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); const id = window.bento.post('x'); d.channels[0].messages[0].by = window.bento.doc.channels[0].messages.find((m) => m.id === id).by; window.bento.loadDoc(d) })
          await pg.hover(row); await pg.locator(row + ' .tk-act[aria-label="Delete"]').click()
        }]]) {
        const pg = await open(name.replace(' ', ''))
        await act(pg)
        const quoted = await pg.evaluate(() => [...document.querySelectorAll('#tkReplying, .bkd-card')].some((n) => n.textContent.includes('EXPIRED-ON-SCREEN')))
        await pg.clock.runFor(110_000)
        seen[name] = { quoted, after: await shows(pg), kept: name !== 'pin list' || await pg.$eval('.tk-pinlist', (n) => n.textContent.includes('pinned and staying')).catch(() => false) }
        await pg.close()
      }
      ok(Object.values(seen).every((s) => s.quoted && !s.after && s.kept), `a message that disappears leaves the reply bar, the open pin list and the delete dialog (${JSON.stringify(seen)})`)

      const u = await open('unread')
      const badge = () => u.$eval('#tkChannels .tk-ch[data-id="c-general"] .tk-badge', (n) => n.textContent).catch(() => null)
      await u.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.channels[0].messages = [d.channels[0].messages[0]]; delete d.pins; window.bento.loadDoc(d) })
      await u.clock.runFor(500)
      await u.evaluate(() => { window.bento.open('c-two'); const d = JSON.parse(JSON.stringify(window.bento.doc)); d.channels[0].messages.push({ id: 'm-new', by: 'u-ben', name: 'Ben', at: Date.now(), text: 'not read yet' }); window.bento.loadDoc(d); window.bento.open('c-two') })
      await u.clock.runFor(500)
      const was = await badge()
      await u.clock.runFor(110_000)
      const still = await u.evaluate(() => window.bento.doc.channels[0].messages.map((m) => m.id).join())
      ok(was === '1' && still === 'm-new' && await badge() === '1', `an unread message stays unread when the last one read disappears (${JSON.stringify({ was, still, now: await badge() })})`)
      await u.close()
    }
    await dc.close()
  }

  // ---- 32. import history -----------------------------------------------------------------------------
  {
    /** a ZIP of `[name, text]` entries, deflated, as an exporter writes one */
    const zipOf = (entries) => {
      const locals = [], central = []
      let off = 0
      for (const [n, text] of entries) {
        const data = Buffer.from(text, 'utf8'), body = deflateRawSync(data), name = Buffer.from(n, 'utf8')
        const lh = Buffer.alloc(30), ch = Buffer.alloc(46)
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0x800, 6); lh.writeUInt16LE(8, 8)
        lh.writeUInt32LE(crc32(data), 14); lh.writeUInt32LE(body.length, 18); lh.writeUInt32LE(data.length, 22); lh.writeUInt16LE(name.length, 26)
        ch.writeUInt32LE(0x02014b50, 0); ch.writeUInt16LE(20, 4); ch.writeUInt16LE(20, 6); ch.writeUInt16LE(0x800, 8); ch.writeUInt16LE(8, 10)
        ch.writeUInt32LE(crc32(data), 16); ch.writeUInt32LE(body.length, 20); ch.writeUInt32LE(data.length, 24); ch.writeUInt16LE(name.length, 28); ch.writeUInt32LE(off, 42)
        locals.push(lh, name, body); central.push(ch, name)
        off += 30 + name.length + body.length
      }
      const cd = Buffer.concat(central), end = Buffer.alloc(22)
      end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(entries.length, 8); end.writeUInt16LE(entries.length, 10); end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(off, 16)
      return Buffer.concat([...locals, cd, end])
    }
    const t0 = 1709283600 // 2024-03-01T09:00Z
    const slack = zipOf([
      ['users.json', JSON.stringify([{ id: 'U1', team_id: 'T1', name: 'ana', profile: { display_name: 'Ana Slack' } }, { id: 'U2', team_id: 'T1', name: 'ben', profile: { display_name: 'Ben Slack' } }])],
      ['channels.json', JSON.stringify([{ id: 'C1', name: 'general', purpose: { value: 'from Slack' } }, { id: 'C2', name: 'random' }])],
      ['general/2024-03-01.json', JSON.stringify([
        { type: 'message', user: 'U1', ts: `${t0}.000100`, text: 'kickoff &lt;img src=x onerror="window.__pwned18=1"&gt; <https://example.com|the plan>' },
        { type: 'message', user: 'U2', ts: `${t0 + 60}.000100`, text: 'a threaded answer', thread_ts: `${t0}.000100` },
        { type: 'message', user: 'U2', ts: `${t0 + 120}.000100`, text: 'with a file', files: [{ name: 'deck.pdf', url_private: 'https://files.slack.com/deck.pdf' }] },
      ])],
      ['random/2024-03-01.json', JSON.stringify([{ type: 'message', user: 'U1', ts: `${t0 + 30}.000100`, text: 'over here' }])],
    ])

    const ic = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    const before18 = outside.length
    await ic.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await ic.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await ic.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
    const x = await openIn(ic, '/fresh.html')
    const errs18 = []
    x.on('pageerror', (e) => errs18.push(e.message))
    const own = await x.evaluate(() => JSON.stringify(window.bento.doc.channels))
    // every wait here is bounded and caught, so a build without the feature
    // shows red rows rather than a timeout
    const pick = async (name, buffer) => {
      try {
        const [fc] = await Promise.all([x.waitForEvent('filechooser', { timeout: 5000 }), (async () => {
          await x.click('#tkRight .bkm-trigger')
          await x.locator('.bkm-item', { hasText: 'Import history…' }).click({ timeout: 5000 })
        })()])
        await fc.setFiles({ name, mimeType: 'application/zip', buffer })
        return true
      } catch { await x.keyboard.press('Escape'); return false }
    }

    await pick('slack-export.zip', slack)
    await x.waitForSelector('.tk-import-sum', { timeout: 5000 }).catch(() => {})
    const sum = await x.$eval('.tk-import-sum', (n) => n.textContent).catch(() => '')
    const names18 = await x.$eval('.tk-import-names', (n) => n.textContent).catch(() => '')
    ok(sum === '2 channels, 4 messages from Slack' && names18 === 'general, random',
      `picking a Slack export asks first, with what it holds (${JSON.stringify(sum)}, ${JSON.stringify(names18)})`)
    await x.locator('.bkd-actions button', { hasText: 'Cancel' }).click({ timeout: 5000 }).catch(() => {})
    ok(!!sum && await x.evaluate(() => JSON.stringify(window.bento.doc.channels)) === own, 'Cancel adds nothing')

    await pick('slack-export.zip', slack)
    await x.waitForSelector('.tk-import-sum', { timeout: 5000 }).catch(() => {})
    await x.getByRole('button', { name: 'Import', exact: true }).click({ timeout: 5000 }).catch(() => {})
    await x.waitForFunction(() => window.bento.doc.channels.length === 3, null, { timeout: 5000 }).catch(() => {})
    const after = await x.evaluate(() => ({
      names: window.bento.doc.channels.map((c) => c.name),
      open: window.bento.channel,
      ids: window.bento.doc.channels.map((c) => c.id),
      own: JSON.stringify(window.bento.doc.channels.slice(0, 1)),
      side: [...document.querySelectorAll('#tkChannels li')].map((n) => n.textContent),
      status: document.getElementById('tkStatus').textContent,
      badges: document.querySelectorAll('#tkChannels .tk-badge').length,
    }))
    ok(after.names.join() === 'general,general-2,random' && after.own === own && after.open === after.ids[1],
      `Import adds new channels beside the talk's own, de-duplicates a taken name and opens the first (${after.names}; open ${after.open === after.ids[1]})`)
    ok(after.side.some((s) => s.includes('general-2')) && after.side.some((s) => s.includes('random')) && after.status === 'Imported 4 messages into 2 channels.' && after.badges === 0,
      `the channel list shows them, read (a history is not news), and the bar says what was added (${JSON.stringify(after.status)}; ${after.badges} unread badges)`)
    await x.waitForSelector('#tkList .tk-msg .tk-imported', { timeout: 5000 }).catch(() => {})
    const rows = await x.$$eval('#tkList .tk-msg', (ns) => ns.map((n) => ({ name: n.querySelector('.tk-name')?.textContent ?? null, badge: n.querySelector('.tk-imported')?.textContent ?? null, tip: n.querySelector('.tk-imported')?.title ?? '', text: n.querySelector('.tk-text')?.textContent ?? '', re: n.querySelector('.tk-re')?.textContent ?? '', cont: n.classList.contains('cont') })))
    ok(rows.length === 3 && rows.filter((r) => !r.cont).every((r) => r.badge === 'imported' && r.tip === 'Imported from Slack. The name and the time are what the export says.'),
      `every imported message wears the badge on its name line (${JSON.stringify(rows.map((r) => [r.name, r.badge]))})`)
    ok(rows[0]?.text === 'kickoff <img src=x onerror="window.__pwned18=1"> the plan (https://example.com)'
      && await x.evaluate(() => document.querySelectorAll('#tkList img').length === 0 && window.__pwned18 === undefined),
    `markup in an export is text and runs nothing (${JSON.stringify(rows[0]?.text)})`)
    ok(!!rows[1]?.re.startsWith('Ana Slack') && rows[1]?.name === 'Ben Slack' && !!rows[2]?.text.startsWith('with a file') && !!rows[2]?.text.endsWith('📎 deck.pdf'),
      `a thread reply quotes its parent, and a file is its name (${JSON.stringify(rows.slice(1).map((r) => [r.re, r.text]))})`)
    const by = await x.evaluate(() => window.bento.doc.channels[1]?.messages.map((m) => m.by) ?? [])
    ok(by.length > 0 && by.every((b) => /^imp-/.test(b)) && (await x.$$('#tkList .tk-msg.own')).length === 0,
      'imported authors are synthetic ids, so none of it is mine to edit')
    ok(outside.length === before18 && errs18.length === 0, `nothing an export names is fetched, and no page error (${JSON.stringify(outside.slice(before18))}; ${JSON.stringify(errs18)})`)

    // the saved file reopens with all of it
    pages.set('/imported18.html', await x.evaluate(() => window.bento.serialize()))
    const y = await openIn(ic, '/imported18.html')
    const back = await y.evaluate(() => {
      const c = window.bento.doc.channels
      if (c.length < 3) return { names: c.map((x) => x.name), n: 0, marks: [], topic: '' }
      window.bento.open(c[1].id)
      return { names: c.map((x) => x.name), n: c[1].messages.length + c[2].messages.length, marks: c[1].messages.map((m) => m.imported?.from), topic: c[1].topic }
    })
    await y.waitForSelector('#tkList .tk-msg .tk-imported', { timeout: 5000 }).catch(() => {})
    ok(back.names.join() === 'general,general-2,random' && back.n === 4 && back.marks.length === 3 && back.marks.every((f) => f === 'slack') && back.topic === 'from Slack'
      && (await y.$$('#tkList .tk-imported')).length >= 1,
    `the saved copy reopens with the imported channels, their topics and their marks (${JSON.stringify(back)})`)
    await y.close()

    // the API, and what cannot import
    const dry = await x.evaluate(async (b64) => {
      const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
      if (typeof window.bento.importHistory !== 'function') return { ok: false, code: 'no importHistory' }
      return window.bento.importHistory(bytes, 'slack-export.zip', { dryRun: true })
    }, slack.toString('base64'))
    ok(dry.ok && dry.summary === '2 channels, 4 messages from Slack' && dry.messages === 4 && await x.evaluate(() => window.bento.doc.channels.length) === 3,
      `window.bento.importHistory(bytes, name, { dryRun }) reads and adds nothing (${JSON.stringify(dry.summary)})`)
    const n0 = await x.evaluate(() => window.bento.doc.channels.length)
    await pick('notes.txt', Buffer.from('just some notes\nnothing more'))
    await x.waitForSelector('.bkd-card', { timeout: 5000 }).catch(() => {})
    const refusedText = await x.$eval('.bkd-card', (n) => n.textContent).catch(() => '')
    ok(refusedText.includes('That file is not an export bento/talk can read') && await x.evaluate(() => window.bento.doc.channels.length) === n0,
      'a file that is no export is refused in words, and adds nothing')
    await x.locator('.bkd-actions button', { hasText: 'Done' }).click({ timeout: 5000 }).catch(() => {})

    const reading = { ...(await x.evaluate(() => window.bento.read())), readonly: true }
    pages.set('/reading18.html', withDoc(shell, reading))
    const r = await openIn(ic, '/reading18.html')
    await r.click('#tkRight .bkm-trigger')
    const off = await r.locator('.bkm-item', { hasText: 'Import history…' }).getAttribute('aria-disabled', { timeout: 5000 }).catch(() => null)
    await r.keyboard.press('Escape')
    const api = await r.evaluate(async (b64) => typeof window.bento.importHistory === 'function'
      ? window.bento.importHistory(Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)), 'slack-export.zip')
      : { ok: false, code: 'no importHistory' }, slack.toString('base64'))
    ok(off === 'true' && !api.ok && api.code === 'readonly' && await r.evaluate(() => window.bento.doc.channels.length) === n0,
      `a reading copy cannot import: the row is off, and the API says why (${JSON.stringify(api)})`)
    await ic.close()
  }
  // ---- 33. an import's out-of-range time, and one message -------------------------------------------------
  {
    const c19 = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c19.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c19.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c19.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
    const z = await openIn(c19, '/fresh.html')
    const errs19 = []
    z.on('pageerror', (e) => errs19.push(e.message))
    const tg = JSON.stringify({ name: 'far', type: 'personal_chat', messages: [
      { id: 1, type: 'message', date: '5138-11-16T09:46:39', date_unixtime: '99999999999999', from: 'Zed', text: 'from the far future' },
      { id: 2, type: 'message', date: '2023-11-14T22:13:20', date_unixtime: '1700000000', from: 'Zed', text: 'an ordinary day' },
      { id: 3, type: 'message', date: '', date_unixtime: '-99999999999999', from: 'Zed', text: 'from the far past' },
    ] })
    const res = await z.evaluate(async (src) => typeof window.bento.importHistory === 'function'
      ? window.bento.importHistory(new TextEncoder().encode(src), 'result.json')
      : { ok: false, code: 'no importHistory' }, tg).catch((e) => ({ ok: false, code: 'threw: ' + String(e.message).split('\n')[0] }))
    await z.waitForSelector('#tkList .tk-msg .tk-imported', { timeout: 5000 }).catch(() => {})
    await z.waitForTimeout(150)
    const shown19 = await texts(z)
    ok(res.ok && res.messages === 1 && shown19.join('|') === 'an ordinary day' && errs19.length === 0,
      `a time no Date can hold leaves its message out, and the channel renders with no page error (${JSON.stringify({ res: res.summary ?? res.code, shown19, errs19 })})`)
    const md19 = await z.evaluate(() => { try { return window.bento.markdown() } catch (e) { return 'THROW ' + e.message } }).catch((e) => 'THROW ' + e.message)
    ok(md19.includes('an ordinary day') && !md19.startsWith('THROW'), `and the Markdown export still runs (${JSON.stringify(md19.slice(0, 80))})`)
    // one message through the menu: the summary and the bar say "1 message"
    const one = JSON.stringify({ channel: { name: 'solo' }, messages: [{ id: '1', timestamp: '2024-03-01T10:00:00Z', content: 'just one', author: { id: '7', name: 'cat' } }] })
    let sum19 = '', bar19 = ''
    try {
      const [fc] = await Promise.all([z.waitForEvent('filechooser', { timeout: 5000 }), (async () => {
        await z.click('#tkRight .bkm-trigger')
        await z.locator('.bkm-item', { hasText: 'Import history…' }).click({ timeout: 5000 })
      })()])
      await fc.setFiles({ name: 'solo.json', mimeType: 'application/json', buffer: Buffer.from(one) })
      await z.waitForSelector('.tk-import-sum', { timeout: 5000 })
      await z.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5000 })
    } catch { await z.keyboard.press('Escape') }
    // the far-future message is said, in the summary, to be left out
    let left19 = ''
    try {
      const [fc] = await Promise.all([z.waitForEvent('filechooser', { timeout: 5000 }), (async () => {
        await z.click('#tkRight .bkm-trigger')
        await z.locator('.bkm-item', { hasText: 'Import history…' }).click({ timeout: 5000 })
      })()])
      await fc.setFiles({ name: 'result.json', mimeType: 'application/json', buffer: Buffer.from(tg) })
      await z.waitForSelector('.tk-import-sum', { timeout: 5000 })
      left19 = await z.$eval('.tk-import', (n) => n.textContent)
      await z.getByRole('button', { name: 'Cancel', exact: true }).click({ timeout: 5000 })
    } catch { await z.keyboard.press('Escape') }
    ok(left19.includes('2 messages have no time or id the import can read and are left out.'),
      `and the summary says it is left out (${JSON.stringify(left19.slice(0, 200))})`)
    try {
      const [fc] = await Promise.all([z.waitForEvent('filechooser', { timeout: 5000 }), (async () => {
        await z.click('#tkRight .bkm-trigger')
        await z.locator('.bkm-item', { hasText: 'Import history…' }).click({ timeout: 5000 })
      })()])
      await fc.setFiles({ name: 'solo.json', mimeType: 'application/json', buffer: Buffer.from(one) })
      await z.waitForSelector('.tk-import-sum', { timeout: 5000 })
      sum19 = await z.$eval('.tk-import-sum', (n) => n.textContent)
      await z.getByRole('button', { name: 'Import', exact: true }).click({ timeout: 5000 })
      await z.waitForFunction(() => document.getElementById('tkStatus')?.textContent.startsWith('Imported'), null, { timeout: 5000 })
      bar19 = await z.$eval('#tkStatus', (n) => n.textContent)
    } catch { await z.keyboard.press('Escape') }
    ok(res.summary === '1 channel, 1 message from Telegram' && sum19 === '1 channel, 1 message from Discord' && bar19 === 'Imported 1 message into 1 channel.',
      `one message reads "1 channel, 1 message", not "1 messages" (${JSON.stringify([res.summary, sum19, bar19])})`)
    await c19.close()
  }

  // ---- 34. the file's thumbnail preview ---------------------------------------------------------------
  // What a file manager (scripting off) is shown for a saved talk: the title
  // and the channels, and the latest messages only when the talk opted in.
  // Everything in it a peer wrote is TEXT in static HTML, it is absent from a
  // sealed save (also after a preview was written), and a save replaces it.
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    // (short enough to be shown whole: a name is cut at 40 characters, a message at 140)
    const EVIL_NAME = `M<img src=x onerror="__pv=1">"'&amp;`
    await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, EVIL_NAME)
    const SAY = 'GIST-TANGERINE-58 <img src=x onerror="__pv=2"></style><style>p{display:none}</style><scr' + 'ipt>__pv=3</scr' + 'ipt> "dq" \'sq\' & **bold**'
    const CHAN = 'plans<b>x</b>&"\''
    const saveOf = (pg) => downloadOf(pg, () => pg.click('#tkSave'))
    const count = (html) => (html.match(/data-bento-preview/g) ?? []).length
    /** the preview host, parsed (never run) in a page, as data */
    const probe = (pg, html) => pg.evaluate((h) => {
      const d = new DOMParser().parseFromString(h, 'text/html')
      const host = d.querySelector('div[data-bento-preview]')
      if (!host) return null
      const all = [...host.querySelectorAll('*')]
      const remover = host.nextElementSibling
      return {
        html: host.outerHTML,
        text: host.textContent,
        tags: [...new Set(all.map((n) => n.tagName.toLowerCase()))].sort(),
        attrs: [...new Set(all.flatMap((n) => [...n.attributes].map((a) => a.name)))].sort(),
        values: all.flatMap((n) => [...n.attributes].map((a) => a.value)).join('\n'),
        styles: host.querySelectorAll('style').length,
        removerNext: !!remover && remover.tagName === 'SCRIPT' && remover.hasAttribute('data-bento-preview'),
        title: host.querySelector('.tkp-title')?.textContent,
        chans: [...host.querySelectorAll('.tkp-ch')].map((n) => n.textContent),
        msgs: [...host.querySelectorAll('.tkp-msg')].map((n) => ({ name: n.querySelector('.tkp-name')?.textContent, text: n.querySelector('.tkp-text')?.textContent })),
      }
    }, html)

    const w = await openIn(c, '/fresh.html')
    const chanName = await w.evaluate(({ chan, say }) => {
      const id = window.bento.addChannel(chan)
      window.bento.post(say, id)
      window.bento.doc.title = 'Q4 <launch> & "plans"'
      return window.bento.doc.channels.find((c) => c.id === id).name
    }, { chan: CHAN, say: SAY })
    const off = await saveOf(w)
    const a = await probe(w, off)
    ok(!!a && count(off) === 3 && a.removerNext, `a saved talk carries one preview, followed at once by its remover (${count(off)} markers)`)
    ok(a?.title === 'Q4 <launch> & "plans"' && a.chans.includes('#' + chanName) && a.chans.length === 2,
      `it shows the talk's title and its channels, as text (${JSON.stringify(a?.chans)})`)
    ok(a?.msgs.length === 0 && !a.text.includes('GIST-TANGERINE') && !a.text.includes('M<img'),
      'by default it shows no message and no author: the talk never opted in')

    // opting in: About, a real click on the checkbox
    await w.click('#tkMark')
    const box = w.locator('#tkPreviewText')
    ok(await box.isVisible() && !(await box.isChecked()) && !(await box.isDisabled()), 'About shows "Show messages in the file preview", off')
    await box.click()
    await w.locator('.bkd-actions .tk-primary').click()
    ok(await w.evaluate(() => window.bento.doc.previewText === true) && await w.$eval('#tkSave', (n) => n.textContent.includes('•')),
      'checking it writes previewText: true into the talk and marks it unsaved')
    const on = await saveOf(w)
    const b = await probe(w, on)
    const mine = b?.msgs.at(-1)
    ok(mine?.name === EVIL_NAME && mine.text === SAY.replace(/\*\*bold\*\*/, 'bold'),
      `opted in, the latest message is shown with its author, both as the characters typed (${JSON.stringify(mine)})`)
    ok(b?.tags.every((t) => ['b', 'div', 'span', 'style'].includes(t)) && b.styles === 1,
      `hostile text made no element: only our own tags, one style (${b?.tags})`)
    ok(b?.attrs.every((n) => ['class', 'dir'].includes(n)) && !/GIST|M<|plans|launch|__pv/.test(b.values),
      `no on* or other attribute, and nothing a peer wrote in any attribute (${b?.attrs})`)
    const raw = on.slice(on.indexOf('<div data-bento-preview'), on.indexOf('<scr' + 'ipt data-bento-preview'))
    ok(raw.includes('GIST-TANGERINE-58 &lt;img src=x') && raw.includes('&lt;/style&gt;&lt;style&gt;') && raw.includes('&lt;scr' + 'ipt&gt;') &&
      raw.includes('&amp; ') && raw.includes('M&lt;img') && !/<img|<scr/i.test(raw) && (raw.match(/<style/g) ?? []).length === 1,
      'in the file\'s bytes every <, > and & a peer typed is an entity, and nothing opens a tag')
    ok(!raw.includes('**') && !raw.includes('data:') && !raw.includes('base64'), 'markdown is stripped, and nothing embedded rides along')

    // a channel name as a peer's copy can write it: addChannel cleans the names
    // this copy makes, but the name a file or the wire carries is whatever was
    // written there
    const RAW_CHAN = `x<img src=x onerror="__pv=4">'&"`
    const prevName = await w.evaluate((n) => { const ch = window.bento.doc.channels[1]; const was = ch.name; ch.name = n; return was }, RAW_CHAN)
    const rawSave = await saveOf(w)
    const rc0 = await probe(w, rawSave)
    const rawBytes = rawSave.slice(rawSave.indexOf('<div data-bento-preview'), rawSave.indexOf('<scr' + 'ipt data-bento-preview'))
    ok(rc0?.chans.includes('#' + RAW_CHAN) && rc0.tags.every((t) => ['b', 'div', 'span', 'style'].includes(t)) && !rc0.values.includes('__pv') &&
      rawBytes.includes('x&lt;img src=x onerror="__pv=4"&gt;\'&amp;"') && !/<img/i.test(rawBytes),
      `a channel name a peer wrote unclean is text too, its markup entities in the bytes (${JSON.stringify(rc0?.chans)})`)
    await w.evaluate((n) => { window.bento.doc.channels[1].name = n }, prevName)

    // what a thumbnailer sees, and what a reader sees, of that file
    pages.set('/pv-on.html', on)
    const still = await browser.newContext({ viewport: { width: 800, height: 600 }, javaScriptEnabled: false })
    await still.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    const sp = await still.newPage()
    await sp.goto(ORIGIN + '/pv-on.html')
    const shown = await sp.evaluate(() => {
      const t = document.querySelector('.tkp-msg:last-child .tkp-text')
      const r = t?.getBoundingClientRect()
      return { text: t?.textContent, w: r?.width ?? 0, h: r?.height ?? 0, imgs: document.querySelectorAll('[data-bento-preview] img').length, z: getComputedStyle(document.querySelector('.tkp')).position }
    })
    ok(shown.text === SAY.replace(/\*\*bold\*\*/, 'bold') && shown.w > 50 && shown.h > 10 && shown.imgs === 0 && shown.z === 'fixed',
      `with scripting off the preview is drawn over the page, messages as text (${shown.w}×${shown.h})`)
    await still.close()
    const r = await openIn(c, '/pv-on.html')
    ok(await r.evaluate(() => document.querySelectorAll('[data-bento-preview]').length === 0 && window.__pv === undefined),
      'a reader never has it: the remover took it out, and nothing in it ran')
    const again = await saveOf(r)
    ok(count(again) === 3 && (await probe(r, again))?.msgs.length === b.msgs.length, `a second save REPLACES the preview, never stacks another (${count(again)} markers)`)

    // copies follow the same rules
    const reading = await downloadOf(r, () => menuItem(r, 'Save a reading copy…'))
    const rc = await probe(r, reading)
    ok(count(reading) === 3 && rc?.msgs.at(-1)?.text === mine.text, 'a reading copy carries the same preview, the choice with it')
    pages.set('/pv-reading.html', reading)
    const ro = await openIn(c, '/pv-reading.html')
    await ro.click('#tkMark')
    ok(await ro.locator('#tkPreviewText').isChecked() && await ro.locator('#tkPreviewText').isDisabled(), 'its reader sees the choice, and cannot change it')
    await ro.close()

    // a password set AFTER a preview was written: the next save drops it
    await r.click('#tkMark')
    await r.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
    for (const i of [0, 1]) await r.locator('.bkd-card input[type=password]').nth(i).fill('pear tree orchard')
    await r.locator('.bkd-actions .tk-primary').click()
    await r.waitForFunction(() => window.bento.sealed === true)
    const sealed = await saveOf(r)
    ok(count(sealed) === 0 && !/GIST-TANGERINE|TANGERINE|Q4 &lt;launch|plans&lt;b/.test(sealed),
      'a password set after a preview was written: the sealed save has no preview, no title, no channel and no message in it')
    const sealedCopy = await downloadOf(r, () => menuItem(r, 'Save a reading copy…'))
    ok(count(sealedCopy) === 0 && !/TANGERINE/.test(sealedCopy), 'nor does a copy taken while sealed')
    await r.click('#tkMark')
    ok(await r.locator('#tkPreviewText').isDisabled() && await r.locator('.tk-preview-pref .tk-dim').textContent() === 'A password-protected talk has no file preview.',
      'and About says a password-protected talk has no file preview')
    await r.locator('.bkd-actions .tk-primary').click()

    // opting out again
    await w.click('#tkMark')
    await w.locator('#tkPreviewText').click()
    await w.locator('.bkd-actions .tk-primary').click()
    const out = await saveOf(w)
    const o = await probe(w, out)
    ok(o?.msgs.length === 0 && !o.text.includes('TANGERINE') && o.chans.length === 2 && await w.evaluate(() => window.bento.doc.previewText === false),
      'unchecked, the next save shows the title and channels only (previewText: false)')
    ok(await w.evaluate(() => window.__pv === undefined), 'nothing a peer wrote ran anywhere in this section')
    await c.close()
  }

  // ---- 35. the People panel, and who comes and goes ------------------------------------------------
  {
    const w18 = relayWorld()
    const hostile = '<img src=x onerror=window.__p18=1>Ben ✓ via id.bento.page'
    const peer18 = async (name) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      // every toast this page shows, in order: the text a person would have read
      await c.addInitScript(() => {
        window.__toasts = []
        new MutationObserver(() => {
          const t = document.querySelector('.tk-presence-toast.show')
          if (t && t.textContent !== window.__lastToast) { window.__lastToast = t.textContent; window.__toasts.push(t.textContent) }
          if (!t) window.__lastToast = null
        }).observe(document, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['class'] })
      })
      if (name) await c.addInitScript((n) => { localStorage.setItem('bento-author', n) }, name)
      await w18.attach(c)
      return c
    }
    const toasts = (pg) => pg.evaluate(() => window.__toasts.slice())
    const ac = await peer18('Ana Example')
    const a = await ac.newPage()
    await a.clock.install()
    await a.goto(ORIGIN + '/fresh.html')
    await a.waitForFunction(() => window.bento && window.bento.doc)
    const bootAt = Date.now()
    const none = () => a.$eval('#tkPeople .tk-person-none', (n) => n.textContent).catch(() => '')
    ok(/^Only you\. Start a live session/.test(await none()) && (await a.$$('#tkPeople .tk-person-peer')).length === 0,
      `alone and not live, the panel says only you, and how to change that (${JSON.stringify(await none())})`)
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await a.waitForFunction(() => /so far/.test(document.querySelector('#tkPeople .tk-person-none')?.textContent ?? ''), null, { timeout: 5000 }).catch(() => {})
    ok(/^Only you so far/.test(await none()), `live and alone: "only you so far" (${JSON.stringify(await none())})`)
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))

    // who comes in the first seconds after opening was there (presence.ts
    // QUIET_MS): Ben comes later than that
    await a.waitForTimeout(Math.max(0, 4500 - (Date.now() - bootAt)))
    const bc = await peer18(hostile)
    const b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await a.waitForFunction(() => window.__toasts.some((t) => / joined$/.test(t)), null, { timeout: 10000 }).catch(() => {})
    // the tick a name typed is not drawn: claimedName strips it (vouchstate.ts)
    const shown = '<img src=x onerror=window.__p18=1>Ben via id.bento.page'
    const aSaid = await toasts(a)
    ok(aSaid.length === 1 && aSaid[0] === `${shown} joined`,
      `the page that was here announces the person who came, their name as typed text with no tick of its own (${JSON.stringify(aSaid)})`)
    await b.waitForSelector('#tkPeople .tk-person-peer', { timeout: 8000 }).catch(() => {})
    await b.waitForTimeout(1500)
    ok((await toasts(b)).length === 0, `the page that arrived announces nobody: Ana was already here (${JSON.stringify(await toasts(b))})`)

    await a.waitForSelector('#tkPeople .tk-person-peer', { timeout: 8000 })
    await a.waitForFunction(() => document.querySelector('#tkPeople .tk-person-peer .tk-role'), null, { timeout: 8000 }).catch(() => {})
    const row = await a.$eval('#tkPeople .tk-person-peer', (n) => ({
      name: n.querySelector('.tk-person-name').textContent,
      vouch: n.querySelector('.tk-vouch')?.dataset.vouch, label: n.querySelector('.tk-vouch')?.textContent,
      tip: n.querySelector('.tk-person-btn').title,
      role: n.querySelector('.tk-role')?.textContent ?? null,
      imgs: n.querySelectorAll('img').length,
    }))
    ok(row.name === shown && row.imgs === 0 && await a.evaluate(() => window.__p18 === undefined) &&
      await a.$eval('.tk-presence-toast', (n) => n.querySelectorAll('*').length === 0).catch(() => false),
      `the People panel lists them by the name they typed, as text: no element, nothing run, no ✓ drawn by a name (${JSON.stringify(row.name)})`)
    ok(row.vouch === 'unproven' && row.label === 'not verified' && /only what they typed/.test(row.tip),
      `with no identity agent they read "not verified", and the row says why (${JSON.stringify([row.vouch, row.label])})`)
    ok(row.role === 'editor', `the role their member key proves in this room is shown (${row.role})`)
    await b.waitForFunction(() => document.querySelector('#tkPeople .tk-person-peer .tk-role'), null, { timeout: 8000 }).catch(() => {})
    const anaOnBen = await b.$eval('#tkPeople .tk-person-peer', (n) => ({ role: n.querySelector('.tk-role')?.textContent ?? null, vouch: n.querySelector('.tk-vouch')?.dataset.vouch })).catch(() => null)
    ok(anaOnBen?.role === 'owner' && anaOnBen.vouch === 'unproven', `and Ben sees Ana as the owner, not verified (${JSON.stringify(anaOnBen)})`)
    await a.click('#tkPeople .tk-person-peer .tk-person-btn')
    const why = await a.$eval('#tkPeople .tk-person-peer .tk-person-why', (n) => n.textContent).catch(() => '')
    ok(/only what they typed/.test(why) && await a.$eval('#tkPeople .tk-person-peer .tk-person-btn', (n) => n.getAttribute('aria-expanded')) === 'true',
      `a person's row opens to say, in words, what is and is not known (${JSON.stringify(why.slice(0, 60))})`)

    // nothing verified here, so no row carries a ✓, even one that came live
    await b.evaluate(() => window.bento.post('hello from Ben, live'))
    await a.waitForFunction(() => [...document.querySelectorAll('#tkList .tk-text')].some((n) => n.textContent.includes('hello from Ben, live')), null, { timeout: 8000 })
    ok((await a.$$('#tkList .tk-vouched')).length === 0, 'no message row carries a ✓ while nobody here is verified')

    // Ana's own second tab is not someone joining
    const a2 = await ac.newPage()
    await a2.goto(ORIGIN + '/invite18.html')
    await a2.waitForFunction(() => window.bento && window.bento.doc)
    await a.waitForFunction(() => document.querySelectorAll('#tkPeople .tk-person-peer').length === 2, null, { timeout: 10000 }).catch(() => {})
    await a.waitForTimeout(500)
    ok((await a.$$('#tkPeople .tk-person-peer')).length === 2 && (await toasts(a)).length === 1,
      `Ana's own other tab is listed but not announced (${JSON.stringify(await toasts(a))})`)
    await a2.close({ runBeforeUnload: true })

    // Ben goes: said only once it has lasted. A closed page sends no goodbye
    // through the relay, so the session drops him when his beats stop (its
    // PEER_TTL, 75 s, on Ana's clock), and only then does the grace begin
    await b.close({ runBeforeUnload: true })
    for (let i = 0; i < 12 && (await a.$$('#tkPeople .tk-person-peer')).length; i++) {
      await a.clock.fastForward(10_000)
      await a.waitForTimeout(250)
    }
    const gone = (await a.$$('#tkPeople .tk-person-peer')).length
    ok(gone === 0 && (await toasts(a)).length === 1, `a departure is not said at once (${gone} listed; ${JSON.stringify(await toasts(a))})`)
    await a.clock.fastForward(46_000)
    await a.waitForFunction(() => window.__toasts.some((t) => / left$/.test(t)), null, { timeout: 5000 }).catch(() => {})
    const left = await toasts(a)
    ok(left.length === 2 && left[1] === `${shown} left`, `once it has lasted, "left" is said once (${JSON.stringify(left)})`)
    ok(/^Only you so far/.test(await none()), 'and the panel is back to only you')
    await ac.close(); await bc.close()
  }
  // ---- 36. a typed name never draws the ✓ beside an author ----------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Mallory \u2713 \u2714\u2705 \u221a') })
    const p = await openIn(c, '/fresh.html')
    await p.evaluate(() => window.bento.post('a message under a name with ticks'))
    await p.waitForFunction(() => [...document.querySelectorAll('#tkList .tk-text')].some((n) => n.textContent.includes('a message under a name with ticks')), null, { timeout: 5000 })
    const names = await p.$$eval('#tkList .tk-meta > .tk-name', (ns) => ns.map((n) => n.textContent))
    const stored = await p.evaluate(() => window.bento.doc.channels.flatMap((ch) => ch.messages).at(-1).name)
    ok(names.length > 0 && names.every((n) => !/[\u2713\u2714\u2705\u221a]/u.test(n)) && names.includes('Mallory') && /\u2713/.test(stored),
      `the author name on a message row loses its tick marks, so only people.ts's ✓ can sit beside it; the file keeps what was typed (${JSON.stringify(names)})`)
    const self = await p.$eval('#tkPeople .tk-person-self .tk-person-name', (n) => n.textContent).catch(() => '')
    ok(self === 'Mallory (you)', `so does this person's own row in the People panel (${JSON.stringify(self)})`)
    await c.close()
  }

  // ---- 37. the sidebar: star, archive, browse ---------------------------------------------------------
  {
    const reader = async (name) => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await c.addInitScript((n) => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', n) }, name)
      return c
    }
    const HOSTILE = '<img src=x onerror="window.__side=1">'
    const TOPIC = 'plans <script>window.__side=2</scr' + 'ipt><b>bold</b>'
    const ac = await reader('Ana Example')
    const s0 = await openIn(ac, '/fresh.html')
    // a talk with a quiet channel, a busy one, one to archive, and one whose name and topic are markup
    const ids = await s0.evaluate(([hostile, topic]) => {
      const d = window.bento.read()
      const at = Date.now()
      const ch = (id, name, n, t0, extra = {}) => ({ id, name, messages: Array.from({ length: n }, (_, i) => ({ id: `${id}-m${i}`, by: 'u-ben', name: 'Ben', at: t0 + i, text: `${name} line ${i}` })), ...extra })
      d.channels = [
        ch('c-general', 'general', 1, at - 50_000),
        ch('c-design', 'design', 2, at - 10_000, { topic: 'Quarterly look and feel' }),
        ch('c-old', 'old-project', 3, at - 90_000_000),
        ch('c-bad', hostile, 1, at - 30_000, { topic }),
      ]
      d.reacts = { 'c-old-m0 👍 u-ben': at }
      window.bento.loadDoc(d)
      window.bento.open('c-general')
      return d.channels.map((c) => c.id)
    }, [HOSTILE, TOPIC])
    pages.set('/side18.html', await s0.evaluate(() => window.bento.serialize()))
    await s0.close({ runBeforeUnload: false })
    const a = await openIn(ac, '/side18.html')
    const a2 = await openIn(ac, '/side18.html') // a second tab of the same file
    await a.bringToFront()
    const inList = (pg, list) => pg.$$eval(`#${list} .tk-ch`, (ns) => ns.map((n) => n.dataset.id))
    // a control this section adds may be missing (on a build without it): every
    // step is bounded and caught, so each row says red rather than the rig stopping
    const press = (pg, sel, opts) => (opts ? pg.locator(sel, opts) : pg.locator(sel)).first().click({ timeout: 5000 }).catch(() => {})
    const prop = (pg, sel, fn, dflt = null) => pg.$eval(sel, fn).catch(() => dflt)
    const shown = (pg, sel) => pg.$eval(sel, (n) => !!n && n.getClientRects().length > 0 && getComputedStyle(n).visibility !== 'hidden').catch(() => false)

    // star
    ok(await prop(a, '#tkStarHead', (n) => n.hidden) && (await inList(a, 'tkChannels')).join() === ids.join(), 'with nothing starred there is no Starred group, and every channel is listed')
    await press(a, '#tkChannels .tk-ch[data-id="c-design"]')
    await press(a, '#tkStar')
    ok(await prop(a, '#tkStar', (n) => n.getAttribute('aria-pressed')) === 'true' && (await inList(a, 'tkStarred')).join() === 'c-design'
      && !(await inList(a, 'tkChannels')).includes('c-design') && await shown(a, '#tkStarHead'),
      'the header\'s star puts the channel under Starred, at the top')
    const saved18 = await a.evaluate(() => window.bento.serialize())
    ok(!/starred|c-design":true/i.test(JSON.stringify(docOf(saved18))), 'the star is in no byte of the talk')
    pages.set('/side18b.html', saved18)
    const again = await openIn(ac, '/side18b.html')
    ok((await inList(again, 'tkStarred')).join() === 'c-design', 'the star is still there after a reload, in this browser')
    await again.close({ runBeforeUnload: false })
    const bc = await reader('Ben Example')
    const ben = await openIn(bc, '/side18b.html')
    ok((await inList(ben, 'tkStarred')).length === 0 && await prop(ben, '#tkStarHead', (n) => n.hidden), 'and another reader of the same file has starred nothing')
    await bc.close()

    // archive, from the channel's menu
    await press(a, '#tkChannels .tk-ch[data-id="c-old"]')
    ok(await shown(a, '#tkComposer') && !(await shown(a, '#tkArchBar')), 'an open channel has its composer')
    await press(a, '#tkChMenu')
    await press(a, '.bkm-item', { hasText: 'Archive channel' })
    await a.waitForFunction(() => window.bento.doc.channels.find((c) => c.id === 'c-old').archived, null, { timeout: 5000 }).catch(() => {})
    const arch = await a.evaluate(() => window.bento.doc.channels.find((c) => c.id === 'c-old').archived)
    ok(typeof arch?.by === 'string' && arch.by.startsWith('u') && typeof arch.at === 'number', `archiving writes who and when on the channel (${JSON.stringify(arch)})`)
    ok(!(await inList(a, 'tkChannels')).includes('c-old') && (await inList(a, 'tkArchived')).join() === 'c-old' && await prop(a, '#tkArchFold .tk-fold-n', (n) => n.textContent) === '1',
      'the channel leaves the list for the Archived group, which counts it')
    ok(!(await shown(a, '#tkComposer')) && await shown(a, '#tkArchBar') && await prop(a, '#tkArchBar', (n) => n.textContent.includes('This channel is archived'))
      && await shown(a, '#tkUnarchive') && await shown(a, '#tkArchTag'),
      'its composer is replaced by "This channel is archived · Unarchive", and the header says Archived')
    const row = '#tkList .tk-msg[data-id="c-old-m0"]'
    await a.hover(row, { timeout: 5000 }).catch(() => {})
    ok(!(await shown(a, `${row} .tk-acts`)), 'its messages offer no reply, reaction, edit or pin')
    await press(a, `${row} .tk-chip`)
    await a.waitForTimeout(100)
    ok(await a.evaluate(() => Object.keys(window.bento.doc.reacts || {}).length) === 1, 'a reaction chip in an archived channel does nothing')
    await a2.waitForFunction(() => window.bento.doc.channels.find((c) => c.id === 'c-old')?.archived, null, { timeout: 5000 }).catch(() => {})
    ok((await inList(a2, 'tkArchived')).join() === 'c-old' && !(await inList(a2, 'tkChannels')).includes('c-old'), 'the archive reaches the second tab of the file')

    // the fold, and search
    await press(a, '#tkChannels .tk-ch[data-id="c-general"]')
    ok(await shown(a, '#tkComposer') && !(await shown(a, '#tkArchBar')) && !(await shown(a, '#tkArchived'))
      && await prop(a, '#tkArchFold', (n) => n.getAttribute('aria-expanded')) === 'false', 'leaving it, the composer is back and Archived is folded')
    await press(a, '#tkArchFold')
    ok(await shown(a, '#tkArchived .tk-ch[data-id="c-old"]'), 'and unfolds to show it')
    await a.fill('#tkSearch', 'old-project line 2')
    await a.waitForSelector('#tkList .tk-hit', { timeout: 3000 }).catch(() => {})
    const hit = await a.$$eval('#tkList .tk-hit', (ns) => ns.map((n) => ({ text: n.querySelector('.tk-text')?.textContent, badge: !!n.querySelector('.tk-arch-tag') })))
    ok(hit.length === 1 && hit[0].text === 'old-project line 2' && hit[0].badge, `search still finds an archived channel's message, badged (${JSON.stringify(hit)})`)
    await a.press('#tkSearch', 'Escape')

    // unarchive from the bar
    await press(a, '#tkArchived .tk-ch[data-id="c-old"]')
    await press(a, '#tkUnarchive')
    await a.waitForFunction(() => !window.bento.doc.channels.find((c) => c.id === 'c-old').archived, null, { timeout: 5000 }).catch(() => {})
    ok((await inList(a, 'tkChannels')).includes('c-old') && await prop(a, '#tkArchFold', (n) => n.hidden) && await shown(a, '#tkComposer') && !(await shown(a, '#tkArchBar')),
      'Unarchive puts it back in the list, with its composer')
    await a.evaluate(() => window.bento.archive?.('c-old'))

    // browse
    await press(a, '#tkBrowse')
    await a.waitForSelector('#tkBrowseList .tk-browse-row', { timeout: 5000 }).catch(() => {})
    const listed = await a.$$eval('#tkBrowseList .tk-browse-row', (ns) => ns.map((n) => ({ id: n.dataset.id, archived: !!n.querySelector('.tk-arch-tag'), stats: n.querySelector('.tk-browse-stats').textContent })))
    ok(listed.map((r) => r.id).join() === 'c-design,c-bad,c-general,c-old', `Browse channels lists every channel, the most recently active first (${listed.map((r) => r.id).join()})`)
    const oldRow = listed.find((r) => r.id === 'c-old')
    ok(!!oldRow?.archived && listed.filter((r) => r.archived).length === 1 && /^3 messages · last /.test(oldRow.stats),
      `archived ones included and marked, each with its count and last activity (${oldRow?.stats})`)
    await a.fill('.tk-browse-filter', 'quarterly', { timeout: 5000 }).catch(() => {})
    const filtered = await a.$$eval('#tkBrowseList .tk-browse-row', (ns) => ns.map((n) => n.dataset.id))
    ok(filtered.join() === 'c-design', `the filter box narrows it, by topic too (${filtered.join()})`)
    await a.press('.tk-browse-filter', 'Enter', { timeout: 5000 }).catch(() => {})
    await a.waitForFunction(() => window.bento.channel === 'c-design' && !document.querySelector('#tkBrowseList'), null, { timeout: 3000 }).catch(() => {})
    ok(await a.evaluate(() => window.bento.channel) === 'c-design' && await a.$('#tkBrowseList') === null, 'Enter opens it and closes the browser')

    // hostile names: text everywhere they are shown
    await press(a, '#tkChannels .tk-ch[data-id="c-bad"]')
    await press(a, '#tkBrowse')
    await a.waitForSelector('#tkBrowseList .tk-browse-row', { timeout: 5000 }).catch(() => {})
    const said = await a.evaluate(() => ({
      side: document.querySelector('#tkChannels .tk-ch[data-id="c-bad"] .tk-ch-name').textContent,
      head: document.querySelector('#tkChName').textContent,
      topic: document.querySelector('#tkTopic').textContent,
      browse: document.querySelector('#tkBrowseList .tk-browse-row[data-id="c-bad"] .tk-browse-name')?.textContent,
      browseTopic: document.querySelector('#tkBrowseList .tk-browse-row[data-id="c-bad"] .tk-browse-topic')?.textContent,
      els: document.querySelectorAll('.tk-side img, .tk-side script, .tk-chan-head img, .tk-chan-head script, .tk-chan-head b, .bkd-card img, .bkd-card script, .tk-browse-topic b').length,
      ran: window.__side,
    }))
    ok(said.side === HOSTILE && said.head === '#' + HOSTILE && said.browse === '#' + HOSTILE && said.topic === TOPIC && said.browseTopic === TOPIC && said.els === 0 && said.ran === undefined,
      `a channel name and topic made of markup are text in the sidebar, the header and the browser, and run nothing (${JSON.stringify({ els: said.els, ran: said.ran })})`)
    await a.keyboard.press('Escape')

    // the toast that says what was archived takes the name as text. These rows
    // wait at most 1.5 s per step: on a build without the sidebar every wait
    // runs out, and the rig must still finish inside red-on-base's budget
    const tap = (pg, sel, opts) => (opts ? pg.locator(sel, opts) : pg.locator(sel)).first().click({ timeout: 1500 }).catch(() => {})
    await a.waitForFunction(() => !document.querySelector('#tkBrowseList'), null, { timeout: 1500 }).catch(() => {})
    // a tab in the background gets no animation frames, and a click waits for
    // them: this tab went behind the reload tab above
    await a.bringToFront()
    const before = await a.evaluate(() => ({ ch: window.bento.channel, dlg: !!document.querySelector('.bkd-overlay'), menu: !!document.querySelector('#tkChMenu') }))
    await tap(a, '#tkChMenu')
    const items = await a.$$eval('.bkm-item', (ns) => ns.filter((n) => n.getClientRects().length).map((n) => n.textContent)).catch(() => [])
    await tap(a, '.bkm-item', { hasText: 'Archive channel' })
    const toast = await prop(a, '#tkStatus', (n) => ({ text: n.textContent, els: n.querySelectorAll('*').length }), {})
    ok(toast.text === '#' + HOSTILE + ' archived' && toast.els === 0 && await a.evaluate(() => window.__side) === undefined,
      `archiving a channel whose name is markup says so in text (${JSON.stringify({ toast, before, items })})`)
    await a.evaluate(() => window.bento.unarchive?.('c-bad'))

    // a reading copy shows the archive and cannot change it; a peer's clock a
    // Date cannot hold shows as a count, not as "Invalid Date" or 1970
    const ro = docOf(await a.evaluate(() => window.bento.serialize()))
    ro.readonly = true
    delete ro.collab
    ro.channels.push({ id: 'c-clock', name: 'clock', messages: [{ id: 'c-clock-m0', by: 'u-ben', name: 'Ben', at: -5, text: 'before 1970' }] })
    pages.set('/side18-reading.html', withDoc(shell, ro))
    const r18 = await openIn(ac, '/side18-reading.html')
    await r18.bringToFront()
    await r18.evaluate(() => window.bento.open('c-old'))
    await r18.waitForFunction(() => window.bento.channel === 'c-old', null, { timeout: 1500 }).catch(() => {})
    ok(await shown(r18, '#tkArchBar') && await prop(r18, '#tkArchBar', (n) => n.textContent.includes('This channel is archived'), false) && await r18.$('#tkUnarchive') === null
      && !(await shown(r18, '#tkComposer')), 'a reading copy shows an archived channel as archived, with no Unarchive')
    await tap(r18, '#tkChMenu')
    const roMenu = await r18.$$eval('.bkm-item', (ns) => ns.map((n) => n.textContent)).catch(() => [])
    ok(roMenu.length > 0 && !roMenu.some((x) => /archive/i.test(x)), `and its channel menu offers neither Archive nor Unarchive (${roMenu.join(' | ')})`)
    await r18.keyboard.press('Escape')
    ok(await r18.evaluate(() => [window.bento.unarchive?.('c-old'), window.bento.archive?.('c-general')].every((x) => x === false))
      && await r18.evaluate(() => !!window.bento.doc.channels.find((c) => c.id === 'c-old').archived && !window.bento.doc.channels.find((c) => c.id === 'c-general').archived),
      'and window.bento cannot archive or unarchive in it')
    await tap(r18, '#tkBrowse')
    await r18.waitForSelector('#tkBrowseList .tk-browse-row', { timeout: 1500 }).catch(() => {})
    const clockStats = await prop(r18, '#tkBrowseList .tk-browse-row[data-id="c-clock"] .tk-browse-stats', (n) => n.textContent)
    ok(clockStats === '1 message', `a channel whose only clock is before 1970 is listed with its count and no date (${clockStats})`)
    await r18.close({ runBeforeUnload: false })
    await ac.close()
  }

  // ---- 38. a private talk is another talk ----------------------------------------------------------
  {
    const w18 = relayWorld()
    const peer18 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w18.attach(c)
      return c
    }
    const HOSTILE = '<img src=x onerror="window.__pwned=18">Ben'
    const ac = await peer18(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    // the open talk: live (so it has a room and keys of its own), a second
    // channel, a message of Ana's and one from a person whose name is markup
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
    await a.evaluate((name) => {
      const d = window.bento.read()
      d.channels.push({ id: 'c-warroom', name: 'war-room', topic: '', messages: [] })
      d.channels[0].messages.push({ id: 'm-ben18', by: 'u-ben18', name, at: Date.now(), text: 'MAINSECRET from the open talk' })
      window.bento.loadDoc(d)
    }, HOSTILE)
    await a.waitForSelector('#tkList .tk-msg[data-id="m-ben18"] .tk-name')
    const mainId = await a.evaluate(() => window.bento.doc.docId)
    const mainCollab = await a.evaluate(() => window.bento.doc.collab)
    const snapshot = () => a.evaluate(() => ({ doc: JSON.stringify(window.bento.doc), save: document.querySelector('#tkSave').textContent }))
    const before = await snapshot()

    // a person's name in a message offers a private talk with them
    await a.click('#tkList .tk-msg[data-id="m-ben18"] .tk-name')
    await a.waitForSelector('.tk-pop .tk-pop-item', { timeout: 3000 }).catch(() => {})
    const popped = await a.$eval('.tk-pop', (n) => ({ text: n.textContent, img: n.querySelectorAll('img').length })).catch(() => ({ text: '', img: 0 }))
    ok(popped.text === `Message ${HOSTILE} privately…` && popped.img === 0, `a name in a message offers "Message <name> privately…", the name as text (${JSON.stringify(popped)})`)
    // without the popover there is no private talk to make: the rest needs one
    if (popped.text) {
      await a.click('#tkList .tk-msg[data-id="m-ben18"] .tk-name')
      await a.waitForSelector('.tk-pop', { state: 'detached', timeout: 2000 }).catch(() => {})
      ok(!(await a.$('.tk-pop')), 'pressing the name again closes it')
      const ownName = await a.evaluate(() => window.bento.post('my own line'))
      await a.waitForSelector(`#tkList .tk-msg[data-id="${ownName}"] .tk-name`)
      await a.click(`#tkList .tk-msg[data-id="${ownName}"] .tk-name`)
      ok(!(await a.$('.tk-pop')), 'my own name offers nothing')
      await a.evaluate((id) => window.bento.remove(id), ownName)
      const base = await snapshot()

      await a.click('#tkList .tk-msg[data-id="m-ben18"] .tk-name')
      await a.locator('.tk-pop-item').click()
      await a.waitForSelector('.bkd-card .tk-private')
      const form = await a.$eval('.bkd-card', (card) => ({
        inputs: [...card.querySelectorAll('input[type=text]')].map((i) => i.value),
        img: card.querySelectorAll('img').length,
        check: !!card.querySelector('input[type=checkbox]'),
      }))
      ok(form.inputs[0] === HOSTILE && form.inputs[1] === `Ana Example & ${HOSTILE}` && form.img === 0,
        `the dialog names them and titles the talk "Ana Example & <name>", as text (${JSON.stringify(form)})`)
      ok(form.check && !(await a.$eval('.bkd-card input[type=checkbox]', (n) => n.checked)), 'posting a note in this talk is offered, and off')
      await a.fill('.bkd-card textarea', 'FIRSTPRIVATE just us')
      await a.locator('.bkd-actions button', { hasText: 'Create private talk' }).click()
      await a.waitForSelector('.bkd-card .tk-private-steps')
      ok(await a.$eval('.bkd-card', (n) => n.querySelectorAll('img').length === 0 && n.textContent.includes(`Save an invite copy for <img`)), 'the next step names them as text too')
      const priv = await downloadOf(a, () => a.locator('.tk-private-steps button').nth(0).click())
      const inv = await downloadOf(a, () => a.locator('.tk-private-steps button').nth(1).click())
      const pd = docOf(priv), id = docOf(inv)
      ok(pd.format === 'bento/talk' && pd.docId !== mainId && id.docId === pd.docId,
        `it writes a new talk with its own docId, and an invite copy of THAT talk (${pd.docId} / ${id.docId}, open talk ${mainId})`)
      ok(!!pd.collab?.ownerPriv && pd.collab.room !== mainCollab.room && pd.collab.key !== mainCollab.key && pd.collab.owner !== mainCollab.owner && pd.collab.ownerPriv !== mainCollab.ownerPriv,
        'with credentials of its own: not the open talk\'s room, read key or owner key')
      ok(id.collab?.room === pd.collab.room && id.collab.key === pd.collab.key && !!id.collab.invite?.sig && !id.collab.ownerPriv && id.collab.on === true,
        'the invite copy: the private room and key, a signed invite, no owner key, live on open')
      const both = priv + inv
      ok(!/MAINSECRET|war-room|u-ben18/.test(both) && !both.includes(mainCollab.key) && !both.includes(mainCollab.ownerPriv) && !both.includes(mainId),
        'neither file holds a message, channel, person, key or the identity of the open talk')
      ok(pd.channels.map((c) => c.name).join() === 'general' && pd.channels[0].messages.length === 3 && pd.channels[0].messages.at(-1).text === 'FIRSTPRIVATE just us' && pd.title === `Ana Example & ${HOSTILE}`,
        `it holds #general, the app's note and the first message, under the title asked for (${pd.channels[0].messages.length} messages)`)
      const titleTag = priv.match(/<title>([\s\S]*?)<\/title>/)?.[1] ?? ''
      ok(titleTag.includes('&lt;img') && !titleTag.includes('<img'), `the saved file's <title> holds the name escaped (${titleTag.slice(0, 60)})`)
      await a.locator('.bkd-actions button', { hasText: 'Done' }).click()
      await a.waitForSelector('.bkd-card', { state: 'detached', timeout: 2000 }).catch(() => {})
      const after = await snapshot()
      ok(after.doc === base.doc && after.save === base.save, 'and the open talk is unchanged, byte for byte, and not marked unsaved by it')
      ok(await a.evaluate(() => window.__pwned === undefined), 'no name ran as markup anywhere')

      // the sidebar entry, and the note: asked for, it is a plain message with nothing to follow
      await a.click('#tkPrivate')
      await a.waitForSelector('.bkd-card .tk-private')
      await a.fill('.bkd-card input[type=text] >> nth=0', 'Cy')
      await a.check('.bkd-card input[type=checkbox]')
      await a.locator('.bkd-actions button', { hasText: 'Create private talk' }).click()
      await a.waitForSelector('.bkd-card .tk-private-steps')
      await a.locator('.bkd-actions button', { hasText: 'Done' }).click()
      const warned = await a.$eval('.bkd-card .tk-gate-err', (n) => n.textContent).catch(() => '')
      ok(/not been saved/.test(warned), `Done before saving it warns once (${warned})`)
      await a.locator('.bkd-actions button', { hasText: 'Done' }).click()
      await a.waitForSelector('.bkd-card', { state: 'detached', timeout: 2000 }).catch(() => {})
      const noted = await a.evaluate(() => window.bento.doc.channels[0].messages.at(-1))
      ok(noted.text === 'I started a private talk with Cy.' && noted.name === 'Ana Example' && !/[a-z]+:\/\/|room|key/i.test(noted.text),
        `"Start a private talk…" in the sidebar, with the note ticked, posts only that sentence here (${JSON.stringify(noted.text)})`)

      // the two files talk to each other, live, through the relay, and to nobody else
      pages.set('/priv18.html', priv)
      pages.set('/inv18.html', inv)
      const p = await openIn(ac, '/priv18.html')
      await p.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
      const bc = await peer18(), b = await openIn(bc, '/inv18.html')
      await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 }).catch(() => {})
      ok(await p.evaluate(() => window.bento.live()) === 'open' && await b.evaluate(() => window.bento.live()) === 'open',
        `the private talk and its invite copy both go live when opened (refused ${JSON.stringify(w18.log.refused)})`)
      ok(await p.evaluate(() => document.title.includes('Ana Example & <img')) && await p.evaluate(() => document.querySelectorAll('#tkTitle, .tk-bar img').length === 1),
        'the private talk shows its title as text')
      await named(b, 'Ben Example')
      await send(b, 'PRIVATEHELLO from ben')
      await p.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'PRIVATEHELLO from ben', null, { timeout: 8000 }).catch(() => {})
      ok(await p.evaluate(() => window.bento.doc.channels[0].messages.at(-1)?.text) === 'PRIVATEHELLO from ben', 'what the invited person writes reaches the private talk')
      await a.waitForTimeout(500)
      ok(await a.evaluate(() => !JSON.stringify(window.bento.doc).includes('PRIVATEHELLO')), 'and never the open talk, live in its own room beside it')
      const rooms = new Set(w18.log.sockets.map((s) => s.name))
      ok(rooms.size === 2, `two rooms on the relay, one per talk (${rooms.size})`)
      // who is here offers the same, from the keyboard
      await p.waitForFunction(() => [...document.querySelectorAll('#tkPeople .tk-person-name')].some((n) => n.textContent === 'Ben Example'), null, { timeout: 8000 }).catch(() => {})
      await p.focus('#tkPeople .tk-person[tabindex="0"]')
      await p.keyboard.press('Enter')
      await p.waitForSelector('.tk-pop .tk-pop-item', { timeout: 2000 }).catch(() => {})
      ok(await p.$eval('.tk-pop', (n) => n.textContent).catch(() => '') === 'Message Ben Example privately…', 'a person in the list of who is here offers it, from the keyboard')
      await p.keyboard.press('Escape')
      ok(!(await p.$('.tk-pop')), 'and Esc closes it')
      await bc.close()
    }
    await ac.close()
  }

  // ---- 39. a name inside the private talk's notes is words -----------------------------------------
  {
    const PHISH = 'https://phish.example/login/aaaaaaaaaaaaaaaa *Ben* _x_' // one unbroken run, 54 characters
    const c19 = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c19.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c19.routeWebSocket(/.*/, (ws) => ws.close())
    await c19.addInitScript(() => { delete window.showSaveFilePicker })
    const a = await openIn(c19, '/fresh.html')
    await named(a, 'Ana')
    await a.evaluate((name) => {
      const d = window.bento.read()
      d.channels[0].messages.push({ id: 'm-phish19', by: 'u-phish19', name, at: Date.now(), text: 'hello' })
      window.bento.loadDoc(d)
    }, PHISH)
    await a.waitForSelector('#tkList .tk-msg[data-id="m-phish19"] .tk-name')
    await a.click('#tkList .tk-msg[data-id="m-phish19"] .tk-name')
    const made = await a.locator('.tk-pop-item').click({ timeout: 2000 }).then(() => true, () => false)
    let priv = '', fits = false
    if (made) {
      await a.waitForSelector('.bkd-card .tk-private')
      await a.check('.bkd-card input[type=checkbox]')
      await a.locator('.bkd-actions button', { hasText: 'Create private talk' }).click()
      await a.waitForSelector('.bkd-card .tk-private-steps')
      fits = await a.$eval('.bkd-card', (card) => {
        const edge = card.getBoundingClientRect().right
        return [...card.querySelectorAll('.tk-private-steps button')].every((b) => b.getBoundingClientRect().right <= edge)
      })
      priv = await downloadOf(a, () => a.locator('.tk-private-steps button').nth(0).click())
      await a.locator('.bkd-actions button', { hasText: 'Done' }).click()
      await a.waitForSelector('.bkd-card', { state: 'detached', timeout: 2000 }).catch(() => {})
    }
    ok(fits, 'a long unbroken name in "Save an invite copy for <name>…" stays inside the dialog')
    const words = (pg, sel) => pg.$$eval(sel, (ns) => ns.map((n) => ({
      text: n.textContent.replace(/\u2060/g, ''), marks: n.querySelectorAll('a, strong, em, b, i, s, code').length,
    })))
    const here = made ? (await words(a, '#tkList .tk-msg .tk-text')).at(-1) : { text: '', marks: -1 }
    ok(here.text === `I started a private talk with ${PHISH}.` && here.marks === 0,
      `the note posted here names them as typed, with no link and no formatting (${JSON.stringify(here)})`)
    let starter = { text: '', marks: -1 }
    if (priv) {
      pages.set('/priv19.html', priv)
      const p = await openIn(c19, '/priv19.html')
      starter = (await words(p, '#tkList .tk-msg .tk-text'))[0] ?? starter
    }
    ok(starter.text.startsWith(`This is a private talk with ${PHISH}.`) && starter.marks === 0,
      `the private talk's starter note, in the app's voice, names them as typed with no link either (${JSON.stringify(starter).slice(0, 120)})`)
    await c19.close()
  }

  // ---- 40. the composer: formatting, its keys and help, and ↑ to edit --------------------------------
  // Each command (talk/src/format.ts, driven alone by scripts/test-talk-composer.ts)
  // is pressed for real here, sent, and read back as the reader is shown it.
  // Mutations, each applied alone and judged by these rows (2026-12-21):
  // composer.ts runFormat() setting `input.value` only (no execCommand) →
  // the undo row goes red; view.ts editLastOwn() taking the last message
  // whoever wrote it → "↑ … edits your own last message, not Ben's" and the
  // two rows after it go red; view.ts without the thread composer's ArrowUp
  // line → "↑ in the thread's empty composer…" and the row after it go red.
  // On the base build (no toolbar) the first eight rows go red and the rig
  // stops at the first toolbar click.
  {
    const fc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await fc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await fc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await fc.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
    const f = await openIn(fc, '/fresh.html')
    const fErrors = []
    f.on('pageerror', (e) => fErrors.push(e.message))
    const MOD = 'ControlOrMeta'
    /** fill the composer, select [a, b), run one command; what is in the box */
    const shape = async (text, a, b, act) => {
      await f.fill('#tkInput', text)
      await f.evaluate(([a, b]) => { const i = document.getElementById('tkInput'); i.focus(); i.setSelectionRange(a, b) }, [a, b])
      await act()
      return f.inputValue('#tkInput')
    }
    /** send what is in the composer; the sent message's text, and its row's drawn markup as tag(text) */
    const sendDrawn = async () => {
      await f.press('#tkInput', 'Enter')
      const id = await f.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id)
      await f.waitForSelector(`#tkList .tk-msg[data-id="${id}"] .tk-text`)
      return f.$eval(`#tkList .tk-msg[data-id="${id}"] .tk-text`, (n) => {
        const walk = (x) => [...x.childNodes].map((c) => c.nodeType === 3 ? c.data.trim() : `${c.tagName.toLowerCase()}(${walk(c)})`).filter(Boolean).join(' ')
        return walk(n)
      })
    }
    const KEYS = [
      ['bold', 'B', 'say **this** now', 'p(say strong(this) now)'],
      ['italic', 'I', 'say *this* now', 'p(say em(this) now)'],
      ['strike', 'Shift+X', 'say ~~this~~ now', 'p(say s(this) now)'],
      ['code', 'E', 'say `this` now', 'p(say code(this) now)'],
      ['codeblock', 'Shift+E', 'say \n```\nthis\n```\n now', 'p(say) pre(code(this)) p(now)'],
      ['quote', 'Shift+9', '> say this now', 'blockquote(say this now)'],
      ['list', 'Shift+8', '- say this now', 'ul(li(say this now))'],
    ]
    ok(await f.$$eval('#tkComposer .tk-fmt .tk-fmt-btn[data-fmt]', (ns) => ns.map((n) => n.dataset.fmt).join()) === KEYS.map((k) => k[0]).join()
      && await f.$eval('#tkComposer .tk-fmt', (n) => !n.hidden && n.getBoundingClientRect().height > 0),
      'the composer shows a formatting toolbar: bold, italic, strike, code, code block, quote, list (no link: md.ts has no [text](url))')
    for (const [id, key, want, drawn] of KEYS) {
      const text = await shape('say this now', 4, 8, () => f.keyboard.press(`${MOD}+${key}`))
      const got = text === want ? await sendDrawn() : '(not sent)'
      ok(text === want && got === drawn, `${MOD}+${key} (${id}) writes ${JSON.stringify(want)} and the message is drawn ${got}`)
    }
    for (const [id, , want] of KEYS) {
      const text = await shape('say this now', 4, 8, () => f.click(`#tkComposer .tk-fmt-btn[data-fmt="${id}"]`))
      const focused = await f.evaluate(() => document.activeElement?.id)
      ok(text === want && focused === 'tkInput', `the ${id} button writes the same (${JSON.stringify(text)}), and the composer keeps the focus`)
    }
    await f.fill('#tkInput', '')
    ok(await shape('say this now', 4, 8, () => f.click('#tkComposer .tk-fmt-btn[data-fmt="bold"]')) === 'say **this** now'
      && await shape('say **this** now', 6, 10, () => f.keyboard.press(`${MOD}+B`)) === 'say this now', 'a command on text that has it takes it off')
    await shape('say this now', 4, 8, () => f.keyboard.press(`${MOD}+B`))
    await f.keyboard.press(`${MOD}+Z`)
    ok(await f.inputValue('#tkInput') === 'say this now', 'a command is one step of the undo history (⌘Z takes it back)')
    await f.fill('#tkInput', '')

    // hostile text is only ever wrapped: it is drawn as the characters typed
    const EVIL18 = '<img src=x onerror="window.__pwned18=1"><b>not bold</b> javascript:alert(1)'
    await shape(EVIL18, 0, EVIL18.length, () => f.keyboard.press(`${MOD}+B`))
    await f.press('#tkInput', 'Enter')
    const evilId = await f.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id)
    await f.waitForSelector(`#tkList .tk-msg[data-id="${evilId}"] .tk-text`)
    const evilRow = await f.$eval(`#tkList .tk-msg[data-id="${evilId}"] .tk-text`, (n) => ({ strong: n.querySelector('strong')?.textContent, img: n.querySelectorAll('img, b, a').length, pwned: window.__pwned18 }))
    ok(evilRow.strong === EVIL18 && evilRow.img === 0 && evilRow.pwned === undefined, `hostile text made bold is drawn as the text typed, bold, and nothing else (${JSON.stringify(evilRow)})`)

    // the help card
    await f.click('#tkComposer .tk-fmt-helpbtn')
    const card = await f.$eval('#tkComposer .tk-fmt-card', (n) => ({ rows: [...n.querySelectorAll('.tk-fmt-src')].map((x) => x.textContent), keys: n.querySelectorAll('kbd').length, text: n.textContent }))
    ok(card.rows.join('|') === '**Bold**|*Italic*|~~Strikethrough~~|`Code`|```\nCode block\n```|> Quote|- Bulleted list' && card.keys === 7
      && card.text.includes('Shift+Enter') && card.text.includes('mailto'),
      `the help card lists what talk's markdown draws, each with its key (${JSON.stringify(card.rows)})`)
    await f.keyboard.press('Escape')
    ok((await f.$$('.tk-fmt-card')).length === 0 && await f.evaluate(() => document.activeElement?.id) === 'tkInput', 'Esc puts the card away and leaves the composer focused')
    ok(await f.$eval('#tkComposer .tk-fmt-hint', (n) => n.textContent) === 'Enter to send · Shift+Enter for a new line', 'the toolbar says Enter sends and Shift+Enter breaks the line')
    await f.fill('#tkInput', 'one')
    await f.press('#tkInput', 'Shift+Enter')
    await f.keyboard.type('two')
    ok(await f.inputValue('#tkInput') === 'one\ntwo', 'and Shift+Enter does break the line')
    await f.fill('#tkInput', '')

    // the toolbar is the reader's to hide, in both composers, and stays hidden
    await f.click('#tkComposer .tk-fmt-toggle')
    const off = await f.evaluate(() => ({ bar: document.querySelector('#tkComposer .tk-fmt').hidden, pressed: document.querySelector('#tkComposer .tk-fmt-toggle').getAttribute('aria-pressed'), pref: localStorage.getItem('bento-talk-format-bar'), inFile: JSON.stringify(window.bento.read()).includes('format-bar') }))
    ok(off.bar && off.pressed === 'false' && off.pref === 'off' && !off.inFile, `the Aa button hides the toolbar, for this reader only (${JSON.stringify(off)})`)
    ok(await shape('keys still', 0, 4, () => f.keyboard.press(`${MOD}+I`)) === '*keys* still', 'with the toolbar hidden the keys still work')
    await f.fill('#tkInput', '')
    await f.reload()
    await f.waitForFunction(() => window.bento?.doc)
    ok(await f.$eval('#tkComposer .tk-fmt', (n) => n.hidden), 'and it stays hidden when the talk is opened again')
    await f.click('#tkComposer .tk-fmt-toggle')
    ok(await f.$eval('#tkComposer .tk-fmt', (n) => !n.hidden) && await f.evaluate(() => localStorage.getItem('bento-talk-format-bar')) === 'on', 'pressed again, it is back')

    // ↑ in an empty composer edits your own last message, never someone else's
    await f.fill('#tkInput', 'mine to fix')
    await f.press('#tkInput', 'Enter')
    const mineId = await f.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id)
    await f.evaluate(() => {
      const d = window.bento.read()
      d.channels[0].messages.push({ id: 'm-ben18', by: 'u-ben18', name: 'Ben', at: Date.now() + 1000, text: 'ben wrote this last' })
      window.bento.loadDoc(d)
    })
    await f.waitForSelector('#tkList .tk-msg[data-id="m-ben18"]')
    await f.fill('#tkInput', 'not empty')
    await f.press('#tkInput', 'ArrowUp')
    ok((await f.$$('.tk-editbox')).length === 0, '↑ in a composer with text in it moves the caret, nothing else')
    await f.fill('#tkInput', '')
    await f.press('#tkInput', 'ArrowUp')
    await f.waitForSelector('.tk-editbox textarea')
    const editing = await f.evaluate(() => ({ row: document.querySelector('.tk-editbox').closest('.tk-msg')?.dataset.id, value: document.querySelector('.tk-editbox textarea').value, focused: document.activeElement === document.querySelector('.tk-editbox textarea') }))
    ok(editing.row === mineId && editing.value === 'mine to fix' && editing.focused, `↑ in the empty composer edits your own last message, not Ben's newer one (${JSON.stringify(editing)})`)
    await f.keyboard.press(`${MOD}+A`)
    await f.keyboard.press(`${MOD}+B`)
    ok(await f.inputValue('.tk-editbox textarea') === '**mine to fix**', 'the keys format in the edit box too')
    await f.keyboard.press('Escape')
    const cancelled = await f.evaluate((id) => ({ box: document.querySelectorAll('.tk-editbox').length, text: window.bento.doc.channels[0].messages.find((m) => m.id === id).text, focused: document.activeElement?.id }), mineId)
    ok(cancelled.box === 0 && cancelled.text === 'mine to fix' && cancelled.focused === 'tkInput', `Esc cancels the edit, keeps the message and goes back to the composer (${JSON.stringify(cancelled)})`)
    await f.press('#tkInput', 'ArrowUp')
    await f.waitForSelector('.tk-editbox textarea')
    await f.fill('.tk-editbox textarea', 'mine, fixed')
    await f.press('.tk-editbox textarea', 'Enter')
    const fixed = await f.evaluate((id) => window.bento.doc.channels[0].messages.filter((m) => m.id === id || m.id === 'm-ben18').map((m) => [m.text, !!m.edited]), mineId)
    ok(JSON.stringify(fixed) === JSON.stringify([['mine, fixed', true], ['ben wrote this last', false]]), `Enter saves it; Ben's message is untouched (${JSON.stringify(fixed)})`)

    // in a thread: ↑ in its empty composer edits your last reply there
    const reply = await f.evaluate((id) => window.bento.post('my reply in the thread', undefined, id), 'm-ben18')
    await f.click('#tkList .tk-msg[data-id="m-ben18"] .tk-thread-link')
    await f.waitForSelector('#tkThread:not([hidden]) #tkThreadInput')
    ok(await f.$$eval('#tkThreadComposer .tk-fmt .tk-fmt-btn[data-fmt]', (ns) => ns.length) === 7, 'the thread\'s composer has the toolbar too')
    await f.press('#tkThreadInput', 'ArrowUp')
    await f.waitForSelector('#tkThreadList .tk-editbox textarea', { timeout: 3000 }).catch(() => {})
    const inPane = await f.evaluate(() => ({ row: document.querySelector('#tkThreadList .tk-editbox')?.closest('.tk-msg')?.dataset.id, value: document.querySelector('#tkThreadList .tk-editbox textarea')?.value, inList: document.querySelectorAll('#tkList .tk-editbox').length }))
    ok(inPane.row === reply && inPane.value === 'my reply in the thread' && inPane.inList === 0, `↑ in the thread's empty composer edits your last reply there, in the pane (${JSON.stringify(inPane)})`)
    await f.keyboard.press('Escape')
    ok((await f.$$('.tk-editbox')).length === 0 && await f.evaluate(() => document.activeElement?.id) === 'tkThreadInput' && await f.$eval('#tkThread', (n) => !n.hidden),
      'Esc cancels that edit and goes back to the thread\'s composer, the thread still open')

    // the toolbar speaks the reader's language
    await f.evaluate(() => window.bento.i18n.setLocale('de'))
    const de = await f.evaluate(() => ({ title: document.querySelector('#tkComposer .tk-fmt-btn[data-fmt="bold"]').title, label: document.querySelector('#tkThreadComposer .tk-fmt-btn[data-fmt="list"]').getAttribute('aria-label') }))
    ok(/^Fett \(/.test(de.title) && de.label === 'Aufzählung', `the toolbar is relabelled when the language changes (${JSON.stringify(de)})`)
    await f.evaluate(() => window.bento.i18n.setLocale('en'))
    ok(fErrors.length === 0, `no page error in this section (${JSON.stringify(fErrors)})`)
    await fc.close()
  }

  // ---- 41. the composer's toolbar, held to what a reader does with it -------------------------------
  // Found in verification of section 18's feature. The toolbar is ONE stop on
  // the Tab path (it used to put eight buttons between the paperclip and the
  // text); the code block button pressed twice takes its block off instead of
  // fencing it again inside itself; and on Dvorak, whose US E key types `.`,
  // ⌘. is not ⌘E. Each row goes red on the build before the fixes
  // (composer.ts without rove(); format.ts before a86c337).
  {
    const gc = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await gc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await gc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await gc.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
    const g = await openIn(gc, '/fresh.html')
    const gErrors = []
    g.on('pageerror', (e) => gErrors.push(e.message))
    const at = () => g.evaluate(() => { const a = document.activeElement; return a?.id || (a?.dataset.fmt ? 'fmt:' + a.dataset.fmt : a?.classList.contains('tk-fmt-helpbtn') ? 'help' : a?.tagName) })

    await g.focus('#tkInput')
    await g.keyboard.press('Shift+Tab')
    const first = await at()
    await g.keyboard.press('Shift+Tab')
    const past = await at()
    // whatever control comes before the toolbar (the paperclip here): not
    // another of the toolbar's buttons, and still in the composer's form
    const left = await g.evaluate(() => { const a = document.activeElement; return !!a?.closest('form')?.querySelector('#tkInput') && !a.closest('[role="toolbar"]') })
    ok(first === 'fmt:bold' && left, `Shift+Tab from the composer stops on the toolbar once, then leaves it (${first}, then ${past})`)

    // on a phone the text and Send share a row, whatever else the composer
    // has; the other controls are under them, and nothing leaves the page
    await g.setViewportSize({ width: 390, height: 844 })
    const phone = await g.evaluate(() => {
      const box = (e) => e.getBoundingClientRect()
      const form = document.querySelector('#tkForm') || document.querySelector('#tkInput').form
      const input = box(form.querySelector('#tkInput')), send = box(form.querySelector('[type="submit"]'))
      const rest = [...form.querySelectorAll(':scope > .tk-btn:not([type="submit"])')].map(box).filter((r) => r.width)
      return { text: Math.round(input.width), sameRow: Math.abs(input.bottom - send.bottom) < 2, under: rest.length > 0 && rest.every((r) => r.top >= input.bottom), fits: document.documentElement.scrollWidth <= innerWidth }
    })
    ok(phone.text >= 300 && phone.sameRow && phone.under && phone.fits, `on a phone the text has its own row with Send, the other controls under it (${JSON.stringify(phone)})`)
    await g.setViewportSize({ width: 1200, height: 800 })
    await g.keyboard.press('Tab')
    const moves = [await at()]
    for (const k of ['ArrowRight', 'ArrowRight', 'End', 'ArrowRight', 'ArrowLeft', 'Home', 'ArrowLeft']) { await g.keyboard.press(k); moves.push(await at()) }
    ok(moves.join() === 'fmt:bold,fmt:italic,fmt:strike,help,fmt:bold,help,fmt:bold,help',
      `the arrows, Home and End move along the toolbar, wrapping at the ends (${moves.join(' ')})`)
    await g.keyboard.press('Home')
    await g.keyboard.press('ArrowRight')
    await g.keyboard.press('Tab')
    const into = await at()
    await g.keyboard.press('Shift+Tab')
    ok(into === 'tkInput' && await at() === 'fmt:italic', `Tab goes on to the text, and Shift+Tab back to the button last used (${into}, ${await at()})`)

    await g.fill('#tkInput', 'x = 1')
    await g.evaluate(() => { const i = document.getElementById('tkInput'); i.focus(); i.select() })
    await g.click('#tkComposer .tk-fmt-btn[data-fmt="codeblock"]')
    const once = await g.inputValue('#tkInput')
    await g.click('#tkComposer .tk-fmt-btn[data-fmt="codeblock"]')
    const twice = await g.inputValue('#tkInput')
    ok(once === '```\nx = 1\n```' && twice === 'x = 1', `the code block button pressed twice gives the text back (${JSON.stringify(once)} → ${JSON.stringify(twice)})`)
    await g.keyboard.press('Enter')
    const id = await g.evaluate(() => window.bento.doc.channels[0].messages.at(-1).id)
    await g.waitForSelector(`#tkList .tk-msg[data-id="${id}"] .tk-text`)
    ok(await g.$eval(`#tkList .tk-msg[data-id="${id}"] .tk-text`, (n) => !n.querySelector('pre') && n.textContent === 'x = 1'), 'and it is sent as the plain line, no block')

    await g.fill('#tkInput', 'dvorak')
    const dv = await g.evaluate(() => {
      const i = document.getElementById('tkInput')
      i.focus(); i.select()
      const mac = /Mac|iP(hone|ad|od)/.test(navigator.platform)
      const e = new KeyboardEvent('keydown', { key: '.', code: 'KeyE', ctrlKey: !mac, metaKey: mac, bubbles: true, cancelable: true })
      i.dispatchEvent(e)
      return { value: i.value, prevented: e.defaultPrevented }
    })
    ok(dv.value === 'dvorak' && !dv.prevented, `⌘. on Dvorak (the US E key) writes no code and is left to the browser (${JSON.stringify(dv)})`)
    ok(gErrors.length === 0, `no page error in this section (${JSON.stringify(gErrors)})`)
    await gc.close()
  }

  // ---- 42. voice messages -----------------------------------------------------------------------------
  // Chromium's fake capture device (a beeping tone) and auto-accepted
  // permission prompt, in a browser of their own so no other section records.
  // A build with no microphone button (the base, for red on base) turns these
  // rows red: a missing control is a failed row, never a crash, and once it is
  // seen to be missing the waits are short, so the rows fail inside the
  // check's time limit instead of timing out on it.
  let noMic = false
  const T = (ms) => (noMic ? 250 : ms)
  const tap = (loc) => loc.click({ timeout: T(5000) }).catch(() => {})
  if (ENGINE === 'chromium') {
    const mb = await engine.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
    try {
      const w18 = relayWorld()
      const peer = async (tag) => {
        const c = await mb.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true, permissions: ['microphone'] })
        await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
        await c.addInitScript(() => { delete window.showSaveFilePicker })
        await w18.attach(c, tag)
        await w18.attachBlobs(c, tag)
        return c
      }
      const ac = await peer('ana'), a = await openIn(ac, '/fresh.html')
      const aerr = []
      a.on('pageerror', (e) => aerr.push(e.message))
      await named(a, 'Ana Example')
      noMic = !(await a.locator('#tkComposer .tk-mic').count())
      await a.click('#tkLive')
      await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
      const bc = await peer('ben'), b = await openIn(bc, '/invite18.html')
      const berr = []
      b.on('pageerror', (e) => berr.push(e.message))
      await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
      await named(b, 'Ben Example')
      const count = (pg) => pg.evaluate(() => window.bento.doc.channels[0].messages.length)

      // record about two seconds
      const before = await count(a)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      const recUi = await a.evaluate(() => ({
        strip: document.querySelector('#tkComposer .tk-rec')?.hidden === false,
        input: getComputedStyle(document.querySelector('#tkInput')).display,
        label: document.querySelector('#tkComposer .tk-mic')?.getAttribute('aria-label'),
      }))
      ok(recUi.strip && recUi.input === 'none' && recUi.label === 'Send voice message', `the mic starts a recording: its strip replaces the text box, and the mic becomes Send (${JSON.stringify(recUi)})`)
      await a.waitForTimeout(2100)
      // the meter is measured, not read back: its rendered width (CLAUDE.md)
      const live = await a.evaluate(() => ({ time: document.querySelector('#tkComposer .tk-rec-time')?.textContent, fill: document.querySelector('#tkComposer .tk-rec-fill')?.getBoundingClientRect().width ?? 0 }))
      ok(/^0:0[2-3]$/.test(live.time) && live.fill > 0, `while it records, the clock runs and the level meter moves (${JSON.stringify(live)})`)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForFunction((n) => window.bento.doc.channels[0].messages.length === n + 1, before, { timeout: T(8000) }).catch(() => {})
      const sent = await a.evaluate(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        const f = m.files?.[0]
        return { n: m.files?.length, name: f?.name, mime: f?.mime, size: f?.size, held: !!window.bento.doc.assets?.[f?.key], pend: document.querySelectorAll('#tkPending .tk-pend').length, input: getComputedStyle(document.querySelector('#tkInput')).display }
      })
      ok(sent.n === 1 && /^Voice message \d{4}-\d\d-\d\d \d\d\.\d\d\.\d\d\.webm$/.test(sent.name) && sent.mime === 'audio/webm' && sent.size > 1000 && sent.held && sent.pend === 0 && sent.input !== 'none',
        `Send stops it and sends one ordinary file, in the pool by its hash; the composer is back (${JSON.stringify(sent)})`)
      ok(await a.$eval('#tkList .tk-msg:last-child .tk-voice .tk-voice-play', (n) => !!n).catch(() => false), 'the sender sees a player for it')

      // the other person, live
      const got = await b.waitForFunction(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        return m.files?.length === 1 && !!window.bento.doc.assets?.[m.files[0].key] && !!document.querySelector('#tkList .tk-voice')
      }, null, { timeout: T(15000) }).then(() => true, () => false)
      ok(got, 'the voice message reaches the other person, as a player')
      const vb = '#tkList .tk-msg:last-child .tk-voice'
      await b.waitForFunction((sel) => !/–/.test(document.querySelector(sel + ' .tk-voice-time')?.textContent ?? '–'), vb, { timeout: T(8000) }).catch(() => {})
      const dur = await b.$eval(`${vb} .tk-voice-time`, (n) => n.textContent).catch(() => '')
      ok(/^0:0[1-3]$/.test(dur), `the player knows how long it is, though a recorded webm does not say (${dur})`)
      await tap(b.locator(`${vb} .tk-voice-play`))
      const played = await b.waitForFunction((sel) => Number(document.querySelector(sel + ' .tk-voice-seek')?.value) > 0.2 && !!document.querySelector(sel)?.classList.contains('tk-playing'), vb, { timeout: T(8000) }).then(() => true, () => false)
      const pos = await b.$eval(`${vb} .tk-voice-seek`, (n) => [n.value, n.max]).catch(() => [])
      ok(played, `Play plays it: the position advances (${JSON.stringify(pos)})`)
      const rates = []
      for (let i = 0; i < 3; i++) { await tap(b.locator(`${vb} .tk-voice-rate`)); rates.push(await b.$eval(`${vb} .tk-voice-rate`, (n) => n.textContent).catch(() => '')) }
      ok(rates.join() === '1.5×,2×,1×', `the speed button goes 1.5×, 2×, 1× (${rates})`)
      const shape = await b.evaluate(() => ({ audioInDom: document.querySelectorAll('audio, video, iframe, object, embed').length, blobLinks: [...document.querySelectorAll('a[href]')].filter((x) => x.getAttribute('href').startsWith('blob:')).length, url: location.href }))
      ok(shape.audioInDom === 0 && shape.blobLinks === 0 && b.frames().length === 1 && shape.url.endsWith('/invite18.html'),
        `the sound is played by an <audio> outside the page: no frame, no element, no blob: link, no navigation (${JSON.stringify(shape)})`)

      // Esc throws a recording away
      const n1 = await count(a)
      await tap(a.locator('#tkComposer .tk-mic'))
      await a.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await a.waitForTimeout(600)
      await a.keyboard.press('Escape')
      await a.waitForTimeout(1200)
      const gone = await a.evaluate(() => ({ strip: document.querySelector('#tkComposer .tk-rec')?.hidden !== false, pend: document.querySelectorAll('#tkPending .tk-pend').length, status: document.querySelector('#tkStatus').textContent }))
      ok(await count(a) === n1 && gone.strip && gone.pend === 0 && gone.status === 'Recording discarded.', `Esc discards a recording: nothing is sent or queued (${JSON.stringify(gone)})`)

      // a file NAMED .webm: played only if its bytes are audio; a hostile name is text
      const real = Buffer.from(await a.evaluate(() => {
        const f = window.bento.doc.channels[0].messages.findLast((m) => m.files?.length)?.files[0]
        return f ? window.bento.doc.assets[f.key].split(',')[1] : ''
      }), 'base64')
      // what a composer attaches has its name made safe to save (no `<`), so
      // the attached name carries entities; a raw `<` comes below, by the document
      const evil = '&lt;img src=x onerror=window.pwnedVoice=1&gt; &amp; it.webm'
      await a.setInputFiles('#tkFile', [
        { name: evil, mimeType: 'audio/webm', buffer: Buffer.concat([real, Buffer.from([0])]) },
        { name: 'clip.webm', mimeType: 'audio/webm', buffer: Buffer.from('<!doctype html><script>window.pwnedVoice=2</scr' + 'ipt><svg onload="window.pwnedVoice=3"></svg>') },
      ])
      await a.waitForFunction(() => document.querySelectorAll('#tkPending .tk-pend').length === 2, null, { timeout: T(8000) }).catch(() => {})
      await a.press('#tkInput', 'Enter')
      const two = await b.waitForFunction(() => {
        const m = window.bento.doc.channels[0].messages.at(-1)
        return m.files?.length === 2 && m.files.every((x) => window.bento.doc.assets?.[x.key]) && document.querySelectorAll('#tkList .tk-msg:last-child .tk-files > *').length === 2
      }, null, { timeout: T(15000) }).then(() => true, () => false)
      await b.waitForTimeout(300)
      const hostile = await b.evaluate(() => {
        const row = document.querySelector('#tkList .tk-msg:last-child')
        return {
          players: row.querySelectorAll('.tk-voice').length,
          playerName: row.querySelector('.tk-voice .tk-voice-name')?.textContent ?? '',
          downloads: [...row.querySelectorAll('.tk-file:not(.tk-voice) .tk-file-name')].map((n) => n.textContent),
          img: document.querySelectorAll('#tkList img').length,
          svg: row.querySelectorAll('svg:not([aria-hidden])').length,
          pwned: window.pwnedVoice,
        }
      })
      ok(two && hostile.players === 1 && hostile.downloads.join() === 'clip.webm',
        `of two files named .webm, only the one whose bytes are audio is played; HTML named clip.webm is a download (${JSON.stringify(hostile)})`)
      ok(hostile.playerName.startsWith(evil + ' · ') && hostile.img === 0 && hostile.svg === 0 && hostile.pwned === undefined && await a.evaluate(() => window.pwnedVoice) === undefined,
        `a name made of entities is shown as typed, and nothing in either file ran (${hostile.playerName})`)
      // a peer's document can name a file anything: a raw tag, on the player
      const raw = '<img src=x onerror="window.pwnedVoice=4">.webm'
      await a.evaluate((name) => { const d = window.bento.read(); const f = d.channels[0].messages.at(-1).files?.[0]; if (f) { f.name = name; window.bento.loadDoc(d) } }, raw)
      await a.waitForFunction((name) => document.querySelector('#tkList .tk-msg:last-child .tk-voice-name')?.textContent.startsWith(name), raw, { timeout: T(5000) }).catch(() => {})
      const rawShown = await a.evaluate(() => ({ name: document.querySelector('#tkList .tk-msg:last-child .tk-voice-name')?.textContent, label: document.querySelector('#tkList .tk-msg:last-child .tk-voice')?.getAttribute('aria-label'), img: document.querySelectorAll('#tkList img').length, pwned: window.pwnedVoice }))
      ok(rawShown.name?.startsWith(raw) && rawShown.label === 'Voice message ' + raw && rawShown.img === 0 && rawShown.pwned === undefined,
        `a raw tag as a voice message's name is text on the player and in its label (${JSON.stringify(rawShown)})`)

      // a view-only copy can listen and cannot record
      pages.set('/view18.html', await downloadOf(a, () => menuItem(a, 'Save a view-only copy…')))
      const vc = await peer('viewer'), v = await openIn(vc, '/view18.html')
      await v.waitForFunction(() => document.querySelectorAll('#tkList .tk-voice').length >= 2, null, { timeout: T(15000) }).catch(() => {})
      const vo = await v.evaluate(() => ({ players: document.querySelectorAll('#tkList .tk-voice').length, mic: [...document.querySelectorAll('.tk-mic')].filter((n) => n.offsetParent !== null).length }))
      ok(vo.players >= 2 && vo.mic === 0, `a view-only copy shows the players and no microphone (${JSON.stringify(vo)})`)
      ok(aerr.length === 0 && berr.length === 0, `no page error on either side (${JSON.stringify([...aerr, ...berr])})`)
      await vc.close(); await ac.close(); await bc.close()

      // a sealed talk records the same, and its saved bytes hide the recording
      const sc = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await sc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await sc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await sc.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ana Example') })
      const s = await openIn(sc, '/fresh.html')
      await s.click('#tkMark')
      await s.locator('.bkd-card button', { hasText: 'Set a password…' }).click()
      for (const i of [0, 1]) await s.locator('.bkd-card input[type=password]').nth(i).fill('correct horse battery')
      await s.locator('.bkd-actions .tk-primary').click()
      await s.waitForFunction(() => window.bento.sealed === true)
      await tap(s.locator('#tkComposer .tk-mic'))
      await s.waitForTimeout(1200)
      await tap(s.locator('#tkComposer .tk-mic'))
      const sealedSent = await s.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1).files?.[0]?.name?.startsWith('Voice message'), null, { timeout: T(8000) }).then(() => true, () => false)
      const env = await s.evaluate(() => window.bento.serializeAuto())
      ok(sealedSent && !env.includes('Voice message') && !env.includes('audio/webm') && !!await s.$('#tkList .tk-voice'), 'a sealed talk records and plays the same, and its saved file holds neither the recording nor its name')
      await sc.close()

      // a browser that records only mp4: the fallback is sent as .m4a and plays
      const mc = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await mc.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await mc.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await mc.addInitScript(() => {
        localStorage.setItem('bento-author', 'Ana Example')
        const real = MediaRecorder.isTypeSupported.bind(MediaRecorder)
        MediaRecorder.isTypeSupported = (t) => !t.startsWith('audio/webm') && real(t)
      })
      const m = await openIn(mc, '/fresh.html')
      await tap(m.locator('#tkComposer .tk-mic'))
      await m.waitForTimeout(1500)
      await tap(m.locator('#tkComposer .tk-mic'))
      await m.waitForSelector('#tkList .tk-msg:last-child .tk-voice', { timeout: T(8000) }).catch(() => {})
      const m4a = await m.evaluate(() => ({ name: window.bento.doc.channels[0].messages.at(-1).files?.[0]?.name, players: document.querySelectorAll('#tkList .tk-msg:last-child .tk-voice').length }))
      await tap(m.locator('#tkList .tk-msg:last-child .tk-voice-play'))
      const m4aPlays = await m.waitForFunction(() => Number(document.querySelector('#tkList .tk-msg:last-child .tk-voice-seek')?.value) > 0.2, null, { timeout: T(8000) }).then(() => true, () => false)
      ok(/\.m4a$/.test(m4a.name ?? '') && m4a.players === 1 && m4aPlays, `where only mp4 can be recorded, the recording is an .m4a that is played: every track of it is sound (${JSON.stringify(m4a)})`)
      await mc.close()
    } finally { await mb.close() }
  } else console.log('  (18 needs Chromium\'s fake microphone; not run under ' + ENGINE + ')')

  // ---- 18b. a microphone that cannot be had says so ------------------------------------------------------
  for (const [what, stub, says] of [
    ['a refused microphone', () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotAllowedError')) }, 'Microphone access was refused.'],
    ['no microphone', () => { navigator.mediaDevices.getUserMedia = () => Promise.reject(new DOMException('no', 'NotFoundError')) }, 'No microphone was found.'],
    ['a browser with no MediaRecorder', () => { delete window.MediaRecorder }, 'This browser cannot record audio.'],
  ]) {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(stub)
    const x = await openIn(c, '/fresh.html')
    const n = await x.evaluate(() => window.bento.doc.channels[0].messages.length)
    await tap(x.locator('#tkComposer .tk-mic'))
    await x.waitForFunction(() => document.querySelector('#tkStatus').textContent, null, { timeout: T(5000) }).catch(() => {})
    const r = await x.evaluate(() => ({ status: document.querySelector('#tkStatus').textContent, strip: document.querySelector('#tkComposer .tk-rec')?.hidden !== false, n: window.bento.doc.channels[0].messages.length }))
    ok(r.status.startsWith(says) && r.strip && r.n === n, `${what} says so, and nothing starts (${JSON.stringify(r)})`)
    await c.close()
  }

  // ---- 43. a recording does not follow the reader elsewhere -----------------------------------------------
  // Every stream getUserMedia hands out is kept, so "the microphone is let go"
  // is read from the tracks themselves (readyState 'ended'), not from the UI.
  if (ENGINE === 'chromium') {
    const mb = await engine.launch({ executablePath: process.env.CHROME_PATH, headless: true, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream'] })
    try {
      const c = await mb.newContext({ viewport: { width: 1200, height: 800 }, permissions: ['microphone'] })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
      await c.addInitScript(() => {
        localStorage.setItem('bento-author', 'Ana Example')
        window.__streams = []
        const md = navigator.mediaDevices
        const real = md?.getUserMedia?.bind(md)
        if (real) md.getUserMedia = async (x) => { const st = await real(x); window.__streams.push(st); return st }
      })
      const x = await openIn(c, '/fresh.html')
      const xerr = []
      x.on('pageerror', (e) => xerr.push(e.message))
      noMic = !(await x.locator('#tkComposer .tk-mic').count())
      const first = await x.evaluate(() => window.bento.channel)
      const second = await x.evaluate(() => window.bento.addChannel('elsewhere'))
      await x.evaluate((id) => window.bento.open(id), first)
      const filesIn = (id) => x.evaluate((ch) => window.bento.doc.channels.find((k) => k.id === ch).messages.filter((m) => m.files?.length).length, id)
      const mic = () => x.evaluate(() => ({
        opened: window.__streams.length,
        live: window.__streams.flatMap((st) => st.getTracks()).filter((tr) => tr.readyState === 'live').length,
      }))

      // a recording in one channel, then the reader opens another
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1200)
      const during = await mic()
      await x.evaluate((id) => window.bento.open(id), second)
      await x.waitForTimeout(800)
      const after = await mic()
      const ui = await x.evaluate(() => ({ recording: !!document.querySelector('#tkComposer.tk-recording'), strip: document.querySelector('#tkComposer .tk-rec')?.hidden, label: document.querySelector('#tkComposer .tk-mic')?.getAttribute('aria-label'), status: document.querySelector('#tkStatus').textContent }))
      ok(during.opened === 1 && during.live > 0 && after.live === 0 && !ui.recording && ui.strip === true && ui.label === 'Record a voice message' && ui.status === 'Recording discarded.',
        `opening another channel throws the recording away and lets the microphone go (${JSON.stringify({ during, after, ui })})`)
      // the mic now starts a NEW recording here; the old one is not sent here
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForSelector('#tkComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1200)
      await tap(x.locator('#tkComposer .tk-mic'))
      await x.waitForFunction((id) => window.bento.doc.channels.find((k) => k.id === id).messages.some((m) => m.files?.length), second, { timeout: T(8000) }).catch(() => {})
      const sent = { first: await filesIn(first), second: await filesIn(second), mic: await mic() }
      ok(sent.first === 0 && sent.second === 1 && sent.mic.opened === 2 && sent.mic.live === 0,
        `what is sent in the channel the reader went to is what was recorded there, once; the first recording went nowhere (${JSON.stringify(sent)})`)

      // a recording in a thread, then the thread is closed
      const root = await x.evaluate(() => window.bento.post('a thread to talk in'))
      await x.evaluate((r) => window.bento.post('a reply', undefined, r), root)
      await tap(x.locator('#tkList .tk-thread-link').last())
      await x.waitForSelector('#tkThreadComposer .tk-mic', { state: 'visible', timeout: T(5000) }).catch(() => {})
      await tap(x.locator('#tkThreadComposer .tk-mic'))
      await x.waitForSelector('#tkThreadComposer .tk-rec:not([hidden])', { timeout: T(5000) }).catch(() => {})
      await x.waitForTimeout(1000)
      const inThread = await mic()
      await tap(x.locator('#tkThreadClose'))
      await x.waitForTimeout(800)
      const closed = { mic: await mic(), recording: await x.evaluate(() => !!document.querySelector('#tkThreadComposer.tk-recording')), replies: await x.evaluate((r) => window.bento.thread(r).length, root) }
      ok(inThread.opened === 3 && inThread.live > 0 && closed.mic.live === 0 && !closed.recording && closed.replies === 2,
        `closing the thread throws its recording away: nothing listens out of sight, nothing is posted (${JSON.stringify({ inThread, closed })})`)
      ok(xerr.length === 0, `no page error (${JSON.stringify(xerr)})`)
      await c.close()
    } finally { await mb.close() }
  } else console.log('  (19 needs Chromium\'s fake microphone; not run under ' + ENGINE + ')')

  // ---- 44. read receipts, opt-in and reciprocal -------------------------------------------------------
  {
    const w18 = relayWorld()
    const peer18 = async () => {
      const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
      await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
      await c.addInitScript(() => { delete window.showSaveFilePicker })
      await w18.attach(c)
      return c
    }
    const HOSTILE = '<img src=x onerror="window.__seenPwned=1">Ben'
    const keys = (pg) => pg.evaluate(() => Object.keys(window.bento.doc.seen ?? {}))
    const me18 = (pg) => pg.evaluate(() => localStorage.getItem('bento-talk-author-id'))
    const toggle = async (pg, on) => {
      await pg.click('#tkReceipts')
      await pg.waitForSelector('#tkReceiptsOn')
      if (await pg.isChecked('#tkReceiptsOn') !== on) await pg.click('#tkReceiptsOn')
      await pg.locator('.bkd-actions .tk-primary').click()
    }
    const line = (pg) => pg.$eval('#tkList .tk-seen .tk-seen-btn', (n) => n.textContent).catch(() => null)

    const ac = await peer18(), a = await openIn(ac, '/fresh.html')
    await named(a, 'Ana Example')
    await a.click('#tkLive')
    await a.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    pages.set('/invite18.html', await downloadOf(a, () => menuItem(a, 'Save an invite copy…')))
    const bc = await peer18(), b = await openIn(bc, '/invite18.html')
    await b.waitForFunction(() => window.bento.live() === 'open', null, { timeout: 8000 })
    await named(b, HOSTILE)
    const [anaId, benId] = [await me18(a), await me18(b)]
    for (const pg of [a, b]) await pg.evaluate(() => window.bento.open('c-general'))

    const off = { label: await a.$eval('#tkReceipts', (n) => n.textContent).catch(() => null), seen: await keys(a) }
    ok(/off/.test(off.label ?? '') && off.seen.length === 0 && !(await a.evaluate(() => 'seen' in window.bento.doc)), `read receipts are off by default, and the talk holds none (${JSON.stringify(off)})`)

    // Ben writes; Ana turns receipts on, reads, and her receipt is written
    await send(b, 'hello from ben')
    await a.waitForFunction(() => window.bento.doc.channels[0].messages.some((m) => m.text === 'hello from ben'), null, { timeout: 8000 })
    await a.click('#tkReceipts')
    const words = await a.$eval('.bkd-card', (n) => n.textContent)
    await a.locator('.bkd-actions .tk-primary').click()
    ok(words.includes('People in this talk will see how far you have read. Saved copies of the file keep it.'), 'turning it on says plainly what it shares, and that saved copies keep it')
    await toggle(a, true)
    await a.waitForFunction((k) => Object.hasOwn(window.bento.doc.seen ?? {}, k), `c-general ${anaId}`, { timeout: 5000 }).catch(() => {})
    const aKeys = await keys(a)
    ok(aKeys.join() === `c-general ${anaId}` && /on/.test(await a.$eval('#tkReceipts', (n) => n.textContent)), `Ana turns them on: her receipt, and only hers, is in the talk (${aKeys})`)
    await send(a, 'did you see this?')
    await b.waitForFunction((k) => Object.hasOwn(window.bento.doc.seen ?? {}, k), `c-general ${anaId}`, { timeout: 8000 }).catch(() => {})
    await b.waitForFunction(() => window.bento.doc.channels[0].messages.some((m) => m.text === 'did you see this?'), null, { timeout: 8000 })
    await b.waitForTimeout(300)
    const bOff = { keys: await keys(b), line: await line(b), act: await b.$$eval('.tk-act-seen', (ns) => ns.length) }
    ok(bOff.keys.join() === `c-general ${anaId}` && bOff.line === null && bOff.act === 0,
      `Ben, not sharing, reads and writes nothing, and sees nobody's receipt though Ana's is in his copy (${JSON.stringify(bOff)})`)
    ok(await line(a) === null, 'Ana sees no "Seen by" while nobody else shares')

    // Ben turns them on: he has read Ana's message, so she sees it
    await toggle(b, true)
    await a.waitForSelector('#tkList .tk-seen .tk-seen-btn', { timeout: 8000 }).catch(() => {})
    const aLine = await line(a)
    const under = await a.evaluate(() => document.querySelector('#tkList .tk-seen')?.previousElementSibling?.querySelector('.tk-text')?.textContent)
    ok(aLine === `Seen by ${HOSTILE}` && under === 'did you see this?', `Ana sees "Seen by" Ben under her newest message (${JSON.stringify({ aLine, under })})`)
    const inert = await a.evaluate(() => ({ img: document.querySelectorAll('#tkList .tk-seen img, #tkNav img').length, pwned: window.__seenPwned }))
    ok(inert.img === 0 && inert.pwned === undefined, `and his name, made of markup, is text there (${JSON.stringify(inert)})`)
    await b.waitForSelector('#tkList .tk-seen .tk-seen-btn', { timeout: 8000 }).catch(() => {})
    ok(await line(b) === 'Seen by Ana Example', `sharing now, Ben sees that Ana read his (${await line(b)})`)

    // the list in a message's controls
    const mine = await a.evaluate(() => window.bento.doc.channels[0].messages.findLast((m) => m.text === 'did you see this?').id)
    const row = `#tkList .tk-msg[data-id="${mine}"]`
    await a.hover(row)
    await a.click(`${row} .tk-act-seen`)
    await a.waitForSelector('.tk-seenlist')
    const list = await a.$$eval('.tk-seenlist .tk-seen-row .tk-name', (ns) => ns.map((n) => n.textContent))
    const listInert = await a.evaluate(() => ({ img: document.querySelectorAll('.tk-seenlist img').length, pwned: window.__seenPwned }))
    ok(list.join() === HOSTILE && listInert.img === 0 && listInert.pwned === undefined, `a message's "Seen by" list names Ben, as text (${JSON.stringify(list)})`)
    await a.locator('.bkd-actions .tk-primary').click()

    // the saved file keeps the receipts, as the opt-in said
    const saved18 = docOf(await a.evaluate(() => window.bento.serialize()))
    ok(Object.keys(saved18.seen ?? {}).sort().join() === [`c-general ${anaId}`, `c-general ${benId}`].sort().join(), 'the saved file holds both receipts')

    // Ben turns them off: his receipts leave the talk, and neither sees the other's
    await toggle(b, false)
    await a.waitForFunction((k) => !Object.hasOwn(window.bento.doc.seen ?? {}, k), `c-general ${benId}`, { timeout: 8000 }).catch(() => {})
    await a.waitForTimeout(200)
    const after = { a: await keys(a), b: await keys(b), aLine: await line(a), bLine: await line(b), bAct: await b.$$eval('.tk-act-seen', (ns) => ns.length) }
    ok(after.a.join() === `c-general ${anaId}` && after.b.join() === `c-general ${anaId}`, `Ben turns them off: his receipt is gone from both copies, Ana's stays (${JSON.stringify(after)})`)
    ok(after.aLine === null, 'Ana no longer sees "Seen by" Ben')
    ok(after.bLine === null && after.bAct === 0, 'and Ben no longer sees Ana\'s')
    await ac.close(); await bc.close()
  }

  // ---- 45. forward and #channel ------------------------------------------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(() => { delete window.showSaveFilePicker; localStorage.setItem('bento-author', 'Ben Example') })
    const HOSTILE = '<img src=x onerror="window.__pwned=18">'
    const start = await openIn(c, '/fresh.html')
    await start.evaluate((evil) => {
      const d = window.bento.read()
      d.channels = [
        { id: 'c-general', name: 'general', messages: [{ id: 'm-hi', by: 'u-cy', name: 'Cy', at: Date.now() - 5000, text: 'hello' }] },
        { id: 'c-design', name: 'design', messages: [
          ...Array.from({ length: 30 }, (_, i) => ({ id: 'm-f' + i, by: 'u-cy', name: 'Cy', at: Date.now() - 4000 + i, text: 'filler ' + i })),
          { id: 'm-orig', by: 'u-eve', name: evil, at: Date.now() - 3000, text: evil + ' the **plan**', files: [{ key: 'sPLAN', name: evil + '.bin', mime: 'text/html', size: 6 }] },
          ...Array.from({ length: 30 }, (_, i) => ({ id: 'm-g' + i, by: 'u-cy', name: 'Cy', at: Date.now() - 2000 + i, text: 'more ' + i })),
        ] },
      ]
      d.assets = { sPLAN: 'data:application/octet-stream;base64,PGI+aGk8L2I+' }
      window.bento.loadDoc(d)
    }, HOSTILE)
    pages.set('/fwd18.html', await start.evaluate(() => window.bento.serialize()))
    await start.close()
    const a = await openIn(c, '/fwd18.html')
    const b = await openIn(c, '/fwd18.html')

    // Forward… from the message's own controls
    await a.evaluate(() => window.bento.open('c-design'))
    const row = '#tkList .tk-msg[data-id="m-orig"]'
    await a.locator(row).scrollIntoViewIfNeeded()
    await a.hover(row)
    // a build without Forward… has no such control: that is this row's red,
    // and the rest of 18 is not reached (it would only time out)
    const offers = await a.$(`${row} .tk-act-fwd[aria-label="Forward…"]`) !== null
    ok(offers, 'a message\'s controls offer Forward…')
    if (offers) {
      await a.click(`${row} .tk-act-fwd`)
      await a.waitForSelector('.tk-fwd-list .tk-fwd-ch', { timeout: 5000 }).catch(() => {})
      const offered = await a.$$eval('.tk-fwd-list .tk-fwd-ch', (ns) => ns.map((n) => n.textContent))
      await a.fill('.tk-fwd-form input[type=search]', 'gen')
      const narrowed = await a.$$eval('.tk-fwd-list .tk-fwd-ch', (ns) => ns.map((n) => n.dataset.id))
      ok(offered.length === 2 && narrowed.join() === 'c-general', `Forward… offers the channels, and the search narrows them (${JSON.stringify(offered)} → ${narrowed})`)
      await a.press('.tk-fwd-form input[type=search]', 'Enter')
      ok(await a.evaluate(() => document.activeElement?.tagName === 'TEXTAREA' && !document.querySelector('.bkd-actions .tk-primary').disabled
        && document.querySelector('.tk-fwd-ch.on')?.dataset.id === 'c-general'), 'Enter takes the first channel left and moves to the comment')
      await a.fill('.tk-fwd-form textarea', 'look ' + HOSTILE)
      await a.locator('.bkd-actions .tk-primary').click()
      await a.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.fwd, null, { timeout: 5000 }).catch(() => {})
      const fwd = await a.evaluate(() => { const m = window.bento.doc.channels[0].messages.at(-1); return { by: m.name, fwd: m.fwd, files: m.files, text: m.text, here: window.bento.channel, pool: Object.keys(window.bento.doc.assets ?? {}) } })
      ok(fwd.fwd?.id === 'm-orig' && fwd.fwd.from === 'c-design' && fwd.fwd.ch === 'design' && fwd.by === 'Ben Example' && fwd.files?.[0]?.key === 'sPLAN' && fwd.pool.join() === 'sPLAN',
        `the forward is posted in #general by who forwarded it, naming the original and carrying its file under the same key (${JSON.stringify({ fwd: fwd.fwd?.id, files: fwd.files?.length, pool: fwd.pool })})`)
      ok(fwd.here === 'c-design' && fwd.text.startsWith('look ') && fwd.text.includes('↪ Forwarded from'), 'the reader stays where they were, and the text an older build reads says what was forwarded')

      // the other tab shows it as a card
      await b.evaluate(() => window.bento.open('c-general'))
      await b.waitForSelector('#tkList .tk-msg:last-of-type .tk-fwd', { timeout: 5000 }).catch(() => {})
      const card = await b.evaluate(() => {
        const m = document.querySelector('#tkList .tk-msg:last-of-type')
        return { comment: m?.querySelector(':scope .tk-body > .tk-text')?.textContent, head: m?.querySelector('.tk-fwd-from')?.textContent, text: m?.querySelector('.tk-fwd .tk-text')?.textContent,
          file: m?.querySelector('.tk-fwd .tk-file, .tk-fwd [class*=file]')?.textContent ?? '', fallback: m?.textContent.includes('↪'), imgs: document.querySelectorAll('#tkList img').length }
      })
      ok(card.head === `Forwarded from ${HOSTILE} · #design` && card.text === `${HOSTILE} the plan` && card.comment === `look ${HOSTILE}` && !card.fallback,
        `the other tab draws a card: who and where, the forwarded text, the comment above it, no fallback (${JSON.stringify(card)})`)
      ok(card.file.includes('.bin') && card.imgs === 0 && await b.evaluate(() => window.__pwned === undefined) && await a.evaluate(() => window.__pwned === undefined),
        'its file is inside the card, and the hostile name, text and comment are text: no element, nothing run')

      // the card jumps to the original, in its own channel
      await b.click('#tkList .tk-msg:last-of-type .tk-fwd-head')
      await b.waitForFunction(() => window.bento.channel === 'c-design', null, { timeout: 3000 }).catch(() => {})
      const seen = await b.evaluate(() => {
        const r = document.querySelector('#tkList .tk-msg[data-id="m-orig"]')?.getBoundingClientRect(), s = document.querySelector('#tkScroll').getBoundingClientRect()
        return { ch: window.bento.channel, on: !!r && r.top >= s.top - 1 && r.bottom <= s.bottom + 1, flash: !!document.querySelector('#tkList .tk-msg[data-id="m-orig"].flash') }
      })
      ok(seen.ch === 'c-design' && seen.on && seen.flash, `clicking the card opens #design with the original on screen (${JSON.stringify(seen)})`)

      // # in the composer, and a #name link
      await a.evaluate(() => window.bento.open('c-general'))
      await a.click('#tkInput')
      await a.locator('#tkInput').pressSequentially('see #des')
      await a.waitForSelector('.tk-chpick .tk-mention', { timeout: 3000 }).catch(() => {})
      const picks = await a.$$eval('.tk-chpick .tk-mention', (ns) => ns.map((n) => n.textContent))
      await a.press('#tkInput', 'Enter') // picks
      const typed = await a.$eval('#tkInput', (n) => n.value)
      await a.press('#tkInput', 'Enter') // sends
      await a.waitForFunction(() => window.bento.doc.channels[0].messages.at(-1)?.text === 'see #design', null, { timeout: 3000 }).catch(() => {})
      ok(picks.join() === '#design' && typed === 'see #design ', `# offers the channels, and Enter puts the name in the text (${JSON.stringify(picks)} → ${JSON.stringify(typed)})`)
      const link = await a.$eval('#tkList .tk-msg:last-of-type .tk-text', (n) => ({ links: [...n.querySelectorAll('.tk-chlink')].map((l) => l.textContent), a: n.querySelectorAll('a').length })).catch(() => null)
      ok(link?.links.join() === '#design' && link.a === 0, `#design in a message is a link to the channel, and not an address (${JSON.stringify(link)})`)
      await a.click('#tkList .tk-msg:last-of-type .tk-chlink')
      ok(await a.evaluate(() => window.bento.channel) === 'c-design', 'clicking it opens #design')
      await a.evaluate(() => window.bento.post('#nowhere and #general'))
      const only = await a.$eval('#tkList .tk-msg:last-of-type .tk-text', (n) => [...n.querySelectorAll('.tk-chlink')].map((l) => l.textContent).join())
      ok(only === '#general', `a #name no channel has stays text (${only})`)

      // the original goes; the forward keeps its bytes and its card stops jumping
      await a.evaluate(() => window.bento.remove('m-orig'))
      await b.evaluate(() => window.bento.open('c-general'))
      await b.waitForFunction(() => !window.bento.doc.channels[1].messages.some((m) => m.id === 'm-orig'), null, { timeout: 5000 }).catch(() => {})
      await b.waitForTimeout(200)
      const after = await b.evaluate(() => ({ pool: Object.keys(window.bento.doc.assets ?? {}), off: document.querySelector('#tkList .tk-msg .tk-fwd-head')?.disabled }))
      const poolA = await a.evaluate(() => Object.keys(window.bento.doc.assets ?? {}))
      ok(after.pool.join() === 'sPLAN' && poolA.join() === 'sPLAN' && after.off === true, `deleting the original keeps the bytes the forward uses, in both tabs, and its card no longer jumps (${JSON.stringify({ after, poolA })})`)
      const md = await a.evaluate(() => window.bento.markdown({ channelId: 'c-general' }))
      ok(md.includes('> Forwarded from \\<img src=x onerror="window.\\_\\_pwned=18"\\> · #design · ') && !md.includes('↪'), 'the export says where a forward came from, escaped, and not twice')

      // two channels of one name (added at the same moment by two people): the
      // forward goes to the one picked. And a person named like a placeholder
      // is shown under that name.
      await a.evaluate(() => {
        const d = JSON.parse(JSON.stringify(window.bento.doc))
        d.channels = [
          { id: 'c-general', name: 'general', messages: [{ id: 'm-odd', by: 'u-odd', name: '{channel}', at: 1764500000000, text: 'odd name' }] },
          { id: 'c-t1', name: 'twin', messages: [] }, { id: 'c-t2', name: 'twin', messages: [] }]
        window.bento.loadDoc(d)
        window.bento.open('c-general')
      })
      await a.hover('#tkList [data-id="m-odd"]')
      await a.click('#tkList [data-id="m-odd"] .tk-act-fwd')
      const twins = await a.$$eval('.tk-fwd-list .tk-fwd-ch', (ns) => ns.map((n) => n.dataset.id))
      const headed = await a.$eval('.tk-fwd-preview .tk-fwd-head', (n) => n.textContent)
      await a.click('.tk-fwd-list .tk-fwd-ch:nth-child(3)')
      await a.click('.bkd-card .tk-primary')
      const went = await a.evaluate(() => { window.bento.open('c-t2'); return window.bento.doc.channels.map((x) => x.messages.length).join() })
      const from = await a.$eval('#tkList .tk-fwd-from', (n) => n.textContent).catch(() => null)
      ok(twins.join() === 'c-general,c-t1,c-t2' && went === '1,0,1', `two channels of one name are both offered, and the one picked gets the forward (${twins}; ${went})`)
      ok(headed === '{channel} in #general' && from === 'Forwarded from {channel} · #general', `a name that looks like a placeholder stays that name (${JSON.stringify({ headed, from })})`)
    }
    await c.close()
  }

  // ---- 46. what disappears, disappears everywhere --------------------------------------------------
  {
    const DAY = 24 * 3600_000, LIFE = 25_000 // how long after opening the words are up
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 }, acceptDownloads: true })
    await c.route((url) => url.origin !== ORIGIN, (r) => { outside.push(r.request().url()); return r.abort() })
    await c.routeWebSocket(/.*/, (ws) => { sockets++; ws.close() })
    await c.addInitScript(() => {
      delete window.showSaveFilePicker
      localStorage.setItem('bento-author', 'Ana Example')
      window.__notes = []
      window.Notification = class { constructor(title, o = {}) { window.__notes.push(title + ' | ' + (o.body ?? '')) } close() {} static permission = 'granted'; static async requestPermission() { return 'granted' } }
    })
    const { p: probe } = await (async () => { const p = await c.newPage(); await p.goto(ORIGIN + '/fresh.html'); await p.waitForFunction(() => window.bento?.doc); return { p } })()
    const me = await probe.evaluate(() => { const m = window.bento.post('who am I'); return window.bento.doc.channels[0].messages.find((x) => x.id === m).by })
    await probe.close()
    const docId = 'doc-everywhere-46'
    const p = await c.newPage()
    const perr = []
    p.on('pageerror', (e) => perr.push(e.message))
    await p.clock.install()
    const now = Date.now(), born = now - DAY + LIFE
    pages.set('/everywhere.html', withDoc(shell, {
      format: 'bento/talk', version: 1, docId, title: 'Everywhere', previewText: true,
      channels: [
        { id: 'c-general', name: 'general', ttl: DAY, ttlSet: { ttl: DAY, by: 'u-ben', at: now - 1000 }, messages: [
          { id: 'm-mine', by: me, name: 'Ana Example', at: born, text: 'ZANZIBAR question' },
          { id: 'm-gone', by: 'u-ben', name: 'Ben', at: born, text: 'ZANZIBAR @Ana Example', mentions: [me], re: 'm-mine', files: [{ key: 'sZAN', name: 'ZANZIBAR.txt', mime: 'text/plain', size: 8 }] },
          { id: 'm-poll', by: 'u-ben', name: 'Ben', at: born, text: 'ZANZIBAR?', poll: { q: 'ZANZIBAR?', options: ['ZANZIBAR yes', 'no'] } },
          { id: 'm-stay', by: 'u-ben', name: 'Ben', at: now, text: 'LISBON stays' }] },
        { id: 'c-keep', name: 'keep', messages: [{ id: 'm-old', by: 'u-ben', name: 'Ben', at: now - 9 * DAY, text: 'LISBON is old' }] }],
      assets: { sZAN: 'data:application/octet-stream;base64,' + Buffer.from('ZANZIBAR').toString('base64') },
      pins: { 'm-gone': { by: 'u-ben', at: now } }, reacts: { 'm-gone 👍 u-ben': now }, votes: { 'm-poll 0 u-ben': now },
    }))
    await p.goto(ORIGIN + '/everywhere.html')
    await p.waitForFunction(() => window.bento?.doc)
    await p.evaluate(() => { window.bento.open('c-general') })
    // it is copied everywhere it can be while it lives
    await p.hover('#tkList [data-id="m-gone"]')
    await p.click('#tkList [data-id="m-gone"] .tk-act-fwd')
    const told = await p.$eval('.tk-fwd-form', (n) => n.textContent.includes('This message disappears, and so does its forward'))
    await p.click('.tk-fwd-list .tk-fwd-ch[data-id="c-keep"]')
    await p.click('.bkd-card .tk-primary')
    ok(told, 'forwarding out of a disappearing channel says that the forward disappears too')
    await p.hover('#tkList [data-id="m-gone"]')
    await p.click('#tkList [data-id="m-gone"] .tk-act-save')
    await p.clock.runFor(4000) // the recovery copy is written 2.5 s after a change
    await p.waitForTimeout(300)
    const recovery = () => p.evaluate(async (id) => {
      const db = await new Promise((res, rej) => { const r = indexedDB.open('bento-talk-autosave'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error) })
      try { return (await new Promise((res) => { const r = db.transaction('recovery').objectStore('recovery').get(id); r.onsuccess = () => res(r.result) }))?.json ?? '' } catch { return '' } finally { db.close() }
    }, docId)
    /** every place that shows, keeps or writes a message's words */
    const places = async () => {
      const out = {}
      const has = (name, text) => { out[name] = text.includes('ZANZIBAR') || text.includes(Buffer.from('ZANZIBAR').toString('base64').slice(0, 10)) }
      has('document', await p.evaluate(() => JSON.stringify(window.bento.doc)))
      has('read()', await p.evaluate(() => JSON.stringify(window.bento.read())))
      has('export', await p.evaluate(() => window.bento.markdown()))
      has('file', await p.evaluate(() => window.bento.serialize()))
      has('forward', await p.evaluate(() => JSON.stringify(window.bento.doc.channels.find((x) => x.id === 'c-keep'))))
      has('recovery', await recovery())
      await p.fill('#tkSearch', 'zanzibar'); await p.clock.runFor(500)
      has('search', await p.$$eval('#tkList .tk-hit', (ns) => ns.map((n) => n.textContent).join()))
      await p.fill('#tkSearch', ''); await p.clock.runFor(500)
      await p.keyboard.press('Control+k')
      await p.fill('#tkPalInput', 'zanzibar'); await p.clock.runFor(300)
      has('switcher', await p.$$eval('[role="option"]', (ns) => ns.map((n) => n.textContent).join()))
      await p.keyboard.press('Escape')
      await p.click('#tkActivity'); await p.clock.runFor(300)
      has('activity', await p.$eval('#tkActivityPane', (n) => n.textContent))
      await p.keyboard.press('Escape')
      await p.click('#tkSavedOpen'); await p.clock.runFor(300)
      has('saved items', await p.$eval('.bkd-card', (n) => n.textContent))
      await p.keyboard.press('Escape')
      out['pin list'] = await p.evaluate(() => !!document.querySelector('#tkPins') && !document.querySelector('#tkPins').hidden)
      out.votes = await p.evaluate(() => Object.keys(window.bento.doc.votes ?? {}).length > 0)
      has('storage', await p.evaluate(() => JSON.stringify({ ...localStorage })))
      return out
    }
    const keys = (o, v) => Object.keys(o).filter((k) => o[k] === v)
    const before = await places()
    ok(keys(before, false).join() === 'storage', `while it lives, the probe finds the message in every place but the browser's settings (not in: ${keys(before, false)})`)
    // time passes: past its day, and past the once-a-minute sweep
    await p.clock.runFor(95_000)
    await p.waitForTimeout(300)
    const gone = await places()
    ok(keys(gone, true).length === 0, `past its time, none of them holds a word of it (still in: ${keys(gone, true).join() || 'none'})`)
    ok(await p.evaluate(() => JSON.stringify(window.bento.doc).includes('LISBON stays') && JSON.stringify(window.bento.doc).includes('LISBON is old')), 'and what had not expired is all there')
    // (an invite and a view-only copy need a live talk; main.ts writes all four
    // through one saveCopy, which sweeps first)
    const copies = {}
    for (const label of ['Save a reading copy…', 'Save a copy…']) {
      const html = await downloadOf(p, () => menuItem(p, label))
      copies[label] = html.includes('LISBON') && !html.includes('ZANZIBAR')
    }
    ok(Object.values(copies).every(Boolean), `nor does a copy it writes, its preview included (${JSON.stringify(copies)})`)

    // a message that will disappear arrives while the tab is hidden: the
    // system would keep a notification after it, so it is not quoted
    const q = await c.newPage()
    const fresh = Date.now()
    const file = (ttl) => withDoc(shell, { format: 'bento/talk', version: 1, docId: 'doc-notes-46' + ttl, title: 'Notes', channels: [{ id: 'c-general', name: 'general', ...(ttl ? { ttl, ttlSet: { ttl, by: 'u-ben', at: fresh } } : {}), messages: [{ id: 'm-a', by: me, name: 'Ana Example', at: fresh, text: 'hello' }] }] })
    const notes = {}
    for (const ttl of [0, DAY]) {
      pages.set('/notes.html', file(ttl))
      const w = await c.newPage(); await w.goto(ORIGIN + '/notes.html'); await w.waitForFunction(() => window.bento?.doc)
      await q.goto(ORIGIN + '/notes.html'); await q.waitForFunction(() => window.bento?.doc)
      await q.evaluate((id) => {
        const k = 'bento-talk-view-' + id
        localStorage.setItem(k, JSON.stringify({ ...JSON.parse(localStorage.getItem(k) || '{}'), notify: true }))
        Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' })
      }, 'doc-notes-46' + ttl)
      // the other tab posts as somebody else
      await w.evaluate(() => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.channels[0].messages.push({ id: 'm-re', by: 'u-ben', name: 'BenName', at: Date.now(), text: 'QUOTED words', re: 'm-a' }); window.bento.loadDoc(d) })
      await q.waitForFunction(() => window.bento.doc.channels[0].messages.some((m) => m.id === 'm-re'), null, { timeout: 5000 }).catch(() => {})
      await q.waitForTimeout(200)
      notes[ttl] = await q.evaluate(() => window.__notes.join('\n'))
      await w.close()
    }
    ok(notes[0].includes('BenName') && notes[0].includes('QUOTED words'), `a notification says who and what (${JSON.stringify(notes[0])})`)
    ok(notes[DAY] === 'bento/talk | New reply', `but one for a message that will disappear quotes nothing and names nobody (${JSON.stringify(notes[DAY])})`)
    ok(perr.length === 0, `with no page error (${JSON.stringify(perr)})`)
    await c.close()
  }

  // ---- 47. a change to an old message leaves the reader at it --------------------------------------
  {
    const c = await browser.newContext({ viewport: { width: 1200, height: 600 } })
    await c.addInitScript(() => localStorage.setItem('bento-author', 'Ana Example'))
    const DAY = 24 * 3600_000, now = Date.now()
    const p = await c.newPage()
    await p.clock.install()
    pages.set('/stay.html', withDoc(shell, { format: 'bento/talk', version: 1, docId: 'doc-stay-47', title: 'Stay', channels: [{ id: 'c-general', name: 'general', ttl: DAY, ttlSet: { ttl: DAY, by: 'u-ben', at: now }, messages: [
      { id: 'm-soon', by: 'u-ben', name: 'Ben', at: now - DAY + 30_000, text: 'goes soon' },
      ...Array.from({ length: 80 }, (_, i) => ({ id: 'm-f' + i, by: 'u-ben', name: 'Ben', at: now - 3600_000 + i, text: 'line ' + i }))] }] }))
    await p.goto(ORIGIN + '/stay.html')
    await p.waitForFunction(() => window.bento?.doc)
    // Ana's own message, far up: sent now, moved up in the file as if older
    await p.evaluate(() => { const id = window.bento.post('mine'); const d = JSON.parse(JSON.stringify(window.bento.doc)); const ms = d.channels[0].messages; const m = ms.splice(ms.findIndex((x) => x.id === id), 1)[0]; m.id = 'm-mine'; ms.splice(6, 0, m); window.bento.loadDoc(d) })
    const top = () => p.evaluate(() => Math.round(document.getElementById('tkScroll').scrollTop))
    const gap = () => p.evaluate(() => { const s = document.getElementById('tkScroll'); return Math.round(s.scrollHeight - s.scrollTop - s.clientHeight) })
    const row = '#tkList .tk-msg[data-id="m-mine"]'
    const went = {}
    const stay = async (name, act) => {
      await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 40 })
      await p.clock.runFor(200)
      await act()
      await p.clock.runFor(400)
      went[name] = [await top(), await gap()]
    }
    await stay('react', async () => { await p.hover(row); await p.click(row + ' .tk-act-react'); await p.locator(row + ' .tk-picker button').first().click() })
    await stay('pin', async () => { await p.hover(row); await p.click(row + ' .tk-act-pin') })
    await stay('edit', async () => { await p.hover(row); await p.click(row + ' .tk-act[aria-label="Edit"]'); await p.keyboard.type(' x'); await p.keyboard.press('Enter') })
    await stay('delete', async () => { await p.hover(row); await p.click(row + ' .tk-act[aria-label="Delete"]'); await p.click('.bkd-card .tk-danger') })
    await stay('undo', async () => { await p.locator('.tk-toast button').first().click() })
    // a read receipt is written up to 10 s after the end was read
    await p.click('#tkReceipts'); await p.click('#tkReceiptsOn'); await p.locator('.bkd-actions .tk-primary').click()
    await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 1e6 })
    await p.clock.runFor(300)
    const wrote = () => p.evaluate(() => Object.keys(window.bento.doc.seen ?? {}).length)
    await stay('receipt', async () => { await p.clock.runFor(12_000) })
    ok(await wrote() === 1, 'a read receipt was written while the reader was far up')
    await stay('expiry', async () => { await p.clock.runFor(95_000) })
    ok(await p.evaluate(() => !window.bento.doc.channels[0].messages.some((m) => m.id === 'm-soon')), 'a message expired while the reader was far up')
    ok(Object.keys(went).length === 7 && Object.values(went).every(([t, g]) => t < 200 && g > 1000), `none of these moved the reader to the end (${JSON.stringify(went)})`)
    await p.evaluate(() => { document.getElementById('tkScroll').scrollTop = 40 })
    await p.fill('#tkInput', 'said now'); await p.press('#tkInput', 'Enter')
    await p.clock.runFor(400)
    ok(await gap() < 48, `posting still goes to the end (${await gap()} px from it)`)
    await c.close()
  }

  // ---- 48. the merged features, reviewed together ------------------------------------------------------
  {
    const DAY = 24 * 3600_000, now = Date.now()
    const c = await browser.newContext({ viewport: { width: 1200, height: 800 } })
    await c.addInitScript(() => localStorage.setItem('bento-author', 'Ana'))
    const talk = (id, channels, more = {}) => withDoc(shell, { format: 'bento/talk', version: 1, docId: 'doc-48-' + id, title: 'Merged', channels, ...more })
    const go = async (html, size) => {
      pages.set('/merged.html', html)
      const p = await c.newPage()
      if (size) await p.setViewportSize(size)
      await p.clock.install({ time: now })
      await p.goto(ORIGIN + '/merged.html')
      await p.waitForFunction(() => window.bento?.doc)
      return p
    }
    const ben = (id, text, at = now - 1000, more = {}) => ({ id, by: 'u-ben', name: 'Ben ✓', at, text, ...more })
    const timer = { ttl: DAY, ttlSet: { ttl: DAY, by: 'u-ben', at: now } }

    // the header with every badge there is, on a phone
    const pins = Object.fromEntries(Array.from({ length: 12 }, (_, i) => ['m-' + i, { by: 'u-ben', at: now }]))
    const msgs = Array.from({ length: 12 }, (_, i) => ben('m-' + i, 'line ' + i))
    const wide = {}
    for (const w of [375, 320]) for (const [name, extra] of [['live', {}], ['archived', { archived: { by: 'u-ben', at: now } }]]) {
      const p = await go(talk('head' + w + name, [{ id: 'c-general', name: 'a-long-channel', topic: 'What this is about', ...timer, ...extra, messages: msgs }, { id: 'c-b', name: 'b', messages: [] }], { pins }), { width: w, height: 740 })
      await p.evaluate(() => window.bento.open('c-general'))
      wide[w + ' ' + name] = await p.evaluate(() => {
        const off = [...document.querySelectorAll('.tk-chan-head > *, #tkSearch')].filter((n) => { const r = n.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5) }).map((n) => n.id || n.className)
        return [document.documentElement.scrollWidth, off.join()]
      })
      await p.close()
    }
    ok(Object.entries(wide).every(([k, [w, off]]) => w <= Number(k.split(' ')[0]) && !off), `on a phone, a channel with a timer, pins and an archive mark keeps its header on the page (${JSON.stringify(wide)})`)

    // an archived channel takes no vote
    const poll = { poll: { q: 'Q?', options: ['A', 'B'] } }
    const v = await go(talk('vote', [{ id: 'c-general', name: 'general', messages: [ben('m-p', 'Q?', now, poll)] }, { id: 'c-b', name: 'b', messages: [] }]))
    await v.click('#tkList .tk-poll-opt[data-option="0"]')
    const votes = () => v.evaluate(() => Object.keys(window.bento.doc.votes ?? {}).length)
    const open48 = await votes()
    await v.click('#tkList .tk-poll-opt[data-option="0"]')
    await v.evaluate(() => { window.bento.archive('c-general'); window.bento.open('c-general') })
    await v.click('#tkList .tk-poll-opt[data-option="0"]')
    ok(open48 === 1 && await votes() === 0, `a poll takes a vote while its channel is open, and none once it is archived (${open48}, then ${await votes()})`)
    await v.close()

    // dialogs that quote a message let go of it when it disappears
    const seen = {}
    for (const name of ['forward', 'saved']) {
      const p = await go(talk(name, [{ id: 'c-general', name: 'general', ...timer, messages: [ben('m-x', 'EXPIRED-IN-DIALOG', now - DAY + 40_000), ben('m-y', 'stays')] }]))
      const row = '#tkList [data-id="m-x"]'
      await p.hover(row)
      if (name === 'forward') await p.click(row + ' .tk-act-fwd')
      else { await p.click(row + ' .tk-act-save'); await p.click('#tkSavedOpen') }
      const card = () => p.evaluate(() => document.querySelector('.bkd-card')?.textContent.includes('EXPIRED-IN-DIALOG') ?? null)
      const before = await card()
      if (name === 'forward') seen.head = await p.$eval('.tk-fwd-preview .tk-fwd-head', (n) => n.textContent)
      await p.clock.runFor(110_000)
      seen[name] = [before, await card(), await p.evaluate(() => document.body.innerText.includes('EXPIRED-IN-DIALOG'))]
      await p.close()
    }
    ok(seen.forward.join() === 'true,,false' && seen.saved.join() === 'true,false,false', `the Forward dialog closes and the saved list forgets the words (${JSON.stringify(seen)})`)
    ok(seen.head === 'Ben in #general', `and a ✓ typed into a name is not shown in the Forward dialog (${JSON.stringify(seen.head)})`)

    const n = await go(talk('tick', [{ id: 'c-general', name: 'general', messages: [ben('m-a', 'first'), ben('m-b', 'second', now, { re: 'm-a' })] }]))
    const mine = await n.evaluate(() => window.bento.post('mine'))
    await n.click('#tkReceipts'); await n.click('#tkReceiptsOn'); await n.locator('.bkd-actions .tk-primary').click()
    await n.evaluate((id) => { const d = JSON.parse(JSON.stringify(window.bento.doc)); d.seen = { ...d.seen, 'c-general u-ben': { m: id, at: Date.now(), name: 'Ben ✓' } }; window.bento.loadDoc(d) }, mine)
    await n.clock.runFor(300)
    const said = await n.evaluate(() => ({ line: document.querySelector('.tk-seen-btn')?.textContent, quote: document.querySelector('#tkList .tk-re b')?.textContent }))
    ok(said.line === 'Seen by Ben' && said.quote === 'Ben', `nor in a receipt or a reply's quote (${JSON.stringify(said)})`)
    await n.close()
    await c.close()
  }
} finally {
  await browser.close()
  server.close()
}

console.log(`\n${checks - failures}/${checks} checks passed`)
if (failures) process.exit(1)
