# Changelog

All notable changes to **bento/talk**. The app version is baked into every
shell as `APP_VERSION` (from `talk/package.json`) and checked against the
signed release manifest; a shipped file updates itself through that channel.

This file is per-app on purpose. The notes ride inside the **signed** update
manifest and are what someone reads while deciding whether to rewrite their
file — so an app must never describe another app's changes. The repository
root `CHANGELOG.md` is **bento/slides'**; nothing about bento/talk belongs
there.

The format (`bento/talk`, version `1`) is additive — every version opens files
from every earlier version, and unknown fields are preserved. Versions follow
`0.MINOR.PATCH` while pre-1.0.

## [Unreleased]

bento/talk has not been released yet. Work before the first release is
summarised in that release's entry rather than tracked here — add a block
below once a change is user-visible in a shipped file.

- **Two people can change the same text at the same moment.** When somebody
  edited a message in two places at once, and somebody else typed between
  them, words could be there twice or letters end up in the
  wrong place. Now each change is sent by itself.
- **The recovery copy in this browser is more dependable.** When the browser had
  closed its store, or could not open it, no copy was kept until you reopened the
  talk. Now one is kept again soon after. If the talk is too large for a
  copy, or the device is full, you are told once.
- A message, edit, pin or reaction whose time a Date cannot hold (such as
  `1e300`, written by a peer or into a file by hand) no longer stops the talk
  from being drawn: it is shown as "Unknown time", sorts as the oldest in
  search and the pin list, exports under "No date", and stays in the file as
  it was written.
- The Markdown export heads a message at the far edge of what a Date holds
  (a year past 9999 or before 0) with its whole day, not just its month, and
  the view writes a year before 1 with its era.
- The keyboard focus survives a message being redrawn: a reaction (anyone's,
  arriving live), a pin, an edit, a new reply or a file's bytes arriving no
  longer drop it on the page. It stays on the same control (or link) of the
  message, also when a delete dialog is cancelled after such a change;
  deleting the focused message moves it to the neighbouring one. Same in the
  thread pane.
- Long histories are faster: a channel's messages and the Markdown export read
  each message's reactions from one pass over the talk instead of walking every
  reaction for every message. At 50,000 messages a post paints in about 0.5 s
  (was 1.7 s), a channel opens in about 0.25 s (was 0.9 s) and the whole-talk
  export takes about 0.4 s (was nearly two minutes). Measured by
  `scripts/test-talk-scale.mjs`; nothing in the file changes.
- Search filters, as in Slack: `from:`, `in:#`, `has:file|link|pin|reaction`,
  `is:thread`, `mentions:me` (or `@me`), `before:`/`after:`/`on:` a
  `YYYY-MM-DD` (the reader's local day), and "quoted phrases"; case and
  accents are ignored. Results are grouped by channel and day, the matches are
  highlighted, and each hit shows the message before and after it. Filter
  chips under the search box insert them. A hit shows the names of the files
  it carries (a word may have matched one), results that are open take in new
  messages without moving the keyboard focus, and a Greek final sigma matches
  as sigma. Nothing about the file changes.
- ⌘K / Ctrl+K opens a quick switcher: channels (with unread counts), people
  (to their newest message), messages and commands, ranked as you type; `#`,
  `@` and `>` narrow it. Alt+↑/↓ move between channels, Alt+Shift+↑/↓ between
  channels with something unread. The search box, which ⌘K used to focus, is
  ⌘⇧F (Ctrl+Shift+F) and a row of the switcher. The open switcher follows
  what peers write; in a message being edited, Alt+↑/↓ stay the editor's.
- Attention: an unread mark or mention count in the tab title and the app
  badge, opt-in desktop notifications for mentions and replies while the tab
  is hidden, a "N new messages" bar with *Jump to first unread*, *Jump to
  present*, and Shift+Esc to mark everything read. Reader-local; a
  password-protected talk stays neutral.
- **Activity and All unreads.** Two entries above the channels: *Activity*
  lists, newest first, the messages that mention you, reply to you, or answer
  a thread you wrote in, with an unread count and filters (All, Mentions,
  Replies, Threads); *All unreads* lists each channel with unread messages and
  its first few, with *Mark as read*. Picking an item opens it (a reply in its
  thread). Computed from the talk and your read marks; nothing is written into
  the file. A muted channel shows only what mentions you.
- **Saved items, reminders and links to a message.** A bookmark in a
  message's controls saves it for later; *Saved items*, above the channels,
  lists what you saved and opens any of them. *⋯ → Remind me* in 20 minutes,
  1 hour, 3 hours or tomorrow at 9:00 shows a banner while the file is open
  (one missed while it was closed shows when it is next opened). *Copy link
  to message* copies `#m=<id>`: the talk file opened with it goes to that
  message. Saved items and reminders are yours, kept in this browser, never in
  the file.
- **Undo a deleted message.** Deleting your own message shows "Message
  deleted · Undo" for 8 seconds (longer while the pointer or the keyboard is on
  it). Undo — its button, or ⌘Z / Ctrl+Z outside a text field — puts the same
  message back where it was, with its files, its pin, its reactions and the
  replies that point at it, for everyone. The delete itself happens at once,
  so a save in the meantime does not keep the message. No format change.
