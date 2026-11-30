# bento/talk

A messenger where **one HTML file is the whole conversation**: the channels,
the messages, the reader and the composer. Same bargain as the rest of bento —
no account, no server to run, no sidecar folder. Open the file and the talk is
there, with or without a network.

## Status: in development. Not released.

**This directory is a first slice, not a product.** `bento/talk` has no release,
no version on [bento.page](https://bento.page), and no entry in the release
registry (`scripts/apps.mjs`). A file you build from this source is an unsigned
local build: its shell looks for updates at `bento.page/releases/talk/`, where
nothing is published. The format may still change in ways that do not migrate.

## What a talk is

One file is one **talk**: a set of channels with one membership. That is the
same thing whether it is a team's workspace, a group's community, or two people
talking.

- **The file is the record.** Messages are written into the document first and
  shown at once; ⌘S keeps them in the file. Where the browser cannot rewrite the
  file by itself, a recovery copy in the browser holds what arrived since the
  last save.
- **Live is opt-in.** A talk goes live when its holder presses *Start live
  session*. Then every open copy of the file joins the same end-to-end encrypted
  session through the relay every bento app uses, which carries sealed frames it
  cannot read (`docs/collab-design.md`). A talk that was never live is saved
  dormant and stays off the network when its file is reopened.
- **The file is the invitation.** *Save an invite copy…* writes a copy that
  joins live under its own device key; *Save a view-only copy…* writes one that
  follows and can never write; *Save a reading copy…* writes the conversation
  with no way back in.
- **Two tabs of one file talk to each other** with no server at all.

## What is here

Channels (create, rename, topic, delete), messages with a little markdown,
replies, threads, @mentions, reactions, edit and delete of your own messages, unread marks, search
across the open talk, who is here now and who is typing, save and recovery,
light and dark themes, a phone layout, and the scripting surface every bento app
has (`window.bento`: `doc`, `read()`, `serialize()`, `loadDoc()`, `post()`,
`edit()`, `remove()`, `react()`, `addChannel()`, `thread()`).

- **Threads.** A reply stays in the channel, quoting its parent. A message
  that has replies also shows "N replies · last reply …", which opens the
  thread beside the channel (over it on a phone): the root, every reply whose
  chain of parents leads to it, and a composer that answers the root. Esc
  closes it. A thread is computed from `re`; nothing new is stored for it, and
  which thread is open belongs to the reader.
- **Mentions.** `@` in a composer offers the people who have written in the
  talk and the people here now. The text keeps a plain `@Name`; the message
  stores the author ids that were picked. A message that mentions you is
  marked, and its channel's unread badge is drawn stronger. A mention is a
  claim by the copy that sent it, exactly as the author is: it changes how a
  message is drawn and nothing else.

## What is not, yet

- **Passwords.** A password-protected talk (`bento/enc`) is refused with a
  message rather than opened: this build has no password gate, and opening an
  encrypted file as a new talk would put an empty conversation one save away
  from overwriting it.
- **Translations.** Every string goes through the shared i18n runtime, with no
  catalogs yet; the interface is English.
- **Who wrote what is a claim.** A message's author is whatever the sending copy
  says. Anyone who can write can edit or delete any message through the
  document. Do not use a talk with people you would not hand an editable file.
- **Private channels, calls, notifications while closed, attachments.** Not in
  this slice.
- **Long histories.** The whole conversation lives in the document, and the
  sync session compares the whole document on every change. Fine for thousands
  of messages; not yet measured beyond that.

## The model

`src/model.ts` is the format (`bento/talk`, version 1):

```jsonc
{ "format": "bento/talk", "version": 1, "docId": "…", "title": "Design team",
  "channels": [
    { "id": "c-general", "name": "general", "topic": "",
      "messages": [
        { "id": "m…", "by": "u…", "name": "Ana", "at": 1764500000000,
          "text": "plain text with **light** markdown",
          "re": "m…", "edited": 1764500060000,
          "mentions": ["u…"] } ] } ],
  "reacts": { "m… 👍 u…": 1764500000000 } }
```

- A message's `text` is plain text. `src/md.ts` turns it into a small tree and
  `src/view.ts` builds DOM nodes from that tree with `textContent`. No message
  is ever parsed as HTML.
- Reactions are one doc-level map with a key per (message, emoji, person), so
  two people reacting at the same moment both keep theirs.
- `re` is the id of the message a reply answers, in the same channel. A thread
  is the root and everything whose `re` chain reaches it; the walk stops at a
  parent that is gone and at a cycle, so any file resolves.
- `mentions` is optional: the author ids a message names. A file without it
  loads unchanged.
- What a reader has read, their open channel, their open thread, their draft
  and their name are in the browser's storage or in memory, never in the
  document.
- `src/sync/crdt.ts` binds the shared sync engine to this shape: `channels` are
  parent nodes, `messages` child nodes, `text` the merged text. Those three
  names are frozen from the first shared file.

## Run it

```sh
cd talk
npm install
npm run dev
npm run build:single   # → dist-single/Bento_Talk.bento.html; a local build, not a release
```

## Check it

```sh
cd talk && node_modules/.bin/tsc -b && npm run build:single
node ../scripts/shell-gate.mjs dist-single/Bento_Talk.bento.html
node ../scripts/test-talk-model.ts          # load contract, actions, copies
node ../scripts/test-talk-md.ts             # message text is data, never markup
node ../scripts/test-talk-sync.ts           # the messenger on the sync engine
node ../scripts/test-talk-boot-browser.mjs  # the built shell boots and saves (needs Playwright)
node ../scripts/test-talk-browser.mjs       # the UI, and two people live through the relay code
```

## Working here

`talk/` is this app's ownership zone. Read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md` first; `kernel/` and `server/` are a separate,
serialized zone, and nothing here edits them.
