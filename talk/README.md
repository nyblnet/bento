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

Channels (create, rename, topic, star, archive, browse, delete), messages with a little markdown,
replies, threads, @mentions, files, reactions, edit and delete of your own messages, unread marks, search
across the open talk, who is here now and who is typing, save and recovery,
a password (below), light and dark themes, a phone layout, translations
(below), and the scripting surface every bento app has (`window.bento`: `doc`, `read()`, `serialize()`, `loadDoc()`, `post()`,
`edit()`, `remove()`, `react()`, `addChannel()`, `archive()`, `unarchive()`, `thread()`, `markdown()`).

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

- **Files.** The paperclip, a paste or a drop onto a composer attaches files
  to the next message: up to 4 a message, 7 MB a file, 16 MB of files a talk.
  - The bytes are in the document's asset pool, once per content; a message
    holds only a name and a pointer. Deleting the last message that carries a
    file drops its bytes.
  - **Only an image is shown**, and what is an image is decided from its first
    bytes (png, jpeg, gif, webp, avif), never from the name or type its sender
    wrote. Everything else, SVG and HTML included, is a row with one action,
    Download, saved as plain bytes under a name that cannot leave the folder.
  - **A bento document is a card** with its app and title, read from its bytes
    as text, and it is download-only too. Shown in a frame or opened from a
    `blob:` URL it would run as this page, with this talk's keys and storage.
    Downloaded, it opens in its own app as its own file.
  - **Nothing is fetched because a message says so.** A pool entry that is an
    address is not a file. In a live talk a file too large for an op travels
    as an encrypted blob through the talk's own relay (`docs/blob-offload.md`),
    which every open copy collects.
  - **Two tabs of one talk pass files to each other**, live or not. What comes
    back must hash to the key its message names.
  - **A save does not quietly drop a file.** A copy that does not hold a file's
    bytes shows its name and says so. If the bytes went missing since the talk
    was opened, the tab first asks the other tabs and the browser's recovery
    copy. If they still are not here, it will not save over the file: it says
    why and offers *Save a copy…*, and a copy says how many files it lacks.
    (Bytes the file already lacked when it was opened do not block a save.)
    `serialize()` and `serializeAuto()` return what this tab holds, unchecked.
  - If someone deletes another message with the same file while you send yours,
    your copy puts the bytes back. If a message is deleted while its file is
    being sent or fetched, the copies let the bytes go.
- **Pins.** Anyone who can write can pin or unpin any message from its
  controls. A pinned message is marked, and the channel header shows a count
  that opens the list, newest pin first. Pins are part of the talk, so everyone
  sees them. A channel holds 50 (checked by the copy that pins). Deleting a
  message removes its pin, and a fresh talk starts with none.
- **Mute.** The bell in the channel header mutes the channel for this reader:
  it is dimmed and counts nothing, but a mention of you still shows. It is kept
  in this browser by `docId`, never in the file, and nobody else is told.
- **Starred.** The star beside a channel's name (or *Star channel* in its ⋯
  menu) lists it first, under Starred. Like mute it is this reader's: kept in
  this browser by `docId`, never in the file.
- **Archive.** *Archive channel* in the channel's ⋯ menu takes it out of the
  list for everyone, into a folded Archived group at the end of the sidebar.
  Open, it is read-only: the composer is replaced by "This channel is archived
  · Unarchive", and its messages take no reply, reaction, edit or pin. Nothing
  is deleted: its messages, pins, reactions and files stay, search still finds
  them (marked Archived), and Unarchive puts it back as it was. Deleting a
  channel is still in its rename dialog. The last channel that is not archived
  cannot be archived. **Archiving is not a lock**: `window.bento.post()` into
  an archived channel works, and so does a post from an older build, which
  does not know the field and shows the channel as a normal one.