- Reactions take any emoji: a picker (search, categories, frequently used) from
  a message's quick row and from a composer, `:shortcode:` autocomplete, and
  who reacted on a chip's hover, focus, right-click or long press.
- Polls: `/poll Question? | A | B` (or `/poll+` for several choices) and a
  Create poll button in the composer post a poll card with live counts; two
  people voting at the same moment both count. Format: an optional `poll`
  field on a message and a doc-level `votes` map (additive).
- **Disappearing messages per channel.** A channel can delete its messages
  after 1, 7, 30 or 90 days (the channel's topic dialog, or the timer badge in
  its header). The rule is applied to the document itself — on opening, before
  every save, copy and export, after every merge and once a minute — so no
  saved file or copy holds an expired message. Additive channel fields `ttl`
  and `ttlSet` (who set it, to what, and when). A forward goes with its
  original, a poll with its votes, and a notification for such a message
  quotes nothing.
- **Import history.** *⋯ → Import history…* reads a Slack export ZIP, a
  DiscordChatExporter JSON, a WhatsApp chat (.txt or .zip) or a Telegram
  result.json, says what it holds, and adds it as new channels. Imported
  messages keep their authors' names and times and are marked "imported".
  Also `window.bento.importHistory(bytes, name, { dryRun })`.
- **A saved talk has a thumbnail.** File managers that draw a file without
  running it (Finder and Quick Look, iOS Files, bento/home) now show the talk's
  name and channels instead of the loading screen. The latest messages appear
  in it only if you turn on *About → Show messages in the file preview*, kept in
  the file as `previewText`. A password-protected talk has no preview.
- A People panel: each person here now with the role their member key proves
  and what vouches for who they are ("not verified" until an identity service
  can be asked), and "Ana joined" / "Ana left", said once per real arrival
  and departure.
- **Starred, Archived and Browse channels.** Star a channel (for you, kept in
  this browser) to list it first under Starred. Archive a channel (for
  everyone) to take it out of the list into a folded Archived group: it opens
  read-only with "This channel is archived · Unarchive", keeps every message,
  and search still finds them. *Browse channels* lists every channel by last
  activity, archived ones marked, with a filter box. Files gain an optional
  `archived: { by, at }` on a channel; older builds show it as a normal channel.
- Private talks: *Start a private talk…* in the sidebar, or *Message <name>
  privately…* on a person's name, makes a new talk with its own file and keys
  and saves it and an invite copy for the other person. Nothing about it is
  written into the open talk unless you ask for a note, and a name in that
  note is shown as words, never as a link or formatting.
- The composer has a formatting toolbar (bold, italic, strikethrough, code, code
  block, quote, list) with keys for each (⌘B, ⌘I, ⌘⇧X, ⌘E, ⌘⇧E, ⌘⇧9, ⌘⇧8;
  Ctrl elsewhere), a help card listing what talk's markdown draws, and the
  Enter / Shift+Enter hint. The toolbar is one Tab stop; the arrow keys move
  along it. *Aa* hides it, for this reader. ↑ in a thread's
  empty composer edits your last reply there, as it already did in a channel.
- Voice messages: a microphone button in each composer records up to five
  minutes (clock and level meter; the button again sends, Esc or × discards)
  and sends the recording as an ordinary file. Audio files whose first bytes
  are webm, ogg, m4a, mp3 or wav get an inline player (play/pause, scrubber,
  duration, 1×/1.5×/2×); video and SVG stay download-only. No format change.
- Read receipts, opt-in: off unless a reader turns them on; then "Seen by" under
  their newest message and in a message's controls, for the others who share.
  Stored in the talk as the additive `seen` map; turning them off removes them.
- Forward a message to another channel, with an optional comment; it shows as
  a card that goes back to the original. `#channel` in a message links to that
  channel, and `#` in the composer offers the channels.
- Reacting to, pinning, editing or deleting an old message no longer scrolls
  the channel to its end; posting still does.
