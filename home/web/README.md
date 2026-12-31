# home/web: bento/home in your browser

A web page that opens a Bento document from your device, checks that its code
is a signed Bento release, and runs it in a sandbox to view and present. It is
the fourth bento/home host, beside iOS, Android and the extension, and it
follows the same rule they do: **only verified code runs.**

Stage 1 is **open and present, nothing kept**:

- pick or drop a `.bento.html` file; its bytes are read on the device and never
  uploaded;
- the file's code is checked against the signed release history with kernel
  gate 1 (`kernel/src/gate1.ts`, `verifyServedHeld`), the same served-path check
  every native host ports; the signature check is the extension's mirror of the
  kernel's (`home/webext/src/release.js`), pinned to the kernel's key by
  `scripts/test-webext-release.ts`;
- a file whose code matches exactly one release runs in **that** release (its
  own shell, never a silent upgrade), in a sandboxed frame on a separate site;
- a file whose code matches none (tampered, a fork, a release newer than the
  history) never runs. On request, its document opens read-only in the newest
  signed release of its app;
- the security floor: a release the signed history MARKS as having a known
  security problem (an `unsafe` mark, signed at the release that fixes it)
  never runs either. Its file opens read-only in the newest release with
  nothing to press, its live session removed and no identity, with a notice
  and **Update this file**. An ENCRYPTED file is not shown (its session is
  inside the ciphertext, where it can't be removed): nothing runs, and the page
  offers only the update. The update puts the original document exactly (live
  session included), its language packs and other carried data blocks, and its
  title (the generic one if encrypted) into the newest shell. It drops the
  first-page preview, as every save here does. It writes that in place through
  the open's handle, never over a file that changed on disk (or downloads it
  as a new file without one), with no backup, and opens it writable.
  Nothing is written before that click. Once
  per visit, at start, the page refreshes every app's signed history from the
  release channel, so a mark published after the build was made is known; an
  open waits for it at most 4 s, then judges against what it holds, and checks
  for a mark again just before the document starts. The newest release shown
  is the newest the held history has, never an older one from a replayed
  manifest, and never a marked one. What this does NOT cover:
  - if the refresh is blocked or slower than 4 s, a release marked only there
    runs, live session included;
  - a mark that lands after the document has started does not stop its code or
    any relay connection it made. The page says so and stops writing the file,
    and the next save is held for **Save a copy**;
  - on a later visit, an old signed history (from before a mark) replayed by
    the channel is caught only by what the build bundles (see "Not built yet");
- Download gives back exactly the bytes that verified.
- Since stage 2, the document's own ⌘S saves: the library writes the file
  from the bytes it verified, never from what the document sends (below).

There is no storage of the browser's for documents (the frame is an opaque
origin), no file handle kept past an open, no identity (unless built with
`--identity`, below) and no relay. The document gets one store
for side data (its crash-recovery copy and member key), answered by the page
over a port and kept in the page's memory, per tab: see "The document's store"
below. Since stage 3 the library
has a service worker for its OWN files, so a returning visit opens offline, a
signed kill switch, and a web app manifest (below).

What "only verified code" and "no network" cover, exactly:

- **The library** talks only to the signed release channel: once per load for
  the kill-switch status, and otherwise only when a file does not verify
  against the histories bundled into the build, or when the person asks for
  the read-only view. Its worker fetches only the library's own files.
- **The document** in the frame runs only its verified release's code, but its
  own content may still load `https:` images, media and embeds, exactly as it
  does opened from disk. Its scripts can reach only the release channel.
- **The security floor knows only what is marked.** A release with a known
  script bug that no signed history marks yet runs, bug included, inside the
  opaque frame, where it has no storage, keys or handles to reach. Such a file
  can also be saved in place: its saves carry only data into its own verified
  code, so the code on disk never changes, but the data that release wrote does.
- **A live document is shown as it was last saved.** Its session does not
  connect here, and the page says so.

Recents are a later stage. Identity is built (below) but is off in the build
unless asked for.

## Two sites

| | serves | protection |
|---|---|---|
| the library, `home.bento.page` | `index.html` only | hash-pinned scripts and style, Trusted Types, `connect-src` the release channel, `frame-src` the frame site, `frame-ancestors 'none'` |
| the frame site (the maintainer's to choose) | `frame.html` only | a header CSP whose `sandbox` directive makes it opaque whoever loads it, `frame-ancestors` the library, `worker-src 'none'`, one hash-pinned script plus `blob:` |

The frame's trusted script refuses to boot unless it is opaque, framed, under a
script policy (the header's: if `Function('')` runs, the header was lost, and
the library's sandbox attribute alone would leave a document's markup
handlers free), and handed the file by the library's origin. It turns exactly the executable
elements gate 1 reported into `blob:` scripts and writes the document in; any
other inline script stays inline and the CSP refuses it. The frame has no
`allow-downloads`: every download goes through the library. The session is a
`MessagePort` handed over at boot; after each load of the frame the library
pings it over that port, and a frame that navigated away (nothing answers) is
closed.

The frame site must serve the headers in `dist/frame/_headers` and nothing
else: no other path, never a service worker. The rule covers `/frame` as well
as `/frame.html`, because some hosts serve a page without its extension. The library must serve
`dist/library/_headers`. Both files are Cloudflare's format, one rule per exact
path, so no header is ever appended to another (two CSP headers are two
policies, both enforced).

**Unknown paths answer 404, never the library page.** The build writes
`dist/library/404.html`: no script, no handler, no shadow root, nothing it
loads, and its own meta CSP of `default-src 'none'`. The library host must
answer every path it does not serve with that page and status 404 (Cloudflare Pages does so for a
top-level `404.html`; Workers static assets need `not_found_handling =
"404-page"`). Without it a host may fall back to `index.html` (Pages does, for
a site with no `404.html`), which runs the library's code at whatever path a
link names. The frame site has no `404.html` and answers unknown paths with an
empty 404 (on Workers static assets, `not_found_handling = "none"`). Its header rule names `/404.html`
only: there is no `/*` rule, which would be appended to every path's headers,
the pinned CSP and Cache-Control of `/` included. The tripwire records this
page at an unlisted path quietly. `home/web/serve.mjs` serves it the same way,
so the rigs see what production sends, and `scripts/check-id-hosting.mjs --live`
checks the deployed host (row `home-404`).

## The document's store

`kernel/src/docstore.ts` keeps a document's crash-recovery copy and member key
in its host when there is one. Here the host is the library, and the channel is
a second `MessagePort` in the handshake (`kernel/src/docstoreport.ts`): the
frame offers it to the document once, as `window.__bentoDocStore.take()`, and
the library answers `get`, `set`, `list` and `delete` on it.

- **The port is the only channel.** Nothing reads a message's origin (the frame
  is opaque) and nothing is posted to a window: holding the port is the
  capability.
