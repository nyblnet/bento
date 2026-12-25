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
  Until it is live, a line above the message field says who can see what is
  written: only you, or, once it was stopped, nobody else for now.
- **The file is the invitation.** *Save an invite copy…* writes a copy that
  joins live under its own device key, and makes the talk live if it is not (it
  says so; cancelled, the talk is as it was); *Save a view-only copy…* writes one that
  follows and can never write; *Save a reading copy…* writes the conversation
  with no way back in.
- **Two tabs of one file talk to each other** with no server at all. When one
  goes live the others go live with it, so a file saved from any of them is a
  live one.

## What is here

Channels (create, rename, topic, star, archive, browse, delete), messages with a little markdown,
replies, threads, @mentions, #channel links, forwards, files, voice messages, reactions, polls, opt-in read receipts,
edit and delete of your own messages, unread marks, history import (below), search with filters
across the open talk, who is here now and who is typing, save and recovery,
a password (below), light and dark themes, a phone layout, translations
(below), and the scripting surface every bento app has (`window.bento`: `doc`, `read()`, `serialize()`, `loadDoc()`, `post()`,
`edit()`, `remove()`, `react()`, `poll()`, `vote()`, `forward()`, `addChannel()`, `archive()`, `unarchive()`, `thread()`, `markdown()`).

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

