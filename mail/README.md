# bento/mail

A mail and calendar client where **one HTML file is the whole mailbox**: the
messages, the folders and labels that organise them, the calendars beside them,
the reader, and the editor. Same bargain as the rest of bento: local first, no
account with us, no server of ours, no sidecar folder.

## Status: a scaffold. Not released.

**This directory is a construction site, not a product.** What is here is the
platform floor: the document format, the load contract, the store, self-save,
and an empty chrome for the views to be built into. There is no release, no
version on [bento.page](https://bento.page), and no entry in the release
registry (`scripts/apps.mjs`). A file built from this source is an unsigned
local build: its shell looks for updates at `bento.page/releases/mail/`, where
nothing is published. The document format may still change in ways that do not
migrate.

## Run it

```sh
cd mail
npm install
npm run dev
npm run build:single   # dist-single/Bento_Mail.bento.html; a local build, not a release
```

Checks, from the repository root:

```sh
node scripts/shell-gate.mjs mail/dist-single/Bento_Mail.bento.html   # the splice contract
node scripts/test-mail-model.ts                                      # the load contract, repair, the store
node scripts/check.mjs --affected                                    # what a change is checked with
node mail/scripts/measure-size.ts                                    # sizes and times of large mailboxes; not a check (docs/mail-large-mailboxes.md)
```

## The model (`src/model.ts`)

The document is `bento/mail`, format version 1, in the plaintext `#bento-doc`
block like every Bento document.

| field | what it holds |
|---|---|
| `format`, `version`, `docId`, `title`, `created`, `modified` | the envelope every Bento document carries; `docId` is minted once and never regenerated |
| `accounts[]` | where mail comes from: `{ id, kind, name, address?, session?, color? }`, `kind` one of `local`, `jmap`, `graph`, `gmail`, `imap`. **Descriptors only** |
| `folders[]` | `{ id, name, role?, messages[] }`; `role` is one of `inbox`, `archive`, `sent`, `drafts`, `trash`, `spam`, at most one folder each |
| `folders[].messages[]` | `{ id, raw, sum, flags, labels, added }`. `raw` is the message's RFC 5322 source, untouched, as a binary string (char codes 0 to 255). `sum` is the summary a list needs without parsing `raw` again (from, to, subject, date, snippet, Message-ID, references, attachment count, whether it carries a calendar part, and `gthr`, Gmail's thread id, on mail from a Google Takeout import) |
| `folders[].messages[].snooze`, `.remind`, `.later`, `.back` | optional, written by `src/snooze.ts` on every message of a conversation: `snooze` and `remind` are `{ wall, tz, set }` (a wall time `YYYY-MM-DDTHH:MM`, the IANA zone it was picked in, the instant it was set); `later` is `{ set }`; `back` is `{ why, at }`, the marker on a conversation that came back by itself. Read from messages outside Trash and Spam. Malformed ones are dropped and reported; an older build keeps them as unknown fields |
| `labels[]` | `{ id, name, color? }` |
| `calendars[]` | `{ id, name, color, tz, events[] }`; an event is an object with a string `id` for now |
| `rules[]` | `{ id, match: { from?, query? }, action: { split?, label?, folder?, screen? } }`: how mail is sorted, kept in the file so it travels with it (`src/rules.ts`). A rule whose match has a condition this build does not know is kept and never applied |
| `splits[]` | optional. The inbox splits the person made, `{ id, name }`; `people`, `news` and `receipts` are built in and not stored (their names on screen come from i18n) |
| `screening` | optional. `{ on, since }`: screening new senders is off unless this says on; mail that entered the file before `since` is from senders already let in |
| `templates[]` | snippets: `{ id, name, shortcut?, subject?, body, to?, cc? }`, plain text with variables (`{first_name}`, `{last_name}`, `{name}`, `{email}`, `{my_name}`, `{my_email}`, `{date}`, `{weekday}`, `{cursor}`); typed as `;shortcut` in the composer |
| `signatures[]` | `{ id, name, body, from?, default? }`: `from` is the address it is for (absent: any), `default` the one chosen for that address (at most one each) |
| `threads[]` | optional, absent until the first one: `{ key, note?, subject?, merge? }`, what a person added to a conversation (a private note, a subject of their own, keys of conversations merged into it). Keyed by Message-ID, never by a computed thread id (`src/annotations.ts`). Never changes a message |
| `views[]` | saved searches, `{ id, name, query }`. Optional: a file that never saved one has no `views` key, and keeps none |
| `workHours` | optional: the owner's working hours, `{ tz, days: { mon: [["09:00", "17:00"]], … } }`; `tz` `''` reads in the viewer's zone. Repaired on load (unknown zone, bad or overlapping ranges), unknown keys kept |
| `mutes[]` | muted conversations: `{ key, subject?, at? }`, `key` the conversation's root Message-ID. New mail that joins one by reference is filed in Archive (`src/mute.ts`) |
| `blocks[]` | blocked senders: `{ address, at? }`, lower case. Mail from that exact address is filed in Spam; display names are never matched |
| `nudges` | optional: `{ dismissed: [key, ...] }`, the follow-up nudges dismissed, by the conversation's root Message-ID (`src/nudges.ts`) |

