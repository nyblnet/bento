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
its sender picks (a file, or a pasted code). Password protection (`bento/enc`)
is not wired yet: a password-protected form is refused rather than opened
wrong.

## The model in a few lines

One format (`bento/form`, `src/model.ts`), two copies of it:

- The **owner file** holds the questions, the collection key pair and every
  response gathered so far. It opens into three tabs: Build, Preview, Results.
- The **form copy** (menu → "Save form for respondents…") is the same document
  without the private key, the responses and, unless the quiz gives instant
  feedback, the answer key. It opens straight into fill mode and cannot become
  an owner file again, because the private key is not in it.

A **response** is not a document. Submitting seals the answers to the form's
public key (ephemeral ECDH P-256, HKDF-SHA-256, AES-GCM-256; `src/seal.ts`) and
hands the respondent a small `.bento-response` file and the same thing as a
pasteable code. Only the owner file can open it. Importing one into Results
adds it to the owner file; the same response twice is a duplicate, and a
response sealed for another form is rejected.

Answers are keyed by question id and option id, never by label, so renaming or
reordering a question does not corrupt what was collected. Conditions ("show
this when…") are plain data, never code.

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
`scripts/test-form-*`: five run in node (model, logic, seal, results, i18n) and
one drives the built shell in a browser through the whole loop, from the owner
file to a form copy, a sealed response and back.

### Languages

The interface follows the reader, never the file: a form written in one
language opens with the reader's chrome, and what the author typed (titles,
questions, options) is shown as written. Every interface string goes through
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

The owner picks a language in the ⋯ menu; a form copy offers it in its header,
and changing it there keeps the answers typed so far. To find a string that
missed `t()`, set `bento-lang` to `x-pseudo` in localStorage and reload: every
translated string is then wrapped in ⟦ ⟧, and what is not wrapped stands out.