- **Focus stays put.** A message is redrawn whenever what it shows changes
  (a reaction, anyone's, arriving live; a pin; an edit; a thread's count; a
  file's bytes). A keyboard or screen-reader user whose focus was on it keeps
  it: on the same control of the new row (each carries a `data-ctl` key such
  as `pin` or `react:👍`, compared as text; a link in the text is the row's
  n-th link), on the row itself, on the
  neighbouring message when it was deleted, else on the composer. The thread
  pane does the same (`src/focuskeep.ts`).
  One message of a list takes Tab: the one the reader was last at, kept by its
  id, or the newest. ↑ ↓ Home End walk the messages, Tab goes on into the
  controls of the one in focus, and Esc goes back: from a control to its
  message, from there to the composer.

- **Files.** The paperclip, a paste or a drop onto a composer attaches files
  to the next message: up to 4 a message, 7 MB a file, 16 MB of files a talk.
  - The bytes are in the document's asset pool, once per content; a message
    holds only a name and a pointer. Deleting the last message that carries a
    file drops its bytes.
  - **Only an image is shown and only audio is played**, and what a file is
    is decided from its first bytes, never from the name or type its sender
    wrote: an image is png, jpeg, gif, webp or avif, in an `<img>`; audio is
    webm (an EBML header whose DocType is `webm`), ogg, m4a (an `ftyp` with an
    M4A/M4B brand, or whose every track is sound), mp3 (ID3 or a layer III frame) or wav, in a player. Both
    come from a `blob:` URL of the bytes typed by what was found, which the
    page never navigates to, frames or links. Everything else, SVG, HTML and
    video included, is a row with one action, Download, saved as plain bytes
    under a name that cannot leave the folder.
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
- **Undo a delete.** Deleting your own message shows "Message deleted · Undo"
  for 8 seconds; it waits while the pointer or the keyboard is on it, and
  ⌘Z / Ctrl+Z outside a text field is its Undo (in a field the key is the
  field's own). The delete is real at once: the other copies see the message
  go, and a save in the window writes the talk without it. Undo is a new
  change that puts the SAME message back under its id (the sync engine lets an
  insert out-rank the delete before it), where it was, with its files' bytes,
  its pin and everyone's reactions, so replies point at it again. What Undo
  needs is held in this tab's memory only, never in the file or the browser,
  and is let go when the toast goes. Nothing new is stored in the talk.
  There is no undo of a send: a message other people may already have read is
  taken back by deleting it.
- **Voice messages.** The microphone beside Send records (the browser asks
  for the microphone first): a clock and a level meter run, the button
  becomes Send, and × or Esc throws the recording away, as does going to
  another channel or closing the thread it was made in (the microphone is
  let go at once). At five minutes it sends by itself. The recording (webm/opus where the browser can, else m4a,
  named `Voice message <date> <time>`) goes as an ordinary file of the
  message, with whatever was typed: same limits, pool, live blob offload and
  password as any file, and nothing new in the format. An audio file shows a
  player: play/pause, a scrubber, its length, and 1×, 1.5× or 2×; one plays at
  a time, and it keeps playing while the row is redrawn. A view-only copy has
  no microphone. A refused or missing microphone, or a browser that cannot
  record, says so.
- **Forward.** *Forward…* in a message's controls picks a channel (the
  search narrows the list; Enter takes the first) and takes an optional
  comment. The forward is a new message in that channel, by whoever forwarded
  it, drawn as a card: "Forwarded from Ana · #design", the original's text as
  it was then, and its files. The card goes to the original while it is still
  in the talk. Files are not copied: the forward names the same bytes, so
  deleting the original keeps them. Forwarding a forward that has no comment
  of its own forwards the original; one that has a comment forwards that comment,
  without the original's files. Where it came from is a claim, like a name.
- **#channel.** `#` in a composer offers the talk's channels, and a `#name` in
  a message is a link to that channel while one of that name exists. The text
  keeps a plain `#name`; the link is drawn when the message is shown.
- **Pins.** Anyone who can write can pin or unpin any message from its
  controls. A pinned message is marked, and the channel header shows a count
  that opens the list, newest pin first. Pins are part of the talk, so everyone
  sees them. A channel holds 50 (checked by the copy that pins). Deleting a
  message removes its pin, and a fresh talk starts with none.
- **Search.** The box in the channel header searches every channel of the
  open talk, in memory and offline, so the whole archive answers with no
  server. Words must all match (case and accents ignored); "a phrase" matches
  as written. Filters narrow it, as in Slack: `from:ana` / `from:"Ana Lopez"`
  / `from:me`, `in:#design`, `has:file`, `has:link`, `has:pin`,
  `has:reaction`, `is:thread`, `mentions:me` (or `@me`), and `before:`,
  `after:`, `on:` a `YYYY-MM-DD` (or `YYYY-MM`, `YYYY`) counted in the
  reader's own day. Repeating `from:` or `in:` means either; different filters
  all apply. A filter it cannot read (`before:soon`) is named, not silently
  applied. Results are grouped by channel and day, matches are highlighted,
  and each hit shows the message before and after it and the names of its
  files; `from:me` is only the reader, never a name that starts "me". Enter (or a click)
  opens the hit in its channel. The parser is `src/query.ts`, the search
  `searchTalk()` in `src/model.ts`, the results `src/searchview.ts`. Nothing
  about search is written into the file.
- **Reactions, any emoji.** The quick row under a message's smile offers six;
  its **+** opens the picker: every emoji with GitHub/Slack shortcodes, by
  category, searchable, with this reader's *Frequently used* first (kept in
  this browser by `docId`, never in the file). The smile button in a composer
  opens the same picker to write an emoji, and `:` plus two letters offers
  matching shortcodes (`:fox` → 🦊; a whole `:tada:` becomes 🎉 as it is typed).
  Hovering, focusing, right-clicking or long-pressing a reaction says who
  chose it ("Ana, Ben and 3 others reacted with :tada:"). A reaction is exactly
  one emoji (a flag, a keycap, a skin tone or a ZWJ sequence counts as one),
  and a message holds 20 different ones (checked by the copy that reacts).
  The emoji are the system's font and the list is in the file: nothing is
  fetched. Names and keywords come from gemoji (MIT); `talk/tools/emoji-table.mjs`
  regenerates `src/emoji-data.ts`.
- **Polls.** Type `/poll Question? | Option A | Option B` in a composer
  (`/poll+ …` lets everyone pick several), or use the chart button beside the
  paperclip. A poll is a card: the question, 2 to 10 options as buttons with
  live counts and bars, your own vote marked, and the names of who chose an
  option on hover. In a single-choice poll a new vote replaces your old one;
  pressing your vote again takes it back. A `/poll` without a question and
  two options, or with more than 10 options or one over 200 characters, is
  not sent: it stays in the composer. A view-only or reading copy shows the results and
  cannot vote. Two people voting at the same moment both count. The options
  are fixed once posted (an edit changes the text only), deleting the poll
  deletes its votes, and the Markdown export writes the results. A vote is a
  claim, as a reaction is.