- **The library enforces everything**, because the document owns the frame's
  realm: a closed op and name list, an exact key set per op, rising request
  ids, bytes only as a plain `Uint8Array`, a cap per name (and per open, which
  binds only once there are more names), a cap on requests in flight and on
  the rate. Anything else is dropped unanswered
  and counted (the root element's `data-bento-store` is `served refused
  dropped`, for the rigs); too many drops close the store.
- **Each open is a new entry**, minted by the library, and the store is bound
  to the docId of the file it verified: nothing in a message names either. A
  file claiming another document's docId gets a fresh, empty entry. Only a
  body in one of the apps' plaintext formats has a docId here (an allowlist):
  an encrypted file's store answers `unavailable`, even when its envelope
  carries a docId field.
- **Closing the document closes its store**: a port the document stashed (in a
  popup, say) is answered nothing afterwards.
- **Files are not written on this channel.** Saving is the session port's
  (stage 2, below).
- **A release that predates the port never reads it** and behaves as in stage
  1. Only shells built with this kernel use it.

Since stage 2 the store lives in the library's memory for the whole tab, not
only the open: at close the member key goes, and a recovery copy stays under
the hash of the bytes it was taken against (see "Stage 2: saving"). Nothing is
written to the browser's storage.

Not yet: a recovery cache in the library's own storage (IndexedDB), which
would survive the tab. It plugs into the same `serveDocStore` through its
`StoreBackend`, and waits on the security floor and the persistent-store
conditions of its security ruling (an entry partition, an origin-wide quota and
an eviction rule that never drops unexported edits, the member key's handling).
Two of them the in-memory store cannot show, each needing a rig row:

- **A write in flight at close does not survive the clear (S2-a).** With a
  backend that awaits (as IndexedDB does), a `set` posted before the document
  closes can land after the entry was dropped, and the same race hits the clear
  after a write-back. The host re-checks that the session is open after every
  backend await, and the drop or clear runs only after in-flight requests have
  settled.
- **A session cannot overwrite a record written under another docId (S2-b).**
  The docId check guards reads today, not writes: a second session on the same
  entry with a different docId reads `null` but its `set` replaces the record.
  A persistent per-file entry would make that a way to destroy a device's
  member key by opening a different file under the same entry. Records are
  keyed by entry AND docId, or `set` refuses when the held record's docId
  differs.

## Stage 2: saving

Every Bento release saves through `showSaveFilePicker` (`kernel/src/save.ts`):
⌘S, the autosave write-back and "Save a copy…" all end in a handle's
`createWritable()`. Inside the frame that picker is the frame script's
(`src/frame.ts`): it hands back a handle with no `getFile`, whose writable's
`close()` posts `{kind: 'save', n, purpose, name, html}` on the session port
and settles on the library's answer. The purpose is the picker id the kernel
passes (`bento-doc` for ⌘S; `bento-copy`, `bento-share`, `bento-backup`;
anything else is a copy, never the open file). Released shells reach it
unchanged: their bytes do not change.

The library (`src/writeback.ts`) **never writes the html the frame sends.** The
frame is the document's realm, and what a document serializes inside it is not
even a working file: the frame turned the release's scripts into `blob:` URLs,
and a shell's save clones its live page. Instead the library:

1. takes only the DATA out of the posted html, with gate 1's scanner: the
   `#bento-doc` text, every other `application/bento+json` and
   `application/bento+lang` block (language packs, extension data) element for
   element, and the `<title>` text. When the document is an encrypted
   envelope the title is the app's generic name (what the kernel writes for a
   sealed body), never the posted text. The first-page preview is never taken:
   it is markup, and gate 1 reads attribute values as written, so an
   entity-encoded meta refresh in it would pass the re-judge below and still
   navigate before the remover runs. A file saved here has no preview until a
   shell saves it elsewhere, which every release reads as a file without one;
2. puts that data back into the bytes it verified and served for this open, in
   place of theirs (the served preview always goes: replace, never append);
3. judges the result with gate 1 against the held histories: it must be the
   same app and release the open was served as, with the data intact. A
   document that posts a file with other code, another release's included,
   still writes the code that was verified.

Then, for ⌘S, the file is written **in place only** when:

- its own release runs (a file shown read-only in the newest release is never
  changed: its saves are kept as a new file, in that newest signed release, only
  when the person asks), and
- it was opened through this browser's file picker (`showOpenFilePicker`,
  Chromium), whose handle the library holds in memory for that open only. No
  handle is ever stored. Before each write the library reads the file behind
  the handle: if it is not what this open read or last wrote (another program
  saved it), nothing is written over it and the save is held as below.