Three rules the format is built on:

- **No credential rides in a file.** A mailbox file is copied, attached and
  backed up like any other document. An account is an allowlist of descriptor
  keys; on load every other key on an account is dropped and reported, whatever
  it is called.
- **An unreadable file is never replaced by an empty mailbox.** `parseDoc`
  returns a tagged result. Only an absent or empty block starts a new document;
  malformed JSON, another app's document and a mailbox written by a newer
  bento/mail are refused, on screen, with nothing changed.
- **Formats are additive.** Unknown fields are preserved, at the top level and
  on folders, messages, labels, calendars and events. What can be repaired from
  the bytes alone is repaired deterministically (the same file gives the same
  ids to every reader), and every repair is reported.

## The pieces

- `src/model.ts`: the format, `emptyDoc()`, `parseDoc()`. Pure, no DOM.
- `src/rules.ts`: the rules engine. Which split a message is in, whether it
  waits as a new sender, and what a rule files or labels on import. Pure, no DOM.
- `src/screener.ts`: the split tabs over the inbox (a WAI-ARIA tablist: one
  Tab stop, ←/→ and Home/End between tabs; `{` and `}` change split from
  anywhere in the mail view; Tab is never taken), the New senders cards and
  lists, and the dialogs that turn decisions into rules.
- `src/store.ts`: `Store`, one undo step per `commit`, the unsaved flag. Undo
  snapshots share the message sources rather than copying them, and never move
  the file's identity.
- `src/chrome.ts`: the bar (mark, title, theme, Save) and the empty
  `<main id="m-main">` the views mount into. DOM APIs and `textContent` only.
- `src/keyseq.ts`, `src/goto.ts`, `src/picker.ts`: two-key sequences (`g` then
  `i`), the hint while one is half typed, mail's go-to commands, and the
  type-to-filter label and folder pickers.
- `src/richtext.ts` and `src/compose-format.ts`: formatted writing. The
  allowlist a paste or a draft is read through (in a detached document, so
  nothing in it loads), and the plain-text and HTML parts made from it.
- `src/meetings.ts` / `src/meetings-ui.ts`: join links (a service is named only
  for its own host), the next meeting in the bar, Shift+J, and reminders
  (viewer preference, page timers only). Joining always asks first.
- `src/files.ts`, `src/files-view.ts`: the Files view, every attachment in
  the mailbox (not Trash or Spam). Derived from the sources in memory, read
  lazily in slices, never stored.
- `src/saved-search.ts`, `src/saved-search-ui.ts`: saved searches
  (`doc.views`), shown under Searches in the sidebar with their unread count.
- `src/textfield.ts`: the composer's text as plain text with a caret, over the
  formatted body or the plain one. Snippets, signatures and Insert
  availability write through it, so ⌘Z takes each back in either.
- `src/snippets.ts`: the pure rules of snippets and signatures (search,
  variables, which signature a From address gets and where it goes);
  `src/snippets-ui.ts`: the `;` search in the composer, the signature menu, and
  the "Snippets and signatures" sheet.
- `src/i18n.ts`: the kernel's i18n engine with no catalogs yet; every interface
  string already goes through `t()`.
- `src/ctxmenu.ts`, `src/mailctx.ts`, `src/calctx.ts`: the right-click menus
  (also a long press and Shift+F10), ported from slides. A menu names what it
  acts on and runs the view's commands by id, aimed at that item.
- `src/tips.ts`: toolbar tooltips with each button's key, and the keyboard tip
  shown when the mouse does something a key does (Preferences can turn it off).
- `src/accounts.ts`: the Accounts sheet (add a JMAP account by session
  address and app token, sign in again, sync, remove) and the bar's sync
  status. `src/sync.ts`: read-only JMAP sync into the mail cache.
  `src/remote.ts`: shows synced mail in the open document's folders and keeps
  it out of every file (DECISIONS 2026-12-21).
- `src/send.ts`: Send through a JMAP account, with Undo send: the message
  waits in memory, never on the server, for the undo window; a failure goes
  back to Drafts (DECISIONS 2026-12-21, "sending is send-now"). An
  invitation's answer (`src/invite.ts`) uses the same hold when an account
  sends as the address invited, and is a reply draft otherwise.