- **The file preview.** A file manager that draws a file without running it
  (Finder and Quick Look, iOS Files, bento/home) shows a saved talk as its
  name and channel names, in the light theme, instead of the loading screen.
  Its latest messages are shown too only when *About → Show messages in the
  file preview* is on: a thumbnail shows them to anyone who can see the file,
  without opening it. That choice is the talk's (`previewText: true` in the
  document; absent or `false`, title and channels only), so it syncs, every
  copy carries it, and a reading or view-only copy shows it but cannot change
  it. A message is one line of plain text with its author's name; a file is
  counted, never named. Each save replaces the preview, and a talk with a
  password has none, also when the password was set after a preview was
  written. It is never seen by a reader: the file removes it before it is drawn.
- **People.** The sidebar lists everyone here now, each with the name they
  typed (always text, with any tick-like mark removed so no name can draw its
  own ✓), the role their member key proves in this session (owner, editor,
  viewer; a role a copy only claims is not shown), and what vouches for who
  they are, in the words bento/slides uses: ✓ via a voucher, ⚠ changed,
  revoked, not verified, couldn't check, checking. A row opens to say why.
  Alone it says "Only you", and how that changes. "Ana joined" and "Ana left"
  are said once per real arrival and departure: never for who was already
  here when the file opened, never for your own other tabs, a departure only
  after it lasted 45 seconds, a throttled tab's flap not at all, and at most
  three in 20 seconds.
  - **No identity service is asked yet.** bento/slides' People panel is the
    one caller of the host's identity agent the repository allows
    (`scripts/test-identity.ts`), so talk asks none: everyone reads "not
    verified", and someone who proves an identity key anyway reads "couldn't
    check", never ✓. With an agent handed in, `src/vouch.ts` asks through the
    live session exactly as slides does.
  - **A ✓ beside an author's name on a message** would mean only that someone
    verified is here now under that author, their own copy created the
    message while they are here, and it has not been edited. It is never
    drawn on history, because who wrote a message is a claim. Author names on
    message rows are shown without tick marks, so no name can draw that ✓.