- **Browse channels** in the sidebar (or the channel's ⋯ menu) lists every
  channel, archived ones included and marked, with its topic, message count and
  last activity, the most recently active first. Type to filter by name or
  topic; ↑ ↓ and Enter open one.

### Markdown export

*⋯ → Export as Markdown…* downloads this channel or every channel as a `.md`
file. `window.bento.markdown({ channelId?, since? })` returns the same string.

- **The file does not depend on who exported it.** Dates and times are UTC, and
  the words the export adds ("(edited)", "(pinned)", "(a deleted message)", the weekday)
  are English in every interface language.
- **What people wrote cannot forge its structure.** The title, each channel,
  each day and each message's author are headings, and no message can make a
  heading, so it cannot write a line as someone else. (A name is still a claim.)
  Message text keeps talk's own markdown. Headings, HTML, links, tables and unpaired backticks, which
  talk shows as plain characters, are escaped, and a code fence left open is
  closed. Names, topics and titles are one line of escaped text.
- A message's files are named with their size, never included or linked.
- An export is **not encrypted**, also when the talk has a password.

### A password

*About → Set a password…* seals the talk with the suite's `bento/enc` envelope
(`docs/PLATFORM.md` §4): from the next save on, the file's document block is
ciphertext, and the file opens at a password gate. There is no recovery: a
forgotten password leaves a file nobody can open.

- **Everything written while it is set is encrypted**: ⌘S, every *Save a …
  copy* (under the same password), and the download of a newer version.
- **The browser keeps no readable copy.** The recovery snapshot is not written
  while a password is set, the one an earlier session left for this talk is
  deleted when the password is set and when a sealed file is opened, and none
  is offered.
- **The tab and the file name go neutral** (`bento/talk`) while it is set.
- **Scripting.** At the gate `window.bento` is `{ format, locked: true }`.
  After unlocking, `serialize()` — the unencrypted path — throws, and
  `serializeAuto()` returns the bytes a save writes (a promise; it works on an
  unprotected talk too). `sealed` says which case this is. `doc`, `read()`,
  *Copy talk JSON*, `markdown()` and *Export as Markdown…* are the open conversation, as asked for.
- **Files too.** Attachments are inside the encrypted block, names included.
- **What it does not cover.** The password protects the file at rest. A live
  session is encrypted by the talk's own sharing key, as before, and anyone
  holding an unlocked copy can save it without the password.

### Languages

The interface is English plus the catalogs in `src/i18n/`: Japanese (`ja`),
Simplified and Traditional Chinese (`zh-Hans`, `zh-Hant`), Spanish (`es`),
French (`fr`), German (`de`), Italian (`it`) and Portuguese (`pt`, Brazilian in
wording, as in bento/slides). That sentence is a description, not the list:
the list is `LOCALES` in `scripts/build-talk-i18n.mjs`, `ls talk/src/i18n/` is
the check, and the script fails when the two disagree. The picker in About is
built from the packed table, so it cannot offer a different set.

- The language is the **reader's**: the browser's, or the choice made in About
  (kept in this browser). It is never written into the talk, and what people
  wrote is never translated.
- **A new UI string goes into every catalog in the same pull request.** Strings
  are English-as-key through `t()` (never at module scope), the per-locale
  files are the source, and `node scripts/build-talk-i18n.mjs` packs them into
  `src/i18n/packed.ts`. `--check` (run in CI) fails on a stale table, a missing
  or dead key, a changed `{placeholder}`, a `t()` call whose key is not a
  literal, and a catalog file `LOCALES` does not name.
- The catalogs were **machine-drafted and have not been reviewed by native
  speakers**. Corrections are welcome as ordinary edits to one catalog file.
- Dates and clock times follow the browser's own locale, not the language
  chosen in About.

## What is not, yet

- **Who wrote what is a claim.** A message's author is whatever the sending copy
  says. Anyone who can write can edit or delete any message through the
  document. Do not use a talk with people you would not hand an editable file.
- **Private channels, calls, notifications while closed.** Not yet.
- **Long histories.** The whole conversation lives in the document, and the
  sync session compares the whole document on every change. Fine for thousands
  of messages; not yet measured beyond that.

## The model

`src/model.ts` is the format (`bento/talk`, version 1):

```jsonc
{ "format": "bento/talk", "version": 1, "docId": "…", "title": "Design team",
  "channels": [
    { "id": "c-general", "name": "general", "topic": "",
      "archived": { "by": "u…", "at": 1764500000000 },
      "messages": [
        { "id": "m…", "by": "u…", "name": "Ana", "at": 1764500000000,
          "text": "plain text with **light** markdown",
          "re": "m…", "edited": 1764500060000,
          "mentions": ["u…"],
          "files": [{ "key": "s…", "name": "plan.pdf", "mime": "application/pdf", "size": 48213 }] } ] } ],
  "assets": { "s…": "data:application/octet-stream;base64,…" },
  "reacts": { "m… 👍 u…": 1764500000000 },
  "pins": { "m…": { "by": "u…", "at": 1764500000000 } } }
```

- A message's `text` is plain text. `src/md.ts` turns it into a small tree and
  `src/view.ts` builds DOM nodes from that tree with `textContent`. No message
  is ever parsed as HTML.
- Reactions are one doc-level map with a key per (message, emoji, person), so
  two people reacting at the same moment both keep theirs.
- `pins` is optional and merges the same way, one key per message. `by` is a
  claim and grants nothing. A pin whose message is not here is not listed. It is
  dropped, with the next change, only once that message is known to be deleted:
  a pin can arrive before its message. A `pins.<id>` key written at the top level by a
  build from before the map is folded back into it on load (`foldDottedMapKeys`).
- `re` is the id of the message a reply answers, in the same channel. A thread
  is the root and everything whose `re` chain reaches it; the walk stops at a
  parent that is gone and at a cycle, so any file resolves.
- `archived` is optional, on a channel: who archived it (a claim) and when. It
  is one field of the channel, which the sync engine keeps one register per
  key, so an archive racing a post into that channel keeps both. Its absence
  means not archived; a value that is not an object is not an archive and is
  kept as written. An older build keeps the field and shows the channel as a
  normal one. A fresh talk keeps which channels are archived.
- `mentions` is optional: the author ids a message names. A file without it
  loads unchanged.
- `files` is optional too. `key` names an entry of `assets`, keyed by the
  content's hash and always stored as `application/octet-stream`. `mime` and
  `size` are what the sender said and decide nothing. `blobs` is the kernel's:
  where a live talk's large files are, for a copy that lacks the bytes.
- What a reader has read, which channels they muted or starred, their open channel, their open thread, their draft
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
node ../scripts/build-talk-i18n.mjs --check # catalogs complete, packed table current
node ../scripts/test-talk-model.ts          # load contract, actions, copies
node ../scripts/test-talk-md.ts             # message text is data, never markup
node ../scripts/test-talk-sync.ts           # the messenger on the sync engine
node ../scripts/test-talk-export.ts         # the Markdown export, and what a peer cannot forge in it
node ../scripts/test-talk-boot-browser.mjs  # the built shell boots and saves (needs Playwright)
node ../scripts/test-talk-browser.mjs       # the UI, and two people live through the relay code
```

## Working here

`talk/` is this app's ownership zone. Read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md` first; `kernel/` and `server/` are a separate,
serialized zone, and nothing here edits them.
