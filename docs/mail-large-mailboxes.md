# bento/mail: a year of mail in one file

Design, 2026-12-21. **Proposed, needs the maintainer.** Nothing here is built,
and this change does not touch the format or `mail/src`. It exists so the
decision about large mailboxes is made once, on measurements, before the first
release of bento/mail fixes the format. The numbers come from
`mail/scripts/measure-size.ts`, which anyone can re-run.

## The question

A mailbox file holds every message as its RFC 5322 source, untouched, in the
`#bento-doc` JSON (`folders[].messages[].raw`, a binary string). That is right
for a few hundred messages. Is it right for a year of mail, and if not, what
replaces it without breaking the platform's promises: one file, no sidecar
(PLATFORM.md section 1), formats additive and an older build never losing data
(section 3), a password that seals everything (section 4), and every write
checked by `outgoing()` (DECISIONS, 2026-11-30, "what is written out")?

## The short answer

- **Today's format cannot hold a year of mail at all.** The save builds the
  document text, then the whole file, as one JavaScript string, and V8 (so
  Chromium) caps a string at 2^29 - 24 characters, about 512 MiB. With an
  ordinary mix of mail (the stated mix below, 76 KB per message on
  average), `JSON.stringify` of the document fails with
  `RangeError: Invalid string length` somewhere near **6,600 messages**. At
  10,000 the save fails; nothing is written. A password makes it worse (the
  envelope is base64, x1.33): about 5,000 messages.
- **Compressing each source (option A) does not fix it.** 85% of the bytes
  are attachments that are already compressed; deflating the base64 they
  travel in and writing the result as base86 gives back only 30%. The limit
  moves from about 6,600 messages to about 7,700.