Every other save (no handle: Safari, Firefox, a dropped file; a copy; a
read-only file) is held by the library, which offers "Save a copy" (or "Save
as a new file") as a download from its own page, after a click. A chip says
**"Changes only in this tab"** from the document's first recovery copy or held
save until the changes are known to be in a file: a write through the handle,
the exported bytes opened again here (their hash matches), or the person's
"I've saved it". A started download clears nothing. Closing a document with
changes only in this tab asks first, and so does leaving the page.

The recovery copy (from releases whose document speaks the store port, slides
1.3.0 on) is the crash cache for all of that. It stays in this tab's memory past
the open, keyed by the hash of the bytes it was taken against: the SAME bytes
reopened get it back (the shell offers Restore), never another file with the
same docId. It goes when a handle write lands (`recovery` only; the member key
stays for the open), when the person settles it as above, or when a save shows
the document became encrypted. An encrypted document never has a store.

The port is the only channel: a save posted to the library's window is
ignored. The library checks every save message (the exact key set, a purpose
from the list, bounded strings, rising numbers), takes one at a time, answers
saves past a rate with a refusal, and closes a document that keeps sending what
it does not accept. A save it does not accept gets no answer and no write.

In-place writes and a relay: a `--live` build enforces the security floor
strictly for opens that may connect to the relay. A live document (active
`collab`) or an encrypted document (`bento/enc`, which may hide one) in a
`--live` frame waits for a fresh release history from the channel before its
code starts — and fails closed (nothing opens, 0 sockets) if the channel cannot
be reached. While any writable document is open in a `--live` frame, the library
rechecks its app's release history periodically (every 15 minutes, and on tab
return after 1 minute); if a release becomes marked `unsafe`, the open closes
immediately (removing the frame and its WebSocket) so it can be reopened and
updated.

## Build and run locally

```sh
node home/web/build.mjs --dev --library-origin http://127.0.0.1:5310 \
  --frame-origin http://localhost:5311 --release-base http://127.0.0.1:5312/releases/
node home/web/serve.mjs --library 5310 --frame 5311 --release-port 5312
# open http://127.0.0.1:5310/
```

An identity-port build (`--dev --identity --directory-keys <file>`) also needs
`npm ci --prefix home/web` first: its resolver bundles the ML-DSA verifier
`home/web/package.json` pins (`@noble/post-quantum`, exactly 0.7.1, ML-DSA only;
`src/pqverify.ts`), used where the browser's WebCrypto cannot verify the
directory's post-quantum seals. `--directory-pq-keys <file>` pins test
post-quantum directory keys beside the test P-256 ones; a pinned ML-DSA-65 key
makes the seals required.

`127.0.0.1` and `localhost` are different sites, as the two production domains
are. `--frame-origin` has no default: the frame domain and its DNS are the
maintainer's. `--history` bundles a signed history (repeatable, one per app).

A build without `--dev` is a production build, and it refuses, rather than
warns about, every development seam: no `--history` (a release passes the
published history of every published app) and `--key` (a test key). It also refuses any history the library would refuse at runtime:
one the release key does not verify, a tampered one, or a second one for the
same app. With `--dev` (as above) the build may bundle the frozen slides 1.2.10
history from `home/fixtures/gate1` and take `--key`, for local runs and rigs.

A release builds it with `node scripts/release.mjs --home-web --frame-origin
<url>`: the histories the release leaves in the site, for every app it
publishes, into `<site>.home-web/` (outside the site, so nothing deploys it).
Without `--home-web` a release does not touch home/web. `--frame-origin` has no
default there either; a rehearsal with a throwaway key adds `--home-web-dev`.
The same release signs the bento/home release list the browser extension's
tripwire checks this build against (`scripts/sign-home-web-served.mjs`) into
the site, at `releases/home-web/served.json`, building on the published one;
the very first release passes `--home-web-first`, and a missing list without
it (or `--home-web-first` over a published one) is refused before anything is
signed. Publish the site, and so the list, BEFORE deploying the build: a
deploy the list does not yet hold warns every extension.

### The first deploy

The maintainer's, with bento/id, after the directory and the sign-in host are
up (`server/directory/README.md`, "The first deploy", step 8):

1. **Choose the frame site's domain**: another registrable domain than
   `bento.page`, serving this one page and nothing else. It is built into the
   library, so a later change is a new release of both.
2. **Pin the directory's keys**: `kernel/src/directory-keys.ts` with the
   `DIRECTORY_KEYS` line `dirkey.mjs keygen` printed, both keys, merged as a
   kernel change of its own. No `DIRECTORY_PQ_KEYS` in it: that would make
   seals required (`server/directory/README.md`, "The post-quantum seals").
3. **Install what the build bundles**: `npm ci --prefix slides` and `npm ci
   --prefix home/web` (without the second the build is refused:
   `@noble/post-quantum … is not installed`).
4. **Release an app** as usual, with `--home-web --home-web-first
   --home-web-identity --home-web-live --frame-origin <url>` added. bento/home
   is only ever built with an app's release. It refuses before it signs
   anything when step 2 or 3 is missing. `--home-web-first` is for this once.
5. **Check the built folder**: `node scripts/check-home-web-hosting.mjs
   <site>.home-web` says `ok: bento/home hosting rules`.
6. **Publish the site**, which now carries `releases/home-web/served.json`.
7. **Deploy `<site>.home-web/frame`, then `<site>.home-web/library`.** In the
   other order every open fails until the frame is there.
8. **Sign and publish the first status**: `node scripts/sign-home-status.mjs
   --served <the published served.json> --first --out <file>`, published as
   `releases/home/status.json`. Until then its 404 counts as "nothing
   withdrawn", so it blocks nothing; without a first one, an emergency has to
   make it.
9. **Look**: `node scripts/check-id-hosting.mjs --live --zone <file>` (rows
   `home-404`, `home-coop`, `no-framing`), then sign in with a real passkey and
   open a deck.

**Publish order, every release.** Two signed files withdraw a build, and they
must agree: the release list (`served.json`, by release `at`) and the kill
switch's status (`status.json`, by build id, below). The list is the one
source; the status is signed from it.

