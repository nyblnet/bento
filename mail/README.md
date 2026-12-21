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
```

## The model (`src/model.ts`)

The document is `bento/mail`, format version 1, in the plaintext `#bento-doc`
block like every Bento document.

| field | what it holds |
|---|---|
| `format`, `version`, `docId`, `title`, `created`, `modified` | the envelope every Bento document carries; `docId` is minted once and never regenerated |
| `accounts[]` | where mail comes from: `{ id, kind, name, address?, session?, color? }`, `kind` one of `local`, `jmap`, `graph`, `gmail`, `imap`. **Descriptors only** |
| `folders[]` | `{ id, name, role?, messages[] }`; `role` is one of `inbox`, `archive`, `sent`, `drafts`, `trash`, `spam`, at most one folder each |
| `folders[].messages[]` | `{ id, raw, sum, flags, labels, added }`. `raw` is the message's RFC 5322 source, untouched, as a binary string (char codes 0 to 255). `sum` is the summary a list needs without parsing `raw` again (from, to, subject, date, snippet, Message-ID, references, attachment count, whether it carries a calendar part) |
| `labels[]` | `{ id, name, color? }` |
| `calendars[]` | `{ id, name, color, tz, events[] }`; an event is an object with a string `id` for now |
| `rules[]`, `templates[]`, `signatures[]` | reserved lists |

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
- `src/store.ts`: `Store`, one undo step per `commit`, the unsaved flag. Undo
  snapshots share the message sources rather than copying them, and never move
  the file's identity.
- `src/chrome.ts`: the bar (mark, title, theme, Save) and the empty
  `<main id="m-main">` the views mount into. DOM APIs and `textContent` only.
- `src/i18n.ts`: the kernel's i18n engine with no catalogs yet; every interface
  string already goes through `t()`.
- `src/accounts.ts`: the Accounts sheet (add a JMAP account by session
  address and app token, sign in again, sync, remove) and the bar's sync
  status. `src/sync.ts`: read-only JMAP sync into the mail cache.
  `src/remote.ts`: shows synced mail in the open document's folders and keeps
  it out of every file (DECISIONS 2026-12-21).
- `src/send.ts`: Send through a JMAP account, with Undo send: the message
  waits in memory, never on the server, for the undo window; a failure goes
  back to Drafts (DECISIONS 2026-12-21, "sending is send-now").
- `src/sendlater.ts`: Send later, offered only when the account's server can
  hold mail (maxDelayedSend > 0); the server holds it (FUTURERELEASE), never
  the page or the file; its preset times are `src/latertime.ts` (pure, worked
  out again when picked). `src/scheduled.ts`: the Scheduled sidebar list (what
  the server holds, with Cancel send), through `src/sidelists.ts`, the hook
  for sidebar lists that are not folders (DECISIONS 2026-12-21, "send later
  is held by the server").
- `src/main.ts`: boot order (configure, capture the pristine shell, theme, read,
  parse), save wiring, and the `window.bento` scripting surface
  (`doc`, `store`, `save()`, `serialize()`, `loadDoc(json)`, `i18n`).

## Not yet on the platform checklist

Stated rather than implied (`docs/PLATFORM.md` section 10): no autosave, no
`bento/enc` password envelope (an encrypted file is refused, not opened), no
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
- **There is no outbox.** A queue of unsent mail needs its own design first.
- **Everything the app writes goes through `outgoing()`** (`src/outgoing.ts`).
  It removes credential fields from accounts, and stops if a token this page
  holds is anywhere in the text. It cannot see a token that is encoded (base64
  in a MIME part; message and draft exports check decoded parts, a document
  save does not) or split across two values. Scripts that read `bento.doc`
  directly are not covered.