- `src/sendlater.ts`: Send later, offered only when the account's server can
  hold mail (maxDelayedSend > 0); the server holds it (FUTURERELEASE), never
  the page or the file; its preset times are `src/latertime.ts` (pure, worked
  out again when picked). `src/scheduled.ts`: the Scheduled sidebar list (what
  the server holds, with Cancel send), through `src/sidelists.ts`, the hook
  for sidebar lists that are not folders (DECISIONS 2026-12-21, "send later
  is held by the server").
- `src/snooze.ts`: snooze, remind me if no reply, Reply later: the natural-language
  time parser ("tomorrow 9am", "in 3 days", "dec 24") in the viewer's zone, the
  presets, and when a conversation comes back. Pure. `src/mail-snooze.ts` is its
  picker, markers and keys (`h`, `b`, `l`).
- `src/answer.ts`: Answer Reply later (`Shift+L`), every Reply later conversation
  on one screen with a reply box each; its rules are in `src/answer-core.ts`
  (pure), and a draft from it or the composer is kept by `src/drafts.ts`.
- `src/annotations.ts`: which conversation a note, a renamed subject or a hand merge belongs to, from Message-IDs alone; `src/mail-notes.ts` is the mail view's side of it (the note field, the rename dialog, the merge picker, `w`, `⇧T`, `⇧M`).
- `src/main.ts`: boot order (configure, capture the pristine shell, theme, read,
  parse), save wiring, and the `window.bento` scripting surface
  (`doc`, `store`, `save()`, `serialize()`, `loadDoc(json)`, `i18n`).

- `src/quotes.ts`: trimmed content. Finds the quoted history and signature at
  the end of a plain-text message (nine languages' attributions, Outlook's
  header blocks, phone footers) and names the HTML elements the common clients
  wrap a quote in. Pure; the reader folds what it finds behind "•••" (key `.`),
  and the sanitizer wraps HTML quotes in a `<details>` that works with no
  script in the frame. Only the drawing changes, never the stored bytes.
  Conservative: only the end folds, never an inline answer, a forward's
  content or the only content, never fewer than three lines.

- `src/handover.ts`: some conversations as a NEW mailbox (`handover()`): their
  messages byte for byte, the labels they use, a fresh docId, no account but
  the local one, calendars and rules/templates/signatures only when asked.
  Pure, no DOM. `src/handover-ui.ts` is "Save as new mailbox…" (conversation
  More menu, the list's save button, the File menu) and Print (⌘P), with
  `src/print-text.ts` reading an HTML body as plain text for paper.

## Not yet on the platform checklist

Stated rather than implied (`docs/PLATFORM.md` section 10): no version
history (crash recovery keeps one copy; see below), no identity-sealed
documents (refused, not opened), no
collaboration, no signed-update check wired into the chrome, no translated
catalogs, and no starter content beyond the empty mailbox.

## What is stored on the device

- **Sign-ins** are kept on the device, and the app never puts one in the
  file. The check on what is written (below) has limits, so this is not a
  promise that a saved file cannot contain a token. On `file://` they are in memory only. On
  https they are encrypted in IndexedDB, under a key that cannot be exported.
  Script running on that origin can still ask for them to be decrypted.
- **The mail cache** is in memory only on `file://` and opaque origins. **On
  https, the cache of a document without a password is plain text in
  IndexedDB.** The device's own disk encryption is its only protection. A
  password-protected document's cache is in memory only. `sealDocument()`
  clears what was stored and must finish before anything says the document is
  protected. After that, only the document's id is kept, as a marker.
- **Crash recovery** (`src/safekeep.ts`): after edits, one copy of the
  mailbox is kept in this browser's IndexedDB under its docId, made by
  `outgoing()` like any save. Reopening the file offers it back (Restore /
  Discard) once it passes `src/recoverygate.ts`. Copies are paced by what the
  last one cost (at most a twentieth of the time), so a large mailbox is not
  frozen every few messages. Chromium stores no value over about 130 MB, so a
  mailbox larger than that has no copy. A password-protected mailbox keeps no
  copy: protecting or opening one deletes what an earlier session left, and
  after Remove password none is written until the plain file is saved. No
  version timeline: twenty copies of a large mailbox cost more than they give.
- **Password** (File ▸ Set password…): the saved file's block is a `bento/enc`
  envelope, opened behind a password gate. Turning it on waits for the mail
  cache's clear and reports one that fails instead of setting it. The password
  is held in memory for the session only.
- **There is no outbox.** A queue of unsent mail needs its own design first.
- **Everything the app writes goes through `outgoing()`** (`src/outgoing.ts`).
  It removes credential fields from accounts, and stops if a token this page
  holds is anywhere in the text. It cannot see a token that is encoded (base64
  in a MIME part; message and draft exports check decoded parts, a document
  save does not) or split across two values. Scripts that read `bento.doc`
  directly are not covered.