1. Sign and publish `served.json` naming the new release (with `--withdraw
   <at>` for any release being withdrawn).
2. Deploy the library.
3. Sign and publish `status.json` withdrawing the old build:
   `node scripts/sign-home-status.mjs --served <the list from step 1>
   --from <the published status.json> --withdraw <build>`.

`sign-home-status.mjs` verifies the list's signature and refuses, writing
nothing, when the two disagree: a release the list withdraws whose build the
status leaves out, a status withdrawing the build the list serves as current,
or one withdrawing a build the list carries but does not withdraw. With the
release key, `--served` is required, and so is `--from` (the status published
now, signature-verified; `--first` instead only when none has ever been
published): a status signed from nothing starts at seq 1, which every browser
that has seen a later one ignores. A status published before the deploy
stops every tab of a build the host still serves: that fails closed, but it is
loud for nothing. Two releases can share a build id: it is the hash of the
library's script alone, so a release that changes only what is around the
script keeps it (measured: two builds differing only in their library origin
have one build id; a different frame origin changes it). Withdrawing an older
release whose script is the current one's is refused as withdrawing the
current build; the list may still withdraw it, and the signer then warns that
the kill switch cannot, instead of refusing every status.
The published histories are checked (`build.mjs --check`, which writes
nothing) before the release signs anything. The output must be outside the
site and the published tree and contain neither (checked by folder identity,
so no symlink, case variant or firmlink gets round it, and a path through a
symlink to nothing is refused), and must be new, empty
or an earlier home/web build;
it is emptied before the other checks, so a run refused after that point leaves
no earlier build in it.

Budgets: the library page without the histories it bundles is at most 32 KB,
the frame page at most 4 KB (`scripts/test-home-web.mjs`), the worker at most
3 KB (`scripts/test-home-web-offline.mjs`).

## Stage 3: offline, the kill switch, install

**The worker** (`src/sw.ts`, built by `offline.mjs` to `/sw.js`) runs on the
library origin only. The frame site keeps `worker-src 'none'` and is never
controlled by it; the frame's policy and sandbox are unchanged.

- It precaches exactly the build's own files (`/`, the manifest, two icons),
  each checked against the sha256 the build compiled into the script; one
  mismatch and nothing is cached. The cache is named for the content hash of
  those files, and activating a new worker deletes every other cache.
- Network first: online, every listed path comes from the server as if there
  were no worker; the cache answers only when the network fails. Navigation
  preload is on: a navigation is answered with the browser's preload response
  (then the network, then the cache), so it reaches the server as the tab's
  own navigation, with headers an observer outside the page (the tripwire)
  can see, not as a fetch the worker made. Every other
  request (the release channel, the frame, any other path) is left alone and
  never cached. It has no message listener: nothing a page says can add a URL,
  bytes or code. No `importScripts`, `eval` or dynamic import; it is served
  with its own `default-src 'none'; connect-src 'self'` policy and
  `Cache-Control: no-cache`, and registered with `updateViaCache: 'none'`.
- The library's CSP names that one script (`worker-src <origin>/sw.js`), and
  its Trusted Types policy (`bento-sw`, the only one allowed) passes only that
  URL to `register()`.
- **Offline, a returning visit opens the library, not yet a document.** The
  frame page lives on another site, which this worker cannot serve, so a
  document opened offline gets a message saying it needs a connection, and
  nothing is left open. Running documents offline needs a decision on how the
  frame is delivered offline; it is not in this stage.

**The kill switch.** Every load fetches `<release base>home/status.json`, a
small manifest signed with the release key (`scripts/sign-home-status.mjs`
makes it, from the release list: see "Publish order" above):

```json
{ "app": "bento-home-status", "seq": 7, "at": "…", "withdrawn": ["<build>", …] }
```

`<build>` is the hex sha256 of the library's one script: `build.mjs` prints it
and writes it to `build.json` (`offline.build`); the served CSP's `script-src`
hash is the same digest in base64. No file opens until the check answers.

| the status | the library |
|---|---|
| unreachable, 404, or no answer within 8 s (offline; nothing published; a slow link) | carries on: a returning visit must open offline |
| signed, for `bento-home-status`, `seq` not below the highest this browser has seen, this build not listed | carries on, registers its worker |
| lists this build | **stops**: unregisters every worker on its origin, deletes every cache, closes the open document and shows a fixed message |
| anything else that came back (a bad signature, another payload, an older `seq`, any other 200) | **fails closed**: the same as withdrawn |

Beside its worker's cache, the library keeps two small things in
`localStorage`: the highest `seq` seen, so a replayed older status cannot
un-withdraw a build, and the builds it has seen withdrawn, so a copy served
again from any cache (Firefox offline serves the page from its HTTP cache; a
stale edge could too) stops on load without asking the network. The
message is fixed text: nothing from the manifest is shown. The next online load
comes from the server, whatever it serves then.

What it does not cover, stated:

- **Only the tab that loads stops.** A tab already open keeps running the
  withdrawn build until it is reloaded.
- **`at` is not checked.** The `seq` floor protects only a browser that has
  already seen a newer status; a browser that never has takes any older status
  signed with the release key, including one from before the withdrawal.
- **A slow answer is no answer.** A status that has not arrived within 8
  seconds counts as unreachable, exactly like a 404.
- **Any 200 that is not a valid status stops the library and wipes its worker
  and caches** (a captive portal's page, a host's HTML fallback). The release
  host must answer 404 for a file it does not have.
- **Offline and installed copies run a withdrawn build** until that browser
  fetches the status (or has fetched it once before).

What it cannot do: stop a build that does not run this check. A hostile deploy
ships its own code and can register its own worker at a path of its choosing.
That needs the host to answer any request carrying `Service-Worker: script`
with a cleaning worker, and a reset page sending `Clear-Site-Data`: header
routing that static `_headers` cannot express, so it waits for the hosting
move.