- **Private talks.** *Start a private talk…* (under the channels), or a
  person's name in a message or under Here now → *Message <name>
  privately…*, makes a NEW talk, titled "Ana & Ben" (editable), with an
  optional first message. One talk is one membership, so a private
  conversation cannot be a channel: it is its own file, with its own `docId`,
  its own room, read key and owner key, minted fresh. The dialog then saves
  (1) the private talk and (2) an invite copy of it for the other person,
  signed by the private talk's own owner key. Only people holding one of
  those files can read it; the open talk's members cannot join.
  - **Nothing about it goes into the open talk**, unless you tick *Post a note
    in #channel*, which posts one plain sentence with no link and no key.
    The other person's name in it (and in the private talk's starter note)
    is escaped as words: a name that is a web address or holds `*marks*`
    shows as typed, never as a link or formatting.
  - **Nothing of the open talk goes into it**: it is built from an empty talk,
    not copied from this one (`src/private.ts`).
  - It is **born live** (`collab.on: true`): it exists to be shared, so it and
    its invite copy join their own room when opened. A name is still a claim.
  - It is saved **without a password**, also when the open talk has one (that
    password is the open talk's). Set one from the private talk's own *Save ▾*.
- **Writing.** Enter sends and Shift+Enter breaks the line. A toolbar over
  each composer writes talk's own markdown around the selection: bold, italic,
  strikethrough, code, a code block, a quote, a list (⌘B, ⌘I, ⌘⇧X, ⌘E, ⌘⇧E,
  ⌘⇧9, ⌘⇧8; Ctrl elsewhere; the same keys work while editing). The same key
  again takes a mark off, and ⌘Z takes a command back. There is no link
  button: an http(s) or mailto address is a link as it is, and the markdown
  has no `[text](url)`. The toolbar is one Tab stop (the arrow keys move
  along it). The ? button lists all of it; *Aa* hides the toolbar,
  kept in this browser, never in the file. ↑ in an empty composer edits your
  own last message (in a thread, your last reply there); Esc cancels. A draft
  is kept per channel in this browser.
- **Writing while others change the talk**: whatever somebody else does, every
  letter arrives, the cursor and a word being composed stay, and somebody
  reading further up keeps their place (`place()` in `src/view.ts` moves no
  row that stays). When what you are writing in goes away (the channel is
  deleted or archived, the thread's first message or the message you are
  editing is deleted, by anyone or in your own other tab), the field stays
  with your text, says what happened, and can be copied from but not sent
  (`src/gone.ts`). The cursor is never put into another conversation: going to
  another channel is a button. An edit of a deleted message goes on in the
  composer of the same channel or thread if that is empty. If the channel
  comes back, so does the draft.
- **Mute.** The bell in the channel header mutes the channel for this reader:
  it is dimmed and counts nothing, but a mention of you still shows. It is kept
  in this browser by `docId`, never in the file, and nobody else is told.
- **The quick switcher.** ⌘K (Ctrl+K) opens one field that finds a channel
  (with its unread count), a person (Enter goes to their newest message), the
  newest messages that match, and every command (`src/commands.ts`: new,
  rename, topic, mute, pins, search, export, live, copies, theme, name). Empty,
  it lists the channels you opened lately first, so ⌘K Enter goes back. `#`,
  `@` and `>` keep channels, people or commands only. Alt+↑/↓ go to the
  previous or next channel, Alt+Shift+↑/↓ to one with something unread (not
  while a message is being edited: switching would drop the edit). The open
  switcher repaints as peers write. The search box is ⌘⇧F (Ctrl+Shift+F). The recent channels are the reader's, kept
  in this browser by `docId`, never in the file.

- **Times are claims.** Every time in a talk is the sending copy's clock, and
  a file can hold any number. One a Date cannot hold (past ±8.64e15 ms, such
  as `1e300`) is shown as "Unknown time", orders as the oldest in search and
  the pin list, and exports under "No date". It is never rewritten: the file
  keeps what was written. A time that is not a number is still read as 0,
  "unknown", as before.
- **What asks for your attention.** All of it is the reader's, from the read
  marks this browser keeps by `docId`; none of it is in the file.
  - The tab title follows Slack: `(N)` when N unread messages mention you,
    `*` when anything else is unread in a channel you did not mute. An
    installed app's badge shows the same (a number, or a mark).
  - *Preferences → Notify me of mentions and replies…* (off until you turn it on;
    the browser asks for permission on that click) shows a desktop
    notification while the tab is in the background for a message that
    mentions you or replies to yours. It is the sender's name and the text
    with its markdown dropped, cut short, one per channel at a time; clicking
    it opens the message. A muted channel never notifies.
  - Opening a channel draws a "New" line above the first message you had not
    read. When that line is above what is shown, a bar says how many are new,
    with *Jump to first unread* and *Mark as read*. More than a screen up in a
    channel, *Jump to present* goes back to the newest. Shift+Esc marks every
    channel read.
  - **A password-protected talk says nothing**: the title stays `bento/talk`,
    there is no badge, and a notification reads only "New mention" or "New
    reply". A notification leaves the page: the system keeps it, and may show
    it on a locked screen or another device.
- **Activity and All unreads.** Two entries head the channel list. *Activity*
  (with a count of what is unread) lists, newest first, every message by
  someone else that mentions you, replies to a message of yours, or answers a
  thread you wrote in, each with its channel, author, a few words, its time
  and an unread dot; tabs filter it to Mentions, Replies or Threads. *All
  unreads* lists each channel with unread messages, its first three and a
  *Mark as read*. Picking an item (click or Enter) opens its channel at the
  message, and a reply's thread beside it. Both are computed by
  `src/activity.ts` from `re`, `mentions`, the thread walk and this reader's
  read marks; nothing new is stored, in the file or in the browser. A muted
  channel brings only what mentions you, as its badge does. While the pane is
  over a channel, that channel is not marked read. Esc closes it, and
  ⌘/Ctrl K closes it on the way to the search box.
- **Saved items and reminders.** The bookmark in a message's controls saves
  it for this reader; *Saved items*, above the channels, lists what was saved,
  newest first, and opens the message in its channel. A message no longer in
  the talk is listed as deleted and stays until it is removed. *⋯ → Remind
  me* (20 minutes, 1 hour, 3 hours, tomorrow at 9:00) saves the message too
  and shows a banner at that time while the file is open; one that came due
  while it was closed shows when the file is next opened. There are no
  notifications outside the page. Both are kept in this browser by `docId`
  (message ids and times, never text), never in the file, and nobody else is
  told. A locked copy (reading, view-only, a newer build's) draws no message
  controls, so nothing new is saved there; its list still opens.
- **Links to a message.** *⋯ → Copy link to message* copies `#m=<id>`. A file
  does not know its own address on someone else's disk, so the link is only
  the fragment: put after the talk file's address, it opens that file at the
  message (its channel, scrolled to it and highlighted), and so does changing
  the hash of an open file. Only exactly `#m=` and 1-64 letters, digits, `-`
  or `_` is read; a message whose id is anything else is offered no link, and
  an id not in the talk is said, not guessed at.
- **Disappearing messages.** A channel's topic dialog has *Disappearing
  messages…*: off, 1, 7, 30 or 90 days. While it is on, the channel header
  shows a timer badge, and a line in the channel says who turned it on or off.
  - **It is enforced in the file, not hidden on screen.** A message older than
    its channel's time is deleted from the talk, with its reactions, its pin
    and the bytes of files no other message carries, as an ordinary delete
    every copy receives. Every copy runs the rule when it opens, before every
    save, copy (invite, view-only, reading, *Save a copy…*), update download,
    `serialize()`/`serializeAuto()`, `read()`, *Copy talk JSON* and Markdown
    export, after every change that arrives, on a whole talk swapped in
    (*Replace from JSON*, a recovered copy) before it is shown, and once a
    minute. So a file or
    copy written by this build never holds an expired message, and a copy that
    kept one cannot bring it back by merging.
  - **It applies to what is already there.** Turning it on, or shortening it,
    deletes the older messages at once for everyone; the dialog says how many
    first. Turning it off keeps what is left.
  - **Times are claims.** A message's age runs from its `at`, the sender's
    clock, never from an edit. One dated more than ten minutes ahead of this
    reader's clock runs from when this reader first saw it (kept in this
    browser, never in the file). A copy whose own clock is far ahead deletes
    messages early, for everyone.
  - **Known limit: an older build does not enforce it.** A copy opened by a
    build from before this feature keeps the fields (formats are additive)
    but deletes nothing, shows expired messages and saves them, until a
    newer build opens that file or merges with it. A reading copy cannot write:
    it hides what has expired since it was made and leaves its file as it is.
    A newer build's file (opened read-only) is not touched.
  - **It follows the words.** A forward goes when the original's time is up,
    also in a channel that keeps its messages, and also when the channel it
    came from was deleted (`fwd.ttl`); the Forward dialog says so. An expired
    poll takes its votes. A desktop notification for a message that will
    disappear says only "New mention" or "New reply": the system keeps it
    after the message is gone.
  - **What is on screen follows.** A reply bar, the pin list and a delete
    dialog that quote a message let go of it when it disappears, and what you
    had not read stays unread when the last message you read is the one to go.
  - **Copies the browser and the sync state keep.** The recovery copy is
    rewritten without expired messages when the talk is next opened (nothing
    runs while it is closed, so until then it stays in that browser), and takes
    a timer set after it was made. The sync state saved in a live talk's file
    keeps no words of an expired message, also when an edit raced the expiry.
  - **Known limit: it cannot take back what someone already saw.** Disappearing
    messages delete text from the talk and from every file this build writes
    afterwards. They cannot stop a participant from keeping what they saw
    before it expired: a screenshot, copied text, a Markdown export or a copy
    saved before the deadline, or a copy saved by an older build. No messenger
    can, and a file you hand someone is theirs to keep.

### Import history

*bento/talk (the File menu) → Import history…* brings a conversation's history in from another
messenger, so it is kept in a file you own, with no 90-day limit and no device
it is tied to. It reads a **Slack export** (the workspace ZIP), a
**DiscordChatExporter** JSON, a **WhatsApp** chat export (`.txt`, or the `.zip`
around `_chat.txt`) and a **Telegram Desktop** `result.json`.
`window.bento.importHistory(bytes, name, { dryRun? })` does the same with no
dialog and resolves to what it added (or, as a dry run, would add).

- **It asks first.** The summary says what the file holds ("12 channels, 3,402
  messages from Slack") and what will be left out, before anything is added.
  There is no undo: an import is taken back by deleting its channels.
- **It only adds.** Each source channel (a WhatsApp or Telegram chat is one)
  becomes a new channel, its name de-duplicated (`general-2`). Nothing in the
  talk's own channels is touched. For the person who imported it, the history
  starts read.
- **Imported text is text.** Messages go through the same rules as any
  message: plain text, never HTML. Slack's markup becomes the words it stands
  for (`<@U1>` → `@Ana`, `<url|label>` → `label (url)`, `&lt;` → `<`).
  Threads and replies are kept (`thread_ts`, `reference`, `reply_to_message_id`).
  An edit keeps its time.
- **Files are names.** A file the export mentions is one line, `📎 name`.
  Nothing an export names is fetched (Slack's `url_private`, Discord's CDN).
- **Who wrote it is what the export says.** Each source person gets a fixed
  synthetic author id (`imp-…`, from the source and their id there), the same
  on every import and never a local one. Every imported message carries
  `imported: { from }` and shows an *imported* badge.
- **Bounded.** The ZIP reader is talk's own (stored and deflate entries). It
  refuses ZIP64 and encrypted archives, ignores entries whose names lead out of
  the archive, and stops at 64 MB unpacked (counted as it unpacks, so a zip
  bomb is stopped by what it produces) and 50,000 entries. One import adds at
  most 500 channels and 100,000 messages (the oldest are dropped). Text longer
  than a message's limit is cut. A message with no id, or with a time no
  date can hold (a corrupt or hostile export), is left out. The summary
  counts all of these.
- **Not while live.** A live talk cannot import yet: the whole history is one
  change, larger than a live session can send at once. A reading or view-only
  copy cannot import.
- WhatsApp writes times with no time zone; they are read as the importing
  browser's local time. Day-first or month-first is read from the dates
  themselves, and from AM/PM when they do not tell.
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
- **Read receipts, opt-in.** *Read receipts* above your name in the sidebar
  turns them on for you in this talk. They are **off** until you do. While
  they are on, how far you have read each channel is written into the talk,
  and you see how far the others who share have read: "Seen by Ana, Ben"
  under your newest message, and the full list, with when, from the eye in
  any of your messages' controls. If you do not share, you see nobody's (as
  in Signal). Turning them off deletes yours from the talk; copies of the file
  saved before that keep them, and the dialog says so. The choice is kept in
  this browser by `docId`; what it shares is in the file. A copy that cannot
  write shares none and shows none. A receipt is a claim, like a message's
  author: a copy can write one under anyone's author id.

### Markdown export

*bento/talk (the File menu) → Export as Markdown…* downloads this channel or every channel as a `.md`
file. `window.bento.markdown({ channelId?, since? })` returns the same string.

- A message with no usable time (0, or one a Date cannot hold) is listed
  under "No date" with no clock time; one before 1970 is dated.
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
- A poll is written as its question, one list item per option with its count,
  and how many people voted. Voters are counted, not named.
- A forward is its comment, then `> Forwarded from Ana · #design · <date>`,
  then the forwarded text, written as any message's text is.
- An export is **not encrypted**, also when the talk has a password.

### A password

*Save ▾ → Set a password…* seals the talk with the suite's `bento/enc` envelope
(`docs/PLATFORM.md` §4): from the next save on, the file's document block is
ciphertext, and the file opens at a password gate. There is no recovery: a
forgotten password leaves a file nobody can open.

- **Everything written while it is set is encrypted**: ⌘S, every *Save a …
  copy* (under the same password), and the download of a newer version.
- **The browser keeps no readable copy.** The recovery snapshot is not written
  while a password is set, the one an earlier session left for this talk is
  deleted when the password is set and when a sealed file is opened, and none
  is offered.
- **The tab and the file name go neutral** (`bento/talk`) while it is set,
  with no unread count, and a notification names nobody and quotes nothing.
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
the check, and the script fails when the two disagree. The picker in Preferences is
built from the packed table, so it cannot offer a different set.

- The language is the **reader's**: the browser's, or the choice made in Preferences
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
  chosen in Preferences.

## What is not, yet

- **Who wrote what is a claim.** A message's author is whatever the sending copy
  says. Anyone who can write can edit or delete any message through the
  document. Do not use a talk with people you would not hand an editable file.
- **Private channels, calls, notifications while the file is closed.** Not
  yet: a notification needs the talk open in a tab.
- **Private channels inside one talk, calls, notifications while closed.**
  Not yet. A private conversation is a private talk (above): its own file.
- **Long histories.** The whole conversation lives in the document, and the
  sync session compares the whole document on every change. Measured by
  `scripts/test-talk-scale.mjs` (generated talks over 20 channels, with
  replies, reactions and mentions; headless Chromium on a laptop, median ms):

  | messages | file | open | switch channel | search (page / model) | post | save | Markdown export | tab → tab |
  |---:|---:|---:|---:|---:|---:|---:|---:|---:|
  | 10,000 | 2.0 MB | 460–770 | 130–245 | 90–115 / 4–6 | 90–210 | 80–140 | 110–210 | 330–500 |
  | 50,000 | 9.5 MB | 870–1,060 | 130–250 | 110–150 / 16–20 | 490–580 | 200–260 | 290–525 | 800–1,080 |

  At 50,000 most of a post is the sync session's whole-document diff (about
  0.6 s of the work around it, in the kernel), and a post reaches another tab
  in about a second. The rig's budgets are about five times these numbers;
  beyond 50,000 messages nothing has been measured.

## The model

`src/model.ts` is the format (`bento/talk`, version 1):

```jsonc
{ "format": "bento/talk", "version": 1, "docId": "…", "title": "Design team",
  "channels": [
    { "id": "c-general", "name": "general", "topic": "",
      "ttl": 604800000, "ttlSet": { "ttl": 604800000, "by": "u…", "at": 1764500000000 },
      "archived": { "by": "u…", "at": 1764500000000 },
      "messages": [
        { "id": "m…", "by": "u…", "name": "Ana", "at": 1764500000000,
          "text": "plain text with **light** markdown",
          "re": "m…", "edited": 1764500060000,
          "mentions": ["u…"],
          "files": [{ "key": "s…", "name": "plan.pdf", "mime": "application/pdf", "size": 48213 }] },
        { "id": "m…", "by": "u…", "name": "Ben", "at": 1764500100000, "text": "Lunch?",
          "poll": { "q": "Lunch?", "options": ["Pizza", "Sushi"] } },
        { "id": "m…", "by": "u…", "name": "Ben", "at": 1764500200000, "text": "↪ Forwarded from Ana in #design:\n> the original's text",
          "fwd": { "from": "c…", "id": "m…", "name": "Ana", "at": 1764400000000,
                   "text": "the original's text", "ch": "design" } } ] } ],
  "assets": { "s…": "data:application/octet-stream;base64,…" },
  "reacts": { "m… 👍 u…": 1764500000000, "m… 🦊 u…": 1764500001000 },
  "pins": { "m…": { "by": "u…", "at": 1764500000000 } },
  "votes": { "m… 0 u…": 1764500200000 },
  "seen": { "c-general u…": { "m": "m…", "at": 1764500000000, "name": "Ben" } },
  "previewText": true }
```

- A message's `text` is plain text. `src/md.ts` turns it into a small tree and
  `src/view.ts` builds DOM nodes from that tree with `textContent`. No message
  is ever parsed as HTML.
- Reactions are one doc-level map with a key per (message, emoji, person), so
  two people reacting at the same moment both keep theirs. The emoji is any
  ONE emoji grapheme in its fully qualified form (`isReactionEmoji` in
  `model.ts`): never text, a space, a control or an invisible tail that would
  draw like another key, at most 32 UTF-16 units. A key whose emoji is not one is kept and
  not drawn. A build from before any-emoji reactions draws only the quick row's
  six and keeps every other key through load and save.
- `pins` is optional and merges the same way, one key per message. `by` is a
  claim and grants nothing. A pin whose message is not here is not listed. It is
  dropped, with the next change, only once that message is known to be deleted:
  a pin can arrive before its message. A `pins.<id>` key written at the top level by a
  build from before the map is folded back into it on load (`foldDottedMapKeys`).
- `poll` is optional: `q`, 2 to 10 `options` (each at most 200 characters) and
  `multi`. The message's `text` is the question too, so a build without polls
  shows it. The options never change after posting, because a vote names an
  option by its index. `votes` is a doc-level map like `reacts`, one key per
  `"<message id> <option index> <author id>"` → when, so concurrent votes
  merge; a single-choice vote removes the voter's other keys of that poll, and
  where two of one person's copies raced, the tally counts their latest. A
  poll field this build cannot read (one option, a non-text option, more than
  10) is not a poll: the message shows its text. A fresh talk drops `votes`
  with the messages, and a `votes.<key>` written at the top level by an older
  build is folded back on load.
- `ttl` is optional: a channel's disappearing messages, in ms. The control
  writes 1, 7, 30 or 90 days; any other value of at least a minute is obeyed,
  a smaller or broken one is off. `ttlSet` says what the last change set (0
  for off), who made it (an author id, a claim) and when, as one value so a
  race cannot pair one person's value with another's name; it stays when it is
  off, and names nobody when it is not the value in force.
- `seen` is optional too: read receipts, one key per `"<channelId> <authorId>"`,
  so two people reading at once never write the same key, and the map merges
  per key like `pins`. `m` is the newest message that reader had seen in that
  channel; a receipt covers every message up to it. Written only for a reader
  who turned receipts on, at most once every 10 seconds a channel and only
  when it moves; deleted when they turn them off, and with its channel. A
  receipt naming a message that is not here says nothing. The author id and
  the name are claims. A fresh talk drops them; every other copy keeps them.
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
- `imported` is optional: `{ "from": "slack" | "discord" | "whatsapp" |
  "telegram" }` on a message brought in by *Import history…*. Its `by` is a
  synthetic `imp-…` id. A build that does not know the field keeps it and shows
  the message without the badge.
- `files` is optional too. `key` names an entry of `assets`, keyed by the
  content's hash and always stored as `application/octet-stream`. `mime` and
  `size` are what the sender said and decide nothing. `blobs` is the kernel's:
  where a live talk's large files are, for a copy that lacks the bytes.
- `previewText` is optional: whether the file's thumbnail shows the latest
  messages (`src/preview.ts`). Only `true` does. It is one doc-level value, so
  two people changing it at once end with one of the two, on every copy. The
  thumbnail itself is not in the document: it is shell markup each save
  rewrites (kernel `registerPreview`).
- `fwd` is optional: a forward says where it came from (channel id, message
  id, author name and time, the channel's name then) and the original's text
  when it was forwarded, at most 16,000 characters. Its files are its own
  `files`, under the original's pool keys, so the pool counts them in every
  build. Its `text` is the comment followed by an English fallback
  ("↪ Forwarded from Ana in #design:" and the start of the original as a
  `> ` quote) that a build without `fwd` shows; this build recognises the
  fallback and draws the card instead. All of it is a claim by the forwarding
  copy.
- What a reader has read, which channels they muted, what they saved and
  asked to be reminded of, their open channel, their open thread, their draft
- What a reader has read, which channels they muted, their open channel, their open thread, their draft
- What a reader has read, which channels they muted or starred, their open channel, their open thread, their draft
- What a reader has read (unless they share read receipts, above), which channels they muted, their open channel, their open thread, their draft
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
node ../scripts/test-talk-palette.ts        # the command list and the ⌘K switcher's ranking
node ../scripts/test-talk-saved.ts          # saved items, reminders and #m= links: the reader's rules
node ../scripts/test-talk-import.ts         # history import: four exports, hostile archives, caps
node ../scripts/test-talk-preview.ts        # what the file's thumbnail is made of, and when it shows messages
node ../scripts/test-talk-people.ts         # the People panel: ✓, roles, joined/left, as data
node ../scripts/test-talk-private.ts        # a private talk holds nothing of the open one, and its own keys
node ../scripts/test-talk-voice.ts          # what is played is decided from bytes; the recorder's type and name
node ../scripts/test-talk-receipts.ts       # opt-in read receipts: the `seen` map and its rules
node ../scripts/test-talk-boot-browser.mjs  # the built shell boots and saves (needs Playwright)
node ../scripts/test-talk-browser.mjs       # the UI, and two people live through the relay code
node ../scripts/test-talk-scale.mjs         # 10,000 and 50,000 messages: times and budgets (about 25 s)
```

## Working here

`talk/` is this app's ownership zone. Read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md` first; `kernel/` and `server/` are a separate,
serialized zone, and nothing here edits them.
