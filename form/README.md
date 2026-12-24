# bento/form

Forms and surveys where **one HTML file is the form, its builder and its
response collector**. No account, no server: the answers come back to the file
that asked.

## Status: in development. Not released.

**This directory is a construction site, not a product.** `bento/form` has no
release and nothing published on [bento.page](https://bento.page). A file you
build from this source is an unsigned local build, and the document format is
still settling.

This first slice has no network code at all: no update check and no live
session. A form never phones home, and a response travels by whatever channel
its sender picks (a file, or a pasted code).

An **owner file can carry a password** (`bento/enc`, docs/PLATFORM.md §4):
"Set password…" in the menu, and from the next save the file is an encrypted
envelope that opens at a password gate. The password is held in memory only, a
lost one cannot be recovered by anyone, and while one is set the browser keeps
no recovery snapshot of the form. The **form copy is never encrypted** and
never carries the password: the people answering have to be able to open it.
"Duplicate as new form…" is another owner file and is written under the same
password. The first response to arrive suggests setting one, once.

## The model in a few lines

One format (`bento/form`, `src/model.ts`), three copies of it:

- The **owner file** holds the questions, the collection key pair and every
  response gathered so far. It opens into three tabs: Build, Preview, Results.
  Preview shows the form at Desktop, Tablet (768px) or Mobile (390px) size,
  light or dark (`src/devicepreview.ts`).
- The **form copy** (Send → "Save form copy…", or menu → "Save form for respondents…") is the same document
  without the private key, the responses and, unless the quiz gives instant
  feedback, the answer key. It opens straight into fill mode and cannot become
  an owner file again, because the private key is not in it. Its foot shows the
  key fingerprint that the Send sheet tells the owner to share, so the people
  answering can check the form is theirs.
- The **collector** (menu → "Save collector for one shared device…") is a form
  copy for one device and many people: answer, Submit, "Next person". Each
  response is kept only as its sealed envelope, in the file and in the
  browser's recovery store, so the device cannot read what it collected. There
  are no drafts, and nothing typed is stored unsealed. It has its own `docId`
  (`collects` names the form), so it never shares a recovery snapshot or a
  remembered file with the owner file. The owner imports the collector file
  itself or the responses file it saves. Several windows can have one collector
  open: before writing, a collector reads its file and the browser's copy and
  keeps everything from both sides, under a lock the windows share. It never
  writes over a file that is not the same collector, cannot be read, or would
  not all fit, and it reads a file back before it counts as saved. **What no
  lock here can close:** another device using the same file (a synced folder),
  an older build open in another window, a program that ignores the lock, or
  a browser without Web Locks can still write between the read and the write.
  A response lost that way is noticed only if a window that still holds it is
  open and somebody comes back to it or saves. So give each device its own
  collector, and collect from each.
  **A save that never finishes keeps the lock until its window closes.** Nothing
  steals the lock or writes without it, because that save could still land.
  Another window waits up to 8 seconds, writes nothing, and says "Not saved
  yet". The response is then sealed, in that window only. "Try again" never
  seals it twice, "Save responses…" downloads a file the owner file can import,
  and the next person can start only once the response is kept or somebody has
  checked that file. The warning and the question on closing stay until the
  response is kept: if that window is closed or crashes first, only a
  downloaded file still has it. A window whose own save passes 8 seconds says
  so too, and cancels nothing. The 8 seconds come from saves measured on local
  storage (up to 1.6), not on network or cloud drives. **In a browser without
  Web Locks none of this applies: use one window only.** This protects what was already
  collected. It cannot protect against somebody who alters the collector file
  or watches a person typing.

A **response** is not a document. Submitting seals the answers to the form's
public key (ephemeral ECDH P-256, HKDF-SHA-256, AES-GCM-256; `src/seal.ts`) and
hands the respondent a small `.bento-response` file and the same thing as a
pasteable code. Only the owner file can open it. Importing one into Results
adds it to the owner file; the same response twice is a duplicate, and a
response sealed for another form is rejected. Results reads them as a summary
with a chart per question and a responses-per-day timeline, as a table, or one
at a time (Individual), narrowed by a filter (dates, one answer, test responses)
that the CSV and bento/dash exports follow and that is never saved; printing
Results gives a clean summary, or a single response. **Present results**
(`src/present.ts`) shows the summary to a room, one question per slide with
its chart drawn large, and takes response codes pasted or dropped while it is
on screen, so a tally can grow live at an event; test responses never appear,
and email and phone answers are counted but never shown to the room.

Answers are keyed by question id and option id, never by label, so renaming or
reordering a question does not corrupt what was collected. Conditions ("show
this when…") are plain data, never code. So is branching: after a page, its
jump rules ("if this answer, go to that page or Submit") and its default
destination choose where the respondent goes, only ever forward, and the
pages skipped are not asked, validated or kept. Endings replace the
confirmation message with the first one whose condition holds.
Calculations (a score, a price, a personality type) are plain data too: each
option, yes/no answer or number adds a number to a named variable, conditions
and endings can test it ("show this ending when the score is more than 7"),
`{{var:<id>}}` shows it after Submit, and it is a column of its own in the
results, the CSV and the bento/dash hand-off. No expressions, no code.

A label, a help text, a text block or the confirmation message can **recall**
an earlier answer with a token `{{<question id>}}` (`src/recall.ts`): the file
keeps the token, fill mode shows the answer, as text. A **hidden field** shows
nothing; its value comes from the link the form copy was opened with, as
`form.html#<name>=<value>&…`. The same ending can **prefill** visible
questions. The file only reads that ending and never writes it, and a hidden
field is not a secret: whoever holds the link can read or change it.

The responses leave as CSV or as a typed hand-off to bento/dash
(`src/dashdoc.ts`): a complete `bento/dash` document with one dataset, a row
per counted response and a typed column per question. form/ does not import
dash/, so that shape is written by hand and `scripts/test-form-dashdoc.ts`
holds it to dash's own reader and validator.

**How a form looks** is part of the form (`theme`, `src/theme.ts`): an accent,
a background, a font, corners and a header style, carried by every copy and
left out of the revision. Only `#rrggbb` colours and the module's own words
reach CSS, and a colour the text cannot be read on is not used. A form can
also open **one question at a time** (`settings.oneAtATime`); the respondent
can switch between that and whole pages, and the answers, checks and seal are
the same either way. The builder's **Design** panel (`src/design.ts`) sets
both, with a contrast verdict beside each colour (`src/themecheck.ts`) and a
live preview card.

The client half of **collecting online** exists and is not wired in:
`src/box.ts` posts a sealed response to a write-only box on the relay and lets
the owner file read it back, and `src/outbox.ts` keeps sealed responses that
are waiting to be sent. Nothing in the app imports either, so the paragraph
above about having no network code still holds for every build. The relay has
no such route yet; the wire it is to be built to is written out at the top of
`src/box.ts`, and the client is proven against a mock of it
(`scripts/lib/mock-mailbox.mjs`, by `scripts/test-form-box.ts`).

## Run it

```sh
cd form
npm install
npm run dev
npm run build:single   # a local build; not a release
```

## Working here

`form/` is this app's ownership zone. Read `AGENTS.md`, `docs/PLATFORM.md` and
`docs/PARALLEL-WORK.md` first; `kernel/` is a separate, serialized zone.
`src/contract.ts` names the seams between the modules. The rigs are
`scripts/test-form-*`: seven run in node (model, logic, seal, results, dashdoc,
box, i18n) and two drive the built shell in a browser: the whole loop, from the
owner file to a form copy, a sealed response and back, and the password gate.

### Languages

The interface follows the reader, never the file: a form written in one
language opens with the reader's chrome, and what the author typed (titles,
questions, options) is shown as written.

A form can also be written in **several content languages** (`languages` and
`tr` in `src/model.ts`, rule 8; resolution in `src/lang.ts`). The owner adds
them in ⋯ → "Translate…", a side-by-side grid of every string the form shows,
with "Copy for translation" and "Paste translation…" as JSON for a translator
or an AI. A form copy's header then lists the form's languages instead of the
chrome's: the default is the reader's browser language when the form has it,
switching changes the questions and, where a catalog exists, the chrome, and a
string with no translation shows its base text. Answers stay keyed by id, so
responses in every language are summarised together; each records the
language it was given in, which the results and the exports show. Every interface string goes through
`t()` with the English sentence as its key. The translations are the
per-locale files in `src/i18n/`; what ships is `src/i18n/packed.ts`, generated
from them. The list of languages is `LOCALES` in
`scripts/build-form-i18n.mjs` and nowhere else.

A new or changed interface string needs its translation in **every** file in
`src/i18n/` in the same change, then:

```sh
node scripts/build-form-i18n.mjs   # repack; names any string a catalog lacks
node scripts/test-form-i18n.ts     # the gate CI runs
```

The owner picks a language in the ⋯ menu; a form copy or a collector offers it
in its header, and changing it there keeps the answers typed so far (on a
collector in memory only, never in storage). To find a string that
missed `t()`, set `bento-lang` to `x-pseudo` in localStorage and reload: every
translated string is then wrapped in ⟦ ⟧, and what is not wrapped stands out.