**The tripwire.** The build names `/sw.js` in `build.json`
(`serviceWorkers`), so the signed release list the extension's tripwire checks
against lists it as the release's worker, with the worker's bytes and every
file it precaches; a worker or a cached file the list lacks is a mismatch.
Navigation preload keeps each navigation the tab's own, so the tripwire still
sees its headers. A response kept out of the HTTP cache (`no-store`, or `Vary:
*` with `no-cache`) can no longer hide a CSP or text change: the tripwire reads
the page's bytes from the HTTP cache, and requires them whenever webRequest saw
the navigation, worker or not. Measured with this build's own worker in control
(`stage3-*` rows in `scripts/test-webext-tripwire-browser.mjs`); without
navigation preload those rows pass a hostile page.
Still open:

- **The tripwire cannot read the installed worker's bytes.** It lists
  `/sw.js` and checks the bytes it fetches itself, but a server can answer the
  browser's own worker request (`Service-Worker: script`) differently from the
  extension's, and the browser installs what it was given. The tripwire holds
  that worker to the honest worker's own requests instead (GET, no query, the
  release's paths, `/sw.js` only as the browser's script fetch, the honest
  worker's request headers, no `Cookie` or `Referer` on them, and the
  navigation preload header left at the browser's `true`; see
  `home/webext/README.md`). A `Cookie` on a top-level library navigation is a
  mismatch too (on a framed one it is not flagged), so this host must set no
  cookie, a CDN's included, and no host under bento.page may set a
  `Domain=bento.page` cookie. It does not verify the
  bytes, and it sees only what such a worker fetches. A cloaked worker can
  still change the text and attribute values of every page it answers (same
  length, no new element) without making any request at all (measured: one
  byte of text changed from the preload response, verdict ok). What the
  browser then fetches from this origin because of such a change (measured: a
  rewritten manifest `href` carried a query in Chrome's own manifest fetch) is
  held to the same rules as the worker's requests, and so is a navigation the
  page starts (measured: a meta refresh made of two rewritten attribute
  values, a `Refresh` header on the worker's answer, and the worker's
  `WindowClient.navigate()` each sent a query to the server in the navigation
  preload): one the library origin starts must have no query and a path a
  release serves, unless it reloads the URL the tab is already on. A
  navigation that arrives by a same-origin redirect is held to the same
  rules on every redirect target, not only where it lands (measured: a
  worker sent a typed visit out to `/?s=…` and straight back to `/`). So on a
  page that opens, such a change's bytes cannot ride in a URL or a header to
  this origin. One case is accepted for launch 1: a worker that redirects a
  navigation to a URL carrying bytes and then answers that leg with no
  document (a 204, or `Response.error()`, which shows a network error page)
  sends the bytes with no finding (measured). Every use visibly breaks the
  navigation, since the library does not open, so it is not a silent
  per-visit channel. The worker
  can still pass data out through which allowed requests it, or the page,
  makes, and when (a reload included); and requests to other origins are not
  seen, since the extension has no host permission there.

**Install.** `manifest.webmanifest` (name, `start_url` and `scope` `/`,
standalone, 192 and 512 px icons), linked from the page and allowed by an exact
`manifest-src`. Browsers that offer install (Chromium; Safari's Add to Dock and
Home Screen) can install bento/home. File handling and share targets are not
in it yet.

## Rigs

| rig | what |
|---|---|
| `scripts/test-home-web.mjs` | the library and frame in a real browser (`BENTO_BROWSER=chromium\|webkit\|firefox`): verification, network allow-list, frame-page standalone refusals, downloads, navigation |
| `scripts/test-home-web-writeback.mjs` | stage 2: saving through the handle (Chromium) and by export (every engine), the hostile frame, packs, encryption, recovery past the open (S.1a), read-only verdicts, the chip, saves only from the port |
| `scripts/test-home-web-build.mjs` | production-build refusals, the release's `--home-web` options and history choice, a rehearsal release with `--home-web` |
| `scripts/test-home-web-out.mjs` | where a release may put the build: identity containment, the macOS firmlink row and its mutant |
| `scripts/test-home-web-identity.mjs` | the bento/id agent with the real sign-in host and a CDP virtual authenticator |
| `scripts/test-home-web-404.mjs` | the 404 page: what the build emits, how `serve.mjs` answers an unknown path, how the release list describes it |
| `scripts/test-home-web-offline.mjs` | stage 3: the worker, offline, updates, the kill-switch drill, the status failing closed, install, the network allow-list |
| `scripts/test-home-web-live.mjs` | the `--live` build: the frame's connect-src measured with real sockets, steering refused, the routing control, released shells staying off the relay in the frame, read-only opens carrying no session, teardown, the frame's relay declaration read by this branch's kernel inside the real frame (`[Ld]`) and a non-host sandboxed frame staying sandboxed (`[Lt]`) |
| `scripts/test-shell-standalone.mjs` | every app shell points to bento.page and never depends on it |

Chromium and the build rig run in the required `validate` check; WebKit,
Firefox and the engine rigs in `ci-home.yml` (`home-web-engines`,
`home-web-offline-engines`, `home-web-writeback-engines`).

## bento/id in the library (`--identity`)

`build.mjs --identity` adds the bento/id agent (`src/identity.ts`,
`src/identity-ui.ts`, `identity.html`). Without the flag nothing of it is in
the page, and every file it serves is byte-identical to a build without this
code.

- **Production identity carries the kernel's pinned keys, and only those.** A
  production `--identity` build (no `--dev`) reads the directory keys from
  `kernel/src/directory-keys.ts` (`DIRECTORY_KEYS`), records the source and
  the kids in `build.json`, and builds only for the library at
  `https://home.bento.page`. Until the kernel pins keys it is refused: "no
  pinned directory keys". `--directory-keys <json>` stays a development seam,
  refused in production with or without `--identity`, and every other seam
  (`--key`, no `--history`) is still refused with
  `--identity` added.
- **A release opts in.** `release.mjs --home-web --home-web-identity` passes
  `--identity`; without the flag a release builds no identity, as before. With
  it, a tree whose kernel pins no keys is refused before anything is signed.
- **One set of origins.** The directory, the sign-in host and the library are
  `scripts/lib/id-origins.mjs`: the agent and `build.mjs` import it (the
  `connect-src` directory is the agent's own constant), and
  `scripts/test-id-origins.mjs` pins every other copy (the sign-in host, the
  directory, the kernel's roster rules, the release tooling, the hosting rules,
  the rigs' stubs) to it. A copy that drifts or goes missing fails.
- **The kill switch comes first.** bento/id starts only once the status check
  (`offline.ts`) has answered `current` or `unreachable`: while it is pending
  nothing of bento/id shows or reaches the directory. A withdrawn or untrusted
  build stops bento/id with the page, and tells the library's other tabs of the
  same build (a `BroadcastChannel`), which stop too: no tab of a withdrawn
  build checks in again. A stop naming another build is ignored. An untrusted
  status in one tab therefore stops every tab of that build: a denial of
  service only, which anyone on the network path can already cause one tab at
  a time. The keys stay: withdrawal is about code. The worker's Trusted Types
  policy is made at startup, before the status check awaits anything, so no
  code running during the check can take its name.
- **The status is asked again every hour.** Before each hourly check-in the
  library fetches the status again (`recheckStatus` in `offline.ts`): a build
  withdrawn while its tabs stay open stops at the next hour, without a reload.
  A check-in, on load or hourly, runs only when the release channel gave an
  HTTP answer (a 404 counts). With no answer at all (offline, or a network that
  blocks `bento.page` and lets `id.bento.page` through) the line keeps showing
  what it holds and checks in with no one that hour.
- **Hosting, offline.** `scripts/check-home-web-hosting.mjs <out>` checks a
  built tree against bento/id's hosting rules for bento/home (frame-ancestors
  `'none'`, COOP at most `same-origin-allow-popups`, one CSP per path, every
  `.html` file in the tree named by a rule of its own, no
  `/.well-known/webauthn`), from the same rules `scripts/check-id-hosting.mjs`
  applies to the live host.

- **No WebAuthn here.** The passkeys belong to rp `id.bento.page`, which this
  origin cannot use. Every ceremony runs on the sign-in host
  (`server/signin`): the library opens it in a popup, inside the person's
  click, and sends exactly `{t:'enrol', W, kx, label}` to its literal origin;
  it hears only that window at that origin, and the host answers
  `{t:'enrolled', wdev, watt}`. The library never calls the WebAuthn Signal
  API, with any list.
- **Keys.** `W` (ECDSA P-256, sign) and `kx` (ECDH P-256, deriveBits) are
  made non-extractable, fresh at every ceremony, and kept as `CryptoKey`s in
  this origin's IndexedDB (`bento-id`). A held key that can be exported is
  dropped. No account key, no PRF, no key blob, no code.
- **Verified, never believed.** The certificate must be for exactly the keys
  and label sent, and "Confirm it's you" never switches accounts. The roster
  chain (`verifyRosterChain`) and the certificate with its countersign
  (`verifyDevice`) are checked by the kernel under the directory keys the build
  pins, never keys the network offers.
- **Sign out sticks, in every tab.** Tabs share the store, so a check-in
  writes only over the record it renewed, checked and written in one
  transaction: after a sign-out or a new sign-in (in this tab or another) it
  writes nothing back and takes what the store holds. Every write is announced
  to the other tabs (a `BroadcastChannel` carrying nothing; each re-reads the
  store), and a tab that becomes visible re-reads it too, so another tab shows
  a sign-out at once rather than at its next check-in. A store that fails does
  not stop the hourly check-in.
- **24 hours, 7 days.** A check-in signed by `W` (`wren.`) renews the 24-hour
  countersign on load and every hour, until 7 days after the ceremony. A day
  before that the line asks "Confirm it's you": a new ceremony, new keys.
- **Incidents and revocations.** An incident record covering this key's
  ceremony (or one that cannot be read, or still open), or the directory
  saying the key is revoked or retired, deletes the keys; only a new ceremony
  signs the browser in again.
- **A deleted account.** The directory answers a deleted account with 410
  (both challenges) or 403 (a check-in), `error: 'deleted'` and its signed
  `rdel.` record. The library ends the sign-in by Sign out's own exit and shows
  "This bento/id account was deleted" with a plain Sign in (there is no one to
  confirm), in every tab at once. It believes the answer only when the record
  verifies (kernel `verifyDeletion`) under the pinned keys, for this address,
  chained to the head this browser pinned: a 404, any other 403, a retired
  route's 410 `gone`, or a `deleted` without such a record changes nothing.
  After it the library asks the directory nothing more for that sign-in: no
  retry, no retirement, no ceremony unless the person starts one. The record
  is kept beside the ended sign-in (`last.deleted`), for the document side.
- **One exit, one retirement per key.** Every end goes through one path:
  memory first, then the store, then the keys it held, counted once each by
  `Wpub` (the copy in memory and the one read back from IndexedDB are different
  objects for one key; counted by object, a sign-out sent two `wret.`).
- **Old keys are retired.** A key the library stops keeping is retired at the
  directory: the kernel's `wret.` without a successor, signed by `W` itself,
  on bento/home's own route (never through the sign-in host). That happens at
  Sign out (after the store has forgotten the key), when a held key fails its
  check on load and is dropped, and after a new ceremony replaces it (a
  cancelled or failed ceremony retires nothing). From then on the directory
  refuses the key's renewals, so a copy of `W` taken earlier dies with its
  last countersign, within 24 hours. It is best effort and never waited for:
  a directory that does not answer leaves the sign-out exactly as fast.
- **Policy.** `connect-src` adds the directory (`https://id.bento.page`) and
  nothing else; Trusted Types stay required with the worker's one policy; the
  line is text only.

Still to come before production identity can deploy: the kernel's pinned
directory keys (`kernel/src/directory-keys.ts`, which does not exist yet; the
directory's first deploy prints its line); and the device runs (iOS popups, a
backgrounded tab, a Safari restart, the installed app).

bento/home's routes on the directory (CORS to `https://home.bento.page` alone):

| route | request | answer |
|---|---|---|
| `POST /v1/home/challenge` | `{address}` | `{nonce}`, or 410 `{error: 'deleted', deleted: {text, sig}}` |
| `POST /v1/home/checkin` | `{wren, sig, pin?}` | `{watt, wattSig, signer, assertion, roster, incidents}`, or 403 `{error: 'revoked' \| 'retired' \| 'cap' \| 'unknown', incidents}`, or 403 `{error: 'deleted', deleted: {text, sig}}` |
| `POST /v1/home/retire/challenge` | `{address}` | `{nonce}`, or 410 `{error: 'deleted', deleted: {text, sig}}` |
| `POST /v1/home/retire` | `{wret, sig}` | `{ok, retiredAt}` |

`scripts/lib/id-web-directory-stub.mjs` is the full contract, with every check
in order. `scripts/test-home-web-identity.mjs` drives the real library and the
real sign-in host against it (`--chrome`); each rule has a row.

## Documents ask bento/id (the identity port)

Every `--identity` build (production with `kernel/src/directory-keys.ts`, or
`--dev --identity --directory-keys <test keys>`) gives each eligible open
document bento/id: `whoami`, `sign` and `resolve` (kernel/src/identity.ts,
contract 1). A build without `--identity` carries none of it: the library
bundles `src/idport.ts` and `src/consent.ts` only with `--identity`
(`main-identity-port.ts`), and the frame's code for it is removed at build time
elsewhere (`build.json` says `identityPort`). A `--dev` build with
`--directory-keys` still refuses if a test key file names a production kid or
key, and refuses outright if the kernel's production key module is there but
cannot be read.

- **Only above the security floor.** The library asks for an identity port
  only for an open of a file's OWN release that is writable, unmarked, and
  whose app history this visit's refresh reached the channel for. A file
  shown read-only in the newest, a marked release, or an open after a refresh
  that failed gets none, and the hook refuses a marked release again. A mark
  can't land on an open that has a port: one is made only after the visit's
  only refresh has been taken. "Refreshed" means the channel answered with a
  validly signed history that is not behind the one held, not that it is
  proven current.
- **The wire is a third port.** The library hands the frame the session port,
  the store port and, in this build, an identity port answered by the kernel's
  `serveIdentity` (kernel/src/identityport.ts: a closed op list, exact keys,
  caps, counted drops, consent first, every answer type-checked). The frame
  accepts exactly two ports, or exactly three in this build, and for three it
  defines `window.__bentoIdentity` before writing the document: a data
  property, non-writable and non-configurable, a frozen object of closures
  over the port and built-ins captured before the document runs. The library
  listens to no window message for identity: holding the port is the
  capability.
- **`/#id` puts the sign-in first** (`src/identity-ui.ts`): the setup page of
  the sign-in host links there. One constant word, read once and taken out of
  the address; while this browser is not signed in it
  makes that line a card at the top, in the document as on the screen, with
  the page's one filled button.
- **Consent is per open, in the library's own dialog** (`src/consent.ts`). A
  document's first `whoami` in an open asks the person, once; "Not here" is
  final for that open, and nothing is remembered across opens (never by
  docId: a copy of a file carries its docId). Consent is for the account the
  dialog named, by its anchor: if another tab signs in as someone else, this
  open's `whoami` answers null and `sign` is declined.
  What has to be read to answer is in view, what the document may sign
  included; the name of the tier stands behind "More about this"; opening it starts the wait
  again.
- **The library says when an open has the identity.** After "Use here", a
  strip of the library's own, right under its bar, shows "Your bento/id here:
  <address>" for as long as that open holds the consent, with "Stop using it":
  from then on, for the rest of the open, `whoami` answers null, `sign` is
  declined (a signature still being made when it is pressed is not handed
  out either) and `resolve` answers null, and nothing asks again. Stop is per
  open, like consent: another tab's open keeps its own. The strip is library
  chrome, so the document can neither draw it nor hide it; it is not in the
  bar, whose file name the sender chooses, and the address wraps, so it is
  always whole, on a phone too. It goes with the open, it never shows after
  "Not here", and when this browser stops holding the account (a sign-out or
  another account, in any tab) it goes at once and the open's identity ends
  for good, whether or not the document says anything. The dialog leaves fullscreen
  first, and leaves it again if the document re-enters it while the dialog is
  up, and answers nothing while anything is fullscreen (the browser may
  refuse or delay that exit). It makes the frame `inert` under an opaque
  layer, takes focus itself (nothing affirmative is focused), keeps Tab on its
  own two buttons, and takes the focus back whenever it leaves (an inert frame
  can still take it from its own script, measured in Chromium). It
  answers only after 750 ms of QUIET: the wait starts again on any press or
  key during it, on any focus or visibility change, and on entering or
  leaving fullscreen, so a
  stream of clicks or a burst of typing never straddles it. A key counts only
  if it was pressed after the dialog went live. It names the file on a line of
  its own, by the name this page shows, never inside a sentence, says what the
  document will see (the address, when the account was set up, and when its
  passkeys were added or removed: what the proof carries), and says that a
  browser sign-in is bento/id's light tier.
  For rigs and security's probes the root element carries
  `data-bento-consent` (`waiting`, `live`) and `data-bento-id` (served,
  dropped, gated, prompts).
- **`sign` is routine only, within a session.** The port refuses invite and
  revoke ('unavailable') and any payload not of its purpose's shape; the agent
  signs with `W` (raw r‖s, low-S). A signature is refused with 'reauth' an
  hour after the last one, a day after the ceremony, or when this browser's
  clock reads earlier than the latest time it has read (kept with the sign-in,
  so a reload does not reset it) or than the directory's
  last countersign less 5 minutes. "Confirm it's you" in the document's bar
  is the re-authentication: a new ceremony and a new `W`, which the same open
  then gets from `whoami`.
- **`resolve` checks a peer's proof offline.** One kernel resolver per open
  (`createProofResolver`), under this build's pinned directory keys only, with
  no network request; `{email}` answers null. The agent's own proof carries
  the roster chain from seq 0 (`Held.chain0`, fetched by one full check-in for
  a record an older page wrote).

**Deploy order.** The frame site of an identity-port build must be deployed
BEFORE its library: an older frame refuses a three-port handshake, so every
open would fail (the library then says the two pages are different versions).

Running it end to end needs bento/id's real names (the passkeys belong to
`id.bento.page`, and the sign-in host accepts only `https://home.bento.page`
as its opener), so it runs in a browser that routes them in process:
`node scripts/test-home-web-identity.mjs --try` opens a headed Chromium with
the library built this way, the real sign-in host, a CDP virtual authenticator
holding the test passkey, and the directory contract stub with test keys, its
clock at the fixtures' time. It signs in, opens a deck, and leaves the window to
you: the dialog, "Confirm it's you" in the bar, and `__bentoIdentity` in the
document's console (pick the frame in DevTools). The rows are in the same rig
(`[W1]`…`[W10]`, `[A9]`).

## Live sessions (`--live`)

`--live` adds exactly one relay origin to the FRAME's `connect-src`, as `wss:`
for the session and `https:` for its encrypted blobs. In a production build
(or `release.mjs --home-web --home-web-live`), the relay is always the shipped
`wss://sync.bento.page`; `--sync-origin` is a `--dev` seam only (for a local
`ws://` relay; its host must be a plain DNS name or an IP literal, since it
lands in a CSP source verbatim, so `*`, `;`, `,` and userinfo are refused).
Nothing else changes in the bundle: the library's page and headers are
identical to a build without it, and the frame page differs in one literal, the
relay its script declares to the kernel (below; null in every other build), and
so in that script's hash.
The relay is fixed at build time. A document names its relay inside its own
`collab.room`, so the frame's policy is what holds it to this one: any other
host is refused by the browser, and the kernel's `bento-sync-url` override is
unreachable from the opaque frame.

Live opens in a `--live` frame enforce the security floor strictly: a file with
an active live session (or an encrypted file) waits for a fresh release history
and fails closed if the release channel cannot be reached, and any open in a
`--live` frame rechecks the release channel periodically (every 15 minutes and
on tab return) and closes immediately if its release becomes marked `unsafe`.

**A shell that has not opted in does not join from the frame.** The kernel
keeps a document off the network when it is framed, opaque and storage-less
(`sandboxed()` in kernel/src/net.ts: that is how Microsoft Teams previews an
attachment, and the rule is what keeps a Teams pane quiet). The library's frame
is all three, so slides 1.2.10 opens a live document there and opens no socket;
the rig measures exactly that, and the page says the document is not live here.

The kernel half of joining is in place. Before any document can run, the frame
script installs a declaration, `window.__bentoHostNet = {v: 1, relay}`, frozen,
non-writable and non-configurable, so it survives `document.open` and no
document can plant or replace one (if something that ran in the frame before
its script planted a non-configurable one, the frame refuses to boot). `relay` is the build's relay in a `--live`
build and null in every other. A kernel that knows the declaration
(`hostRelay()` in kernel/src/net.ts) reads it once, when it loads, and from
then on lets exactly two requests leave the frame: the relay socket and the
relay blob fetch, each asked for, to that origin, after the app has opted in
with `allowHostRelay()`. `sandboxed()` still says true, so update checks and
language packs stay refused, and a Teams pane, where nobody declares anything,
is unchanged. Slides on main opts in (#1052); a released slides does so only
once its release includes that change. spaces and type do not opt in, and dash
stays out.

The frame tells the library, in its ready message, whether it lets a relay
through (its own declaration, read back). The page says a live document is not
live here unless the document is connected, and it knows no release numbers:
every 2 seconds it asks, over that open's own port, and the frame answers
whether `window.bento.sync.online()` is `'open'`. Only the boolean `true`, for
the newest question of this open, hides the line. Any other answer, no answer
by the next question, a dropped connection, Stop sharing or Offline mode
brings it back.

Live means the relay accepted the connection. It does not mean the room has
caught up or that edits have been saved. A change shows up to one poll late
(2 seconds), and a connection that drops silently only once the document's own
heartbeat notices. The answer comes from the document, so it decides nothing
else. A frame with no relay, a read-only open and an audience copy are never
asked and keep the line, and so does an app that does not report. A copy is an
audience copy if its own role or its invite's says so. A document whose
saved session is off, or that has none, gets no line and opens no socket.

A read-only open (an unverifiable file shown in the newest release) is given no
session: its `collab` is removed before the splice, because its credentials
would let code the file never chose write to the room.

Each open is a new frame, and closing the document removes it, which closes any
socket it held. Until stage 2 there is no persistent store, so a document that
joins as an invited member mints a new member key on every open.

## Not built yet

- Update on request for a file whose release is NOT marked: it runs and saves
  in its own release. (A marked release's file is updated in place on request,
  above.)
- A recovery cache that outlives the tab (see "The document's store").
- Persisted file handles: a handle lives for one open.
- Keeping the newest accepted history (and so its marks) across visits: held
  histories last one visit, so "a mark is permanent" holds within a visit and
  against the bundled histories only. Accepted by the maintainer (2026-12-12)
  for Phase 1 launch, where each deploy rebundles the histories.