- **Taking attachments out of the document (option B) does.** Decoded to
  bytes, named by their SHA-256 and kept once each in their own data blocks,
  they cost x1.25 instead of x1.37, and repeats (the same file forwarded, the
  copy in Sent, a newsletter's logo) are stored once: 24% of attachment bytes
  in this mix. With the message skeletons in blocks of 500 as well
  ("shelves"), `#bento-doc` holds only what the list needs: **0.46 MB per
  1,000 messages**, parsed in about 1 ms per 1,000. A 50,000-message file is
  2.4 GB, and Chromium parses a 2.5 GB file of such blocks in 17 seconds,
  after the app has already mounted.
- **It needs a format version bump**, and that is what keeps old builds safe:
  every option that takes `raw` off a message makes today's `parseDoc` drop
  that message ("dropped, no source"; measured: it keeps 0 of 1,000). A v1
  build refuses a v2 file on screen and changes nothing, which the load
  contract allows. Mail that fits inline stays version 1.
- **It needs kernel changes** (listed at the end): a save that writes the file
  in parts instead of one string, blocks managed by id prefix, sealed blocks
  under a password, and a pristine shell that does not copy them.

## The measurements

`node mail/scripts/measure-size.ts --browser --browser-max 100` (node
v22.23.5, 4 cores, 15 GB, Linux; seed 1; one run, wall clock). The script
builds real sources, summarizes each with the app's own `mime.ts summarize()`,
and runs the app's own `outgoing('doc')` and `model.ts parseDoc` where the
column says so.

**The mix** (stated in the script as `GEN`, so it can be argued with): 58%
person-to-person text (0.4 to 6 KB of words, 3 to 6 `Received` lines, a DKIM
signature); 30% HTML newsletters from 40 senders (quoted-printable, 15 to
70 KB from the sender's own template, tracking links with random tokens; half
of the senders add an inline logo, the same bytes in every message); 12% with
1 to 3 base64 attachments, log-normal size, median 90 KB, mean about 185 KB,
3 KB to 12 MB, 20% of them an exact repeat of an earlier one. Attachment bytes
are random: the worst case for compression, and close to JPEG, PDF and Office
files, which are compressed already. The mean comes out at 76 KB per message.

**The variants.** *today*: the format as it is. *rawz*: each source deflated
(`CompressionStream('deflate-raw')`) and written as base86 in a field `rawz`
in `#bento-doc`. *whole*: today's document text deflated as one body.
*blobs*: every base64 part of 2 KB or more cut out of the source, decoded,
named by SHA-256, stored once in its own `application/bento+json` block as
base86; the message keeps its skeleton, deflated, in `#bento-doc`, plus where
each part was cut. *shelves*: as blobs, and the skeletons move to blocks of
500 messages too; `#bento-doc` keeps summaries, flags, labels and a pointer.

| messages | variant | #bento-doc | blob blocks | file | save | open | heap after open | notes |
|---:|---|---:|---:|---:|---|---|---:|---|
| 1,000 | today (raw in #bento-doc) | 77 | - | 77 | 325 | 129 | 115 |  |
| 1,000 | rawz (deflate-raw + b86 per message, in #bento-doc) | 66 | - | 66 | 253 | 101 (JSON.parse) | 132 | deflate 4,706 ms once; 70.3% of raw; open a message +1.80 ms |
| 1,000 | whole (one deflated body) | 65 | - | 65 | 4,346 | 1,285 | all of today, plus the body | every open inflates and parses everything |
| 1,000 | blobs (deflated skeleton in #bento-doc; parts as binary, deduped, own blocks) | 6.11 | 48 | 54 | 14 | 3.7 (JSON.parse of #bento-doc) | 6.46 | ingest 1,906 ms once; 390 parts cut, 231 distinct (16% of their bytes saved by storing repeats once); 0 kept inline; restore a message with parts 2.47 ms |
| 1,000 | shelves (as blobs, and the skeletons in blocks of 500 messages) | 0.46 | 54 | 54 | 4.1 | 1.2 (JSON.parse of #bento-doc) | 1.18 | 2 shelf blocks; open a message with parts, cold (parse its shelf, inflate, restore) 3.7 ms |
| 10,000 | today (raw in #bento-doc) | ≥ 749 (raw alone) | - | - | fails (RangeError: Invalid string length) | n/a (nothing could be written) | n/a |  |
| 10,000 | rawz (deflate-raw + b86 per message, in #bento-doc) | ≥ 658 (rawz alone) | - | - | fails (not attempted: the rawz text alone is 658 MB, over the string limit) | n/a | n/a | deflate 39,771 ms once; 70.3% of raw; open a message +1.45 ms |
| 10,000 | whole (one deflated body) | - | - | - | fails (RangeError: Invalid string length) | n/a | n/a | needs today's text as one string first |
| 10,000 | blobs (deflated skeleton in #bento-doc; parts as binary, deduped, own blocks) | 62 | 437 | 499 | 162 | 106 (JSON.parse of #bento-doc) | 66 | ingest 17,075 ms once; 3967 parts cut, 2009 distinct (24% of their bytes saved by storing repeats once); 0 kept inline; restore a message with parts 2.77 ms |
| 10,000 | shelves (as blobs, and the skeletons in blocks of 500 messages) | 4.65 | 495 | 499 | 59 | 14 (JSON.parse of #bento-doc) | 12 | 20 shelf blocks; open a message with parts, cold (parse its shelf, inflate, restore) 4.4 ms |
| 50,000 | today (raw in #bento-doc) | ≥ 3728 (raw alone) | - | - | fails (RangeError: Invalid string length) | n/a (nothing could be written) | n/a |  |
| 50,000 | rawz (deflate-raw + b86 per message, in #bento-doc) | ≥ 3268 (rawz alone) | - | - | fails (not attempted: the rawz text alone is 3268 MB, over the string limit) | n/a | n/a | deflate 214,324 ms once; 70.1% of raw; open a message +1.93 ms |
| 50,000 | whole (one deflated body) | - | - | - | fails (RangeError: Invalid string length) | n/a | n/a | needs today's text as one string first |
| 50,000 | blobs (deflated skeleton in #bento-doc; parts as binary, deduped, own blocks) | 313 | 2165 | 2478 | 1,273 | 1,120 (JSON.parse of #bento-doc) | 331 | ingest 103,243 ms once; 19807 parts cut, 9799 distinct (24% of their bytes saved by storing repeats once); 0 kept inline; restore a message with parts 2.79 ms |
| 50,000 | shelves (as blobs, and the skeletons in blocks of 500 messages) | 23 | 2456 | 2479 | 365 | 149 (JSON.parse of #bento-doc) | 60 | 100 shelf blocks; open a message with parts, cold (parse its shelf, inflate, restore) 6.5 ms |

What the columns mean. *save*: `outgoing('doc')` + `JSON.stringify` + the
kernel's `<` escape, for `#bento-doc` (the blocks are strings already made at
ingest; writing them is the file write). *open*: `parseDoc` for today,
`JSON.parse` of `#bento-doc` otherwise (a v2 parseDoc would add its checks,
which are linear in the same text). *heap after open*: heap and external
growth after a forced GC, against the document already held in memory (for
blobs and shelves, without the blocks, which stay DOM text until read). For
shelves, *blob blocks* counts the shelf blocks too. A
"fails" cell was attempted and failed, except where it says "not attempted"
and why. Sizes are MiB.

Opening the files in headless Chromium (a bare page, not the mail app):

- 1,000 messages, today in Chromium: 77 MB file; DOMContentLoaded 865 ms; read + JSON.parse #bento-doc 148 ms (1000 messages); JS heap 159 MB
- 1,000 messages, blobs in Chromium: 54 MB file; DOMContentLoaded 417 ms; read + JSON.parse #bento-doc 13 ms (1000 messages); read the largest blob block 6.1 ms; JS heap 28 MB
- 10,000 messages, blobs in Chromium: not attempted, a 499 MB file (over --browser-max 100 MB)
- 50,000 messages, blobs in Chromium: not attempted, a 2478 MB file (over --browser-max 100 MB)

The HTML parser on its own, with nothing but 1 MB data blocks
(`--html-probe`, run alone so the generator's memory does not crowd the
browser):

| data blocks | blocks | Chromium |
|---:|---:|---|
| 100 MB | 100 blocks | DOMContentLoaded 914 ms; JS heap 9.54 MB |
| 500 MB | 500 blocks | DOMContentLoaded 3,958 ms; JS heap 9.54 MB |
| 1,000 MB | 1000 blocks | DOMContentLoaded 7,782 ms; JS heap 9.54 MB |
| 2,500 MB | 2500 blocks | DOMContentLoaded 16,798 ms; JS heap 9.54 MB |

(`node mail/scripts/measure-size.ts --html-probe 100,500,1000,2500`. The
renderer survived every size, and the JS heap did not grow: block text is
not on the JS heap until a script reads it.)

Earlier runs that opened the 10,000- and 50,000-message files from inside the
measuring process (which then held 4 to 10 GB itself) lost the browser at
10,000, and at 50,000 the machine killed a process for memory. Run alone, as
above, Chromium opened 2.5 GB. Whether a phone does is not measured here.

## What the numbers say

1. **The ceiling is a string, not a disk.** Every way of writing today's
   format makes one string of the document, then one of the file
   (`serializeBody` in kernel `save.ts`: `'<!DOCTYPE html>\n' +
   outerHTML`). Above about 512 MiB both fail. So does the conflict check on
   save, which reads the whole file back with `file.text()`. Any design that
   goes past a few thousand messages must stop making the file one string,
   whatever it does with the mail.
2. **Attachments are the size, and they do not compress.** 85% of the raw
   bytes are base64 parts. Deflate takes base64 of random bytes back to about
   0.76 of itself, base86 puts back x1.25: 0.95. Text and HTML compress well
   (the skeletons are 6 KB a message, from 76), but they were never the
   problem.
3. **Dedup is real but modest**: 24% of attachment bytes at 10,000 and 50,000
   messages in this mix (16% at 1,000, where fewer repeats have happened).
   Real mailboxes repeat more (signature images, the same PDF in a thread);
   this is a floor, not a promise.
4. **Opening must not parse the mail.** The list needs summaries. Today, and
   with rawz, an open parses every source (129 ms per 1,000 messages in node,
   148 ms in Chromium, and the heap holds them all: 159 MB for a 77 MB file).
   With shelves an open parses 0.46 MB per 1,000 messages, and a message's
   source is rebuilt when it is opened, in about 4 ms cold.
5. **Placement matters more than size for the first paint.** Chromium reaches
   DOMContentLoaded at about 7 s per GB of data blocks. The app mounts from
   the compressed payload scripts before DOMContentLoaded (PLATFORM section
   1), so blocks written AFTER the payloads cost the first paint nothing: the
   list draws from `#bento-doc`, and only opening an attachment, or a save,
   waits for the parser to reach the blocks.

## The options

### A. Compressed sources inside `#bento-doc`

Each message carries `rawz` (deflate-raw, base86) instead of `raw`.

- Saves 30% (measured 70.3% of raw; 66 MB against today's 77 MB per 1,000
  messages). Moves the ceiling from about 6,600 to about 7,700 messages.
  Every open still parses every byte.
- **An older build loses every message.** Today's `parseDoc` drops a message
  with no `raw` and reports "dropped, no source". Run for real on a rawz file
  it keeps 0 of 1,000 messages and opens a mailbox with no mail in it, and
  the first save would write that over the file. So A needs a version bump
  like B does, and buys much less for it.
- Keeping `raw` beside `rawz` for old builds makes the file bigger, not
  smaller.
- `whole` (one deflated body, a `bento/z` envelope around the JSON) is
  smaller still at 1,000 (65 MB), but a save took 4.3 s and an open 1.3 s,
  both linear, and it must first make today's text as one string, so it fails
  at the same 6,600 messages. An older build would refuse it (another format),
  which is safe, and slow.

**Rejected.**

### B. Blobs and shelves in data blocks of the file

Attachments leave the source as bytes, named by hash, each in a block
`<script type="application/bento+json" id="bento-blob-<id>">"<base86>"</script>`;
message skeletons go in shelf blocks of 500; `#bento-doc` keeps summaries.

- It is still one file. The blocks are plaintext data blocks of a type every
  host already accepts (`application/bento+json` is in gate 1's `DATA_TYPES`,
  and bento/home's write-back already carries extra blocks of that type,
  `home/web/src/writeback.ts` `CARRIED`), so no host has to learn a new type
  first, which a new type would require (PLATFORM section 1). base86 never
  contains `<`, `"` or `\`, so a block needs no escaping and is valid JSON.
- Measured: 54 / 499 / 2,478 MB for 1,000 / 10,000 / 50,000 messages, against
  77 MB / impossible / impossible today. `#bento-doc` 0.46 / 4.6 / 23 MB.
- A source is rebuilt byte for byte: a part is cut only if re-encoding its
  bytes the way the restore does (76 columns, CRLF) gives back exactly the
  text that was cut; anything else stays inline. The script checks every
  restore against the original. Real mail encodes base64 in more ways than
  the generator does; the share that cuts cleanly must be measured on a real
  corpus before it is promised.
- Blocks are immutable and content-named, so undo snapshots and saves share
  them, and a save rewrites only `#bento-doc` and the shelves that changed
  (a shelf is rewritten when a message in it is deleted or added; flags and
  labels live in `#bento-doc`).

**Recommended.** Details below.

### C. Split archive files, or a sidecar

A folder beside the file, or a second file the first one points at, is what
README.md rules out ("no sidecar folder") and PLATFORM section 1 forbids: a
file that needs another file to show its mail is not self-contained, and the
person who copies, attaches or backs up the one file loses the mail without
being told. **Rejected.**

What is allowed, and useful beside B, is **two whole mailboxes**: "Move mail
before 2026 to a new mailbox file" writes a complete, self-contained second
mailbox (its own `docId`, as "Save as new mailbox" in #1241 does) and removes
the moved mail from this one only once the new file is written and read back.
Neither file points at the other. That is a person's choice, not a storage
mechanism, so it is not part of the format.

## The recommendation in detail

### Format v2

- `VERSION = 2`. A message carries exactly one of `raw` (as in v1) or
  `src: "<shelf>:<index>"`. Everything else on a message is unchanged:
  `sum`, `flags`, `labels`, `added`, unknown fields.
- **A file is written as version 1 while nothing is shelved.** A small
  mailbox (below a threshold the app picks, say 32 MB of sources) stays
  inline and stays readable by every v1 build. Version 2 is written only
  when a message has `src`. The version says what the file needs, not which
  build wrote it.
- **A shelf** is `<script type="application/bento+json"
  id="bento-mail-shelf-<n>">` holding a JSON array; entry `i` is
  `[rawz, cuts]`: `rawz` is base86 of the deflate-raw of the skeleton,
  `cuts` is `[[offset, "blob:<id>"], ...]` into the inflated skeleton. Shelves
  are named by number; a save that rewrites a shelf gives it a new number, so
  a half-written save can never pair a new `#bento-doc` with an old shelf of
  the same name.
- **A blob** is `<script type="application/bento+json"
  id="bento-blob-<id>">` holding one JSON string, base86 of the part's
  decoded bytes. `<id>` is base64url SHA-256 (43 characters) for an
  unprotected file, a keyed id for a protected one (below).
- **References have one syntax**, `blob:<id>`, wherever they appear. Garbage
  collection on save keeps every blob named by a ROOT, and the roots are:
  every `cuts` entry of every live shelf (a shelf is live while a message's
  `src` names it; the cuts sit in the shelf, not in `#bento-doc`, so a
  collector that scanned only `#bento-doc` would delete every attachment), and
  every string anywhere in `#bento-doc`, unknown fields included, that is
  EXACTLY `blob:` plus an id (a whole-string match, never a substring), so a
  later version that references blobs from a field this one does not know (an
  event's attachment, a draft) keeps them alive through an older v2 build.
  Fields that carry text taken from a message (`sum` and its subject, names,
  addresses and snippet) are never roots: otherwise a hostile message whose
  subject is `blob:<sha256 of a known attachment>` would keep that attachment
  in the file after the person deleted every message that carried it. (Under
  a password the ids are keyed, so a sender cannot name one at all.) A later
  version that names blocks any other way must bump the format version. A
  sealed file's shelves are opened to read their cuts; the collector runs
  where the plaintext already is (in memory, at save). Unknown blocks with
  either prefix that no root names are kept for one more save, then dropped,
  and each drop is reported.
- **Repair is deterministic and reported.** A missing or unreadable shelf
  entry or blob does not drop the message: it keeps its summary and a
  `lost: "source"` or `lost: "part"` note, the reader shows that the source
  is missing, and the load report says which. A `src` and a `raw` on one
  message: `raw` wins, reported.

### The load contract

- **A v1 build meets a v2 file**: `parseDoc` returns `{ ok: false, err:
  'version' }` before reading anything else ("this mailbox was written by a
  newer bento/mail"), on screen, with nothing changed. Checked in
  `mail/src/model.ts`: the version test comes before any reader runs. This is
  a refusal, not data loss, and it is allowed. Without the bump, the same
  build would open the file empty (measured above).
- **A v2 build meets a v1 file**: reads it as today, and shelves nothing
  until it would cross the threshold.
- bento/mail is unreleased (README: "The document format may still change in
  ways that do not migrate"). Landing v2 before the first release means no
  released build ever refuses a released file. The bump is still right: dev
  builds and their files exist.

### `outgoing()` before compression

`outgoing()` compares every string in what is written with every token the
page holds. A deflated skeleton or a blob in base86 cannot be compared, so
the check moves to where the plaintext is, and stays exact:

- **At ingest** (import, receive, a draft saved, a message kept from the
  server cache), before a message is cut and deflated, its source goes
  through `outgoing('part', raw)` and every cut part's decoded bytes are
  compared too (as a Latin-1 string: tokens are ASCII). This checks MORE than
  today: today a token inside a base64 attachment is invisible to the save
  (README, "What it cannot see"); decoded, it is not.
- **Tokens added later.** A sign-in after ingest adds tokens the earlier check
  never compared. `grants.ts` keeps a generation number that moves whenever
  `hold()` adds a token; each shelved message records, in memory only, the
  generation it was checked against. A save re-checks every message older
  than the current generation first (inflate and compare, 2 to 4 ms a
  message measured, so a 10,000-message re-check is 20 to 40 s; it runs in
  idle time from the moment a token is added, like the body index, and a save
  that arrives first waits for it with a progress line). Normally nothing is
  re-checked: tokens are rarely added.
- `#bento-doc` (summaries, labels, accounts) is still checked whole on every
  save, as now. The `forFile` account allowlist is unchanged.
- The rig that lists every way out (`scripts/test-mail-grants.ts`) gains the
  shelf and blob writers.

### The password envelope

Sealing only `#bento-doc` would leave every attachment in plaintext beside
the ciphertext. Under a password or the identity seal (`isBodySealed()`):

- **Every shelf and blob block is sealed** with AES-GCM under a key derived
  ONCE per save from the password (PBKDF2, 600,000 iterations, as now) or
  from the identity seal, a fresh IV per block, and the document id and the
  block id as additional data, so a block cannot be moved into another file
  or under another name. PBKDF2 per block would take minutes for 2,000
  blocks.
- **Blob ids become keyed**: HMAC-SHA-256 of the content hash under a key
  derived from the same secret. A plain SHA-256 would let anyone with the
  file confirm it holds a known attachment, and correlate two protected
  files. Dedup still works inside the file. This is the same choice
  `docs/blob-offload.md` makes for the relay.
- **Compression before encryption** is per message and per part only, never
  a dictionary shared across messages, so one message's secret never shares
  a compression context with another message's attacker-written text. The
  file is a static artefact, not an oracle someone can query repeatedly.
  Sizes are visible, as they are today.
- The title, preview and filename rules for sealed bodies are unchanged.
  Recovery never stores a sealed file's blocks in plaintext (PLATFORM
  section 4).

### Search

The body index (`mailview.ts`, memory only, built in idle time) parses each
source today. With shelves it parses each shelf once (one `JSON.parse` per 500
messages), inflates each skeleton (1.5 to 3 ms) and never touches a blob:
attachments are not indexed. A 10,000-message index costs about 20 more
seconds of idle time than inline sources would, and nothing at open. The
summaries, snippets included, stay in `#bento-doc`, so the list and a
header-only search need no source at all.

### The JMAP cache

With #1200, server mail is a working copy in IndexedDB (`cache.ts`), not in
the file. The file holds what is "on this file": imports (an mbox of a year),
drafts, mail the person keeps. So the large-mailbox case is mostly an
archive, and it is the case where nothing else holds a copy. Blob ids are the
file's own (content hashes), never a server's `blobId`, which is only
meaningful to that server. A message kept from the cache goes through ingest
like any other. The cache's own sources could use the same cut form later;
that is out of scope here.

### Memory

Today the heap holds every source (159 MB for a 77 MB file in Chromium), and
the DOM keeps the block's text besides, and the pristine shell captured at
boot is a third copy. With shelves the heap holds summaries (1.2 MB per
1,000 messages measured), the blocks stay DOM text until read, and the
pristine capture, taken before the parser reaches them, holds none of them (kernel change K3).

## Kernel changes this needs (for the coordinator)

Kernel-zone work is serialized (PARALLEL-WORK.md section 1). Each is its own
small PR, landed before mail uses it.

- **K1. A save writes parts, not one string** (`kernel/src/save.ts`).
  `serializeBody` returns `'<!DOCTYPE html>\n' + outerHTML`; add
  `serializeParts(shell, body, doc): BlobPart[]` and make `saveFile`,
  `writeHandle`, `writeHeld` and `downloadFile` take a `Blob`. The
  `</script` count check runs per part. The reconnect conflict check
  (`file.text()` then `embeddedDocBlock`) reads only up to the end of
  `#bento-doc` (`file.slice(0, n).text()`, growing `n`), which works because
  blocks are written after it. Self-update writes the whole file too:
  `serializeDocInto` (`buildUpdatedFile` in `kernel/src/update.ts`),
  `writeUpdatedFile`, `writeUpdatedFileAs` and `writeBackupBeside` take parts
  as well, or updating a large mailbox fails exactly where saving it did.
- **K2. Blocks managed by id prefix** (`registerShellBlocks`). Today it clears
  every block of the declared TYPES; blob and shelf blocks are
  `application/bento+json`, the type of `#bento-doc`, so clearing by type
  would delete the document. Add `{ idPrefix, place: 'end' }`: clear and
  re-declare only blocks whose id has the prefix, and write them at the end
  of `<body>`, after the payload scripts. The provider may hand back the live
  element's text for an unchanged block instead of a copy. This changes the
  byte order PLATFORM.md section 1 writes down (`... #bento-doc -> splash ->
  compressed payloads`): the same kernel PR amends it to "then managed data
  blocks, last". Gate 1 does not constrain the order of data blocks, but the
  host corpora (`home/fixtures/gate1/`) gain a file with trailing blocks.
- **K3. The boot reads blocks the parser has not reached yet.** The app
  mounts, and `capturePristine` clones the document, before
  DOMContentLoaded, so with blocks written last the pristine clone holds none
  of them (by construction, which is what keeps it from doubling a multi-GB
  file in memory; the kernel keeps it so, and never re-captures later), and
  `readShellBlocks` at mount sees none either. So: the block provider, every
  save, autosave and recovery snapshot, and a self-update wait until
  `document.readyState !== 'loading'` before they serialize, and the provider
  reads the blocks only then. A save that serialized while the parser was
  still reading a 2.5 GB file (17 s measured) would write a file missing every
  block not yet parsed. A rig holds this: a large file, a save issued at
  mount, and every block present in what is written.
- **K4. Sealed blocks** (`save.ts`, next to `encryptBody` and `sealBody`):
  `sealBlock(id, text)` and `openBlock(id, text)` under the active password or
  identity seal (one derivation per save, IV per block, AAD = docId + id),
  and `blockKeyId(hash)` for keyed ids. `isBodySealed()` guards cover blocks.
- **K5. Recovery of a large document** (`autosave.ts`, `docstore.ts`): the
  recovery snapshot is `#bento-doc` plus only the blocks added since the last
  save. The extension's store caps a value at 64 MB
  (`home/webext/src/store.js` `MAX_VALUE`), which today's 1,000-message file
  (77 MB) already exceeds: recovery needs several entries or an honest "too
  large to keep a recovery copy" message.
- **K6. base86 in the kernel** (`kernel/src/b86.ts`): `encode` and `decode`,
  the alphabet of `scripts/lib/b86.mjs` (the loader ships only a decoder
  string). The measuring script carries a fast encoder (it writes into a
  `Uint8Array`, 2.5 GB in seconds) that can be the start of it.

Hosts (bento/home zone), to check before mail ships v2:

- `home/web/src/writeback.ts` `resplice` edits the file as one string and
  slices it once per carried block (thousands of blocks: quadratic), and the
  frame posts the html over a port as one string. It needs parts too.
- Every host's gate-1 verifier (`home/webext/src/id/gen/gate1.js`,
  `home/ios/Gate1.swift`, `home/android/.../Gate1.kt`) reads the whole file;
  their memory and time on a 2.5 GB file are not measured here.

## What this did not measure

- Real mail. The generator is stated and seeded; a real corpus (an mbox
  export of a year) should be run through the same cut before the share of
  cleanly cut parts and the dedup ratio are promised.
- Phones. Chromium on a 15 GB Linux machine parsed 2.5 GB; iOS WebKit and
  Android WebView limits are unknown, and WebKit is not installed here.
- The mail app itself on a large file (its list, its index, its boot). The
  measurements are the format's costs, not the views'.

## Sequence

1. Maintainer rules on this design (DECISIONS, 2026-12-21, proposed).
2. K6, K2, K3 (small, no behaviour change for other apps), then K1, then K4,
   then K5; each its own kernel PR with its rig.
3. Mail: `model.ts` v2 (`src`, repair, the version rule), an ingest step that
   cuts and checks, a shelf and blob store with GC, the generation re-check,
   rigs for each (a v1 build refusing a v2 file; byte-identical restore; GC
   keeping a blob named only by an unknown field; a sealed file carrying no
   plaintext block). All before the first release.
