# bento/home — WebExtension

A browser host for Bento documents. Grant your decks folder once; after that a
deck you opened by **double-clicking** saves back to its own file with no
destination prompt.

Status: **works end to end.** Chrome 150 / macOS, 2026-08-02, against a shell
built from #213:

| action | result |
|---|---|
| ⌘S | **no dialog** — `[bento/home] wrote Tray_Test.bento.html (898775 bytes) in place` |
| Save a copy… | prompts, as it must |
| Save read-only copy… | prompts, as it must |
| the working file afterwards | 898,775 chars, 17 slides, script tags 5/5 balanced, `readonly` unset |

The last row is the one that matters: the copy and the export went elsewhere
rather than overwriting the document being edited. An earlier build got that
wrong and silently destroyed it.

## Packaging

```bash
node scripts/pack-webext.mjs          # → dist/bento-home-<version>.zip
node scripts/pack-webext.mjs --check  # validate only (CI runs this)
```

It is an allow-list, not a recursive zip: `probe/`, `README.md` and `STORE.md`
are in this directory and must not reach a listing — the probes especially,
being four pages that open local files and talk across origins, which is
harmless to us and alarming to a reviewer. It also checks every file the
manifest names exists, every icon is the size it claims, and no permission is
declared but unused. The output is byte-reproducible, so the uploaded package
can be shown to be the reviewed one.

Listing copy, permission justifications and the data-usage answers live in
`STORE.md`.

## Releasing, and keeping unpacked installs current

Two distribution routes, and only one of them updates itself.

**Chrome Web Store and Edge Add-ons** update silently. Nothing to do.

**GitHub, loaded unpacked** never updates. Chrome ignores `update_url` for a
development install — it is running from a directory on disk, and nothing will
rewrite that directory. Self-hosting a `.crx` is not a way round it either:
Chrome refuses off-store installs on Windows and macOS.

So the extension tells those users instead. `src/update.js` asks
`chrome.management.getSelf()` for `installType` — which needs **no permission** —
and only a non-`normal` install ever checks. Store users are never asked and
never see a notice they cannot act on. The check is a GET for a static JSON file
with no identifiers and no query string; it can report, link, and nothing else.

**On by default, and switchable.** On, because an unpacked install has no other
way to learn it is behind, and because the app itself checks at launch by
default (`kernel/src/update.ts`). Switchable, because this repo has form on the
other side — the v0.9.1 fix existed so an anonymous visitor never phones home —
and the audience that installs from GitHub is exactly the one entitled to say
no. The switch is in Settings, next to what it does, and OFF means no request is
made at all rather than a result quietly discarded. **Check now** still works
when it is off: pressing a button is the consent the preference stands in for.

### What an unpacked user has to do, and the way it goes wrong

An unpacked extension is identified by its **directory path**. So the obvious
upgrade — extract the new zip somewhere convenient, "Load unpacked" from there —
produces a DIFFERENT extension: different id, different origin, empty
IndexedDB. No granted folders, no learned paths, no preferences, and the old
copy still installed beside it. The user lands on the first-run screen having
done the natural thing.

The safe procedure, which the notice spells out as numbered steps:

1. Download the zip from the release.
2. Replace the files **in the folder it was originally loaded from**.
3. `chrome://extensions` → **Reload** on bento/home.

Same path, same id, so the grants and everything else survive. The first-run
screen also carries a note for anyone who already got it wrong, because "an
unpacked install with no folders" is exactly what a botched upgrade looks like
and nothing can detect it from inside the new copy — the data is intact under
the old id.

Note that extracting over an existing folder leaves files a release has since
DELETED. Harmless (the manifest does not name them) but untidy; emptying the
folder first is cleaner, and keeps the path, which is the part that matters.

### To cut a release

```bash
node scripts/pack-webext.mjs
```

That writes two things into `dist/`:

- `bento-home-<version>.zip` — upload to both stores.
- `tray-release.json` — publish at `https://bento.page/releases/home/manifest.json`.

The JSON carries the version, the release URL, and the **sha256 of the zip just
built**. It is emitted rather than hand-written because a copied hash goes stale
in silence, and it is publishable at all because the package is byte-reproducible
— anyone can rebuild from source and confirm the zip they downloaded is the one
that was reviewed.

Bump `manifest.json`'s `version` before packing; the store rejects a re-upload of
an existing version, and unpacked users compare against exactly that number.

## Creating a document, and why it is verified

The `+` button downloads the current release of the chosen app and writes it
into a granted folder. Nothing is bundled — a shell inside the extension would
drift from the real release and be re-reviewed on every update — and as of
2026-08-16 no tray host bundles one, so this is the only way a new document
comes into existence anywhere.

That makes it a path worth being careful on: the thing being written is
executable HTML, landing on the user's own disk, which they will then
double-click and trust. So `src/release.js` earns it rather than assuming it.

1. The manifest is fetched **as text**. It is a signed envelope —
   `{"payload": "<json string>", "sig": "<base64>"}` — and the fields live
   inside the payload string. There is no top-level `url`.
2. The ECDSA P-256 / SHA-256 signature is verified over the payload's exact
   bytes, against the release public key compiled into the extension.
3. The payload's `app` must match the channel it came from. The channels are
   sibling paths on one origin, so a genuine manifest served from the wrong one
   would otherwise hand somebody a different application.
4. The downloaded shell must hash to the `sha256` that signature covers.
5. Only then is a file handle opened. Any refusal writes **nothing** — a
   half-created document is a document somebody opens.

Signature over the pin, pin over the bytes. A signature with no pin verifies a
description of a build; a pin with no signature is a digest chosen by whoever
served the bytes.

`release.js` is a deliberate **mirror** of `kernel/src/update.ts`, not an
import: the kernel is TypeScript that Vite compiles into an app shell, and this
extension ships as unbundled ES modules Chrome loads from disk. Adding a bundler
to share forty lines would cost more trust than it buys, because the uploaded
package would stop being the reviewed source. The price is a maintenance rule —
**if the release key or the envelope format changes in the kernel, change it
here too** — and `scripts/test-webext-release.ts` enforces it: it asserts the
two keys are byte-identical and verifies a real manifest captured from
`bento.page`, with no test seam in the path.

That captured fixture is the point. The first version of this feature read
`manifest.url` off the envelope's top level and threw `the release server did
not offer a build` on every single invocation — the `+` button had never once
worked — and the rig passed throughout, because its fixture was written to the
shape the code expected instead of the shape the server sends.

## Two surfaces

- **Toolbar click → the library** (`src/home.html`): browsing and managing.
  An existing tab is focused rather than duplicated. This only works because the
  manifest declares NO `default_popup` — declaring one makes the click open it
  and `action.onClicked` never fires.
- **`Alt+B`, or right-click in a document → the panel** (`src/panel.html`):
  switching documents while working in one. It was a popup; a popup dies when it
  loses focus, which is exactly when you click into the document you switched
  to.

`sidePanel.open()` must be called **synchronously** inside the gesture that
triggered it (Chrome 116+, this extension's floor). An `await` before it loses
the gesture and Chrome refuses without saying so — which is why the lapsed-grant
notification opens the library instead: it is handled after an await.

## Icons

`icons/icon.svg` is the source of everything visual: the favicon for the
extension's own pages, and the four PNGs Chrome takes for the toolbar action
icon. It carries a corner radius, unlike `home/assets/home-icon.svg`, which is
square because iOS applies its own squircle mask.

The PNGs are exports of it and must be regenerated rather than edited:

```bash
cd home/webext/icons
for n in 16 32 48 128; do
  printf '<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;width:%dpx;height:%dpx}</style>' "$n" "$n" > /tmp/i.html
  sed -n '/<svg/,$p' icon.svg >> /tmp/i.html
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome" --headless \
    --disable-gpu --hide-scrollbars --default-background-color=00000000 \
    --window-size=$n,$n --screenshot=icon-$n.png /tmp/i.html
done
```

Two things `pack-webext.mjs` refuses, both of which have already happened:

- **A PNG with no alpha channel.** The originals were RGB, so opaque squares by
  construction, and no radius anywhere could round the toolbar.
- **An SVG that is not well-formed XML.** This command lives here rather than in
  a comment inside `icon.svg` because an XML comment may not contain a double
  hyphen, and every flag above has one. Pasting it in there made the file
  malformed, and the mark rendered as a broken image on every surface.

## Distribution

**The app stores are the main channel** — Chrome Web Store, Edge Add-ons, and
the others as they come. The unpacked folder here stays supported for anyone who
prefers it.

A store install needs **no Developer mode** and no unpacked folder. What it
still needs is **Allow access to file URLs**: a per-extension user toggle, off by
default, required for content scripts on `file://`, and grantable by no manifest
permission. It is detectable (`chrome.extension.isAllowedFileSchemeAccess()`),
so it should become a guided one-time setup step rather than a silent failure —
not yet built, and that API's MV3 behaviour is unverified.

## Operating it

**The folder grant lapses when the extension reloads.** A reload resets the
service worker and the directory permission commonly drops back to `prompt`.
`background.js` will not request it from there — a service worker has no user
gesture, so the request would be refused, and a save is the wrong moment to
discover that. Open the options page and press **Check**; renewing is one click,
which is what `probe/directory.html` measured.

Every save says which path it took:

```
[bento/home] wrote <file> (<n> bytes) in place
[bento/home] not saving in place: <reason> — falling back to the browser picker
```

Safe-by-default only helps if the safe path explains itself. Without that second
line, a lapsed grant is indistinguishable from the extension not being installed
— which cost a full diagnostic round trip.

## Why an extension and not a web page

`bento/home` was going to do this as an ordinary page. It cannot, and three
measurements in `docs/DECISIONS.md` (2026-08-02) say why:

- A `FileSystemFileHandle` **cannot be delegated across origins** — `postMessage`
  serialises it and the receiver fires `messageerror`. So the origin that
  acquires a handle is the only origin that can use it, and a launcher can never
  hand one to a document.
- Running every document on one shared origin would pool `bento-autosave`
  (plaintext doc JSON, version history) and `bento-member-<docId>` (collab
  private keys) into a store any document could read.
- A **directory** grant behaves differently, and that is the unlock: it survives
  a reload and covers files inside it that were never picked.

An extension changes the shape completely. The document stays on `file://`,
which the browser treats as a unique origin per file — so per-document isolation
is free, and no deck can read another's storage. The extension holds the folder
grant and does the writing.

## The contract is tray's, unchanged

`kernel/src/save.ts` tests one thing — `typeof window.showSaveFilePicker ===
'function'` — and needs only:

```
showSaveFilePicker({suggestedName}) -> { name, createWritable() }
createWritable() -> { write(Blob|string), close() }
```

Same three methods `home/ios` implements over a `UIDocument` bridge. **No
web-side changes**, and every deck ever saved works, including files whose
embedded runtime predates this extension.

One wrinkle that does not exist on iOS: on `file://` in Chrome,
`showSaveFilePicker` **already exists**. So here the bridge REPLACES a working
API rather than filling a gap, and it is deliberately conservative — it only
takes over when the suggested name is the file already on screen. "Save a
copy…", templates, read-only exports and invites all mean *a new file somewhere
you choose*, so they fall through to the native picker untouched.

## Shape

| file | world | job |
|---|---|---|
| `src/page-bridge.js` | MAIN | overrides `showSaveFilePicker`; decides in-place vs native |
| `src/relay.js` | ISOLATED | pure relay, no logic — the two worlds cannot reach each other |
| `src/background.js` | service worker | holds the grant; matches the file; writes |
| `src/status.js` | shared | the two preconditions, read by both surfaces below |
| `src/popup.html/js` | toolbar | says whether a save will land, before one is attempted |
| `src/options.html/js` | extension page | where the folder is granted (needs a gesture) |

The popup and the options page read the same `status.js`, so they cannot tell
the user different stories about whether the next ⌘S will prompt.

Both content-script halves are required: an isolated world can talk to the
extension but not touch page globals; a MAIN world can define
`showSaveFilePicker` but has no extension APIs.

## It depends on `openedFileName()`

The override only fires when `suggestedName` is the file on screen, so it rests
on what `save.ts` passes. For a double-clicked deck there is no handle, and
`openedFileName()` falls back to the URL:

```js
if (fileHandle?.name) return fileHandle.name
const base = decodeURIComponent(new URL(location.href).pathname.split('/').pop() ?? '')
return /\.bento\.html$/i.test(base) ? base : null
```

So `Q3.bento.html` on disk arrives as `suggestedName: "Q3.bento.html"` and the
comparison holds. That fallback shipped in 1.0.12 for an unrelated reason —
"Save offers the file you are looking at" — and this depends on it. If it ever
goes back to naming saves after the deck's TITLE, this extension silently stops
taking over and every save returns to a destination prompt.

Note the `.bento.html` test in that fallback: a deck saved as plain `.html`
returns null, the suggested name comes from the title instead, and the override
declines. Correct, but it means the extension only covers `.bento.html` files.

## The matching problem

A page gives us `/Users/…/Decks/Q3.bento.html`. A `FileSystemDirectoryHandle`
knows its own **name** but not its path, so the grant and the sender cannot be
compared directly. Resolution is two steps, and the second is the one that
matters:

1. find files in the granted tree with the sender's file **name**, and require
   exactly one — ambiguity is declined, never guessed at;
2. ask the directory to **`resolve()`** that candidate, which returns its path
   segments *relative to the grant*, and require the sender's own path to end
   with them.

**Step 1 alone was wrong, and shipped that way.** A name match is not an
identity match. With the grant at `~/Documents` holding
`~/Documents/Clients/Q3.bento.html`, opening a working copy at
`~/Desktop/Q3.bento.html` produced exactly one hit — the sender's own copy is
outside the grant, so it is not a second hit and the ambiguity guard cannot
fire. A save then wrote the Desktop document over the Clients one and never
wrote the file being edited. No attacker required.

**Residual, stated plainly because the API cannot close it.** Nothing exposes
the grant's absolute path, so step 2 verifies a relative *suffix*, not a full
path. A page deliberately placed at `<somewhere-else>/Clients/Q3.bento.html`
still matches a grant containing `Clients/Q3.bento.html`. That is far narrower
than a bare filename — it requires reproducing the victim's folder structure —
but it is not nothing, and it is why the content-script match stays limited
rather than covering every local HTML file.

## Trying it

1. **From a store:** install, then enable **Allow access to file URLs** on its
   card in `chrome://extensions`.
   **Unpacked:** `chrome://extensions` → Developer mode → **Load unpacked** →
   `home/webext/`, then the same file-URL toggle.
2. Open its **options** and grant the folder your decks live in
3. Double-click a `.bento.html` in that folder, edit something, press ⌘S

Expected: it saves with no dialog. Today, without the extension, that first ⌘S
asks where to put the file.

## The tripwire: checking the code bento/home serves

bento/home in the browser (`home.bento.page`, and its frame site) runs code a
server chooses, and no web page can pin its own code. The extension can check
it from outside. On every visit it compares what the browser received with a
list of releases signed with Bento's offline **release key** (the key every
shipped shell trusts), and on a mismatch it warns loudly (a report tab, a
notification that stays until dismissed, a red badge on the tab) and records
the check. It never reloads the page, clears a cache or unregisters a worker:
it reports, nothing else.

**What it observes** (MV3 has no API for a response body in Chrome; only the
debugger protocol has one, behind a banner):

| what | how | where |
|---|---|---|
| the parse | a content script in the isolated world from `document_start` reads each `<script>`'s text as the parser inserts it, before the page's code runs; a script whose text later changes other than by the parser appending is flagged; handlers, `javascript:` URLs, frames, `<base>` and non-CSP `<meta http-equiv>` are flagged; a shadow root (declarative or attached) is flagged when the observer next looks, and at report time on every element it ever walked, even one the page removed. The markup INSIDE a shadow root is not seen | library and frame |
| the element sequence | the tag names of the elements the parser inserts, in order (without html, head and body), which the release list carries for each document: the full report must match one exactly, and every early report carries what is new, so a parse that stops being the start of a listed document is on record as it happens | library and frame |
| an early report | one as the visit starts, then from inside the observer callback each time an element or script is first seen or a script grows, so it leaves BEFORE that script runs; if no full report follows within 10 s (the page navigated away, or never finished), the early report is judged on its own: a script no release lists, or any flag, is a mismatch. A clean start of a listed document left that way (a visit closed mid-load) is 'incomplete', recorded quietly | library and frame |
| the bytes | the content script's `fetch(location, {cache: 'only-if-cached'})`: the navigation's own response from the HTTP cache, with no new request a server could answer differently. Measured: a navigation ANOTHER SITE started (a link, a popup) is cached under a key this fetch cannot reach, and it may read an older page instead; for those (Sec-Fetch-Site, from webRequest) the bytes are not judged and the navigation's Cache-Control header is, so `no-store` cannot hide a change. Measured: it does not pass through the page's service worker. The honest library is sent `no-cache`, which Chrome stores, so on the library without a worker, bytes that cannot be read are a mismatch. Under a worker they are waived only when the worker answered from somewhere webRequest did not see: a worker that answers navigations by navigation preload is seen by webRequest, its response could have been cached, and unread bytes there are a mismatch too (so `Vary: *` cannot hide a change) | library (the frame is opaque) |
| the size | the navigation timing's `decodedBodySize`, whoever served the page; 0 is a mismatch, as is a report sent after 30 s without the parse ending (`complete: false`). `complete: true` means only that the page left the `loading` state in time: a visit cut short also reports it, with a partial size | library and frame |
| the CSP header | `webRequest.onHeadersReceived` (observing, never blocking) for the navigation; under a service worker, which webRequest does not see, the HTTP cache's copy of the header | library and frame |
| a `Refresh` header | the same webRequest record: the honest library and frame never send one, so any `Refresh` header is a mismatch (it sends the tab elsewhere with no markup to flag). Measured: Chromium acts on the header at the load event, before the full report has always left (`Refresh: 0`), and the next navigation then replaces the frame's record. So the first early report, sent at `document_start`, reads the header while the record is still this navigation's; the early report and the full report both carry it | library and frame |
| workers | every registration's script URL must be a worker a release lists; its bytes, fetched now with `no-store`, must be that file | library |
| the worker's cache | every Cache Storage entry, hashed, must be a file some release lists | library |
| the worker's own requests | `webRequest.onSendHeaders` for requests with no tab (`tabId` -1) whose initiator is the library origin: the library's worker. Each must be a GET with no query, to a path some release serves on the library origin, and the worker script (`/sw.js`) only as the browser's own worker-script fetch (type `script`, `Sec-Fetch-Dest: serviceworker`, `Service-Worker: script`); its headers must be ones the honest worker's requests carry, with their values (`Accept: */*`, `Service-Worker: script`, and `Accept-Language` and `User-Agent` as the library's latest navigation sent them; headers no script can set are the browser's). Anything else is a mismatch, recorded and announced on its own (no tab to badge), once per kind of request per session. A request with no initiator is recorded as unverified. The extension's own requests (initiator `chrome-extension://`) and pages' (a tab id) are not the worker's | library |

The library is judged only as a top-level page (it is never framed), and in a
`blob:` or `about:` document of its origin, which it never makes (judged by the origin the browser says it runs in, since an `about:` URL carries none); the frame
page only in a frame. A page with no script and no flag at a path no release
serves (a host's 404) is recorded quietly. Observations are capped (scripts,
flags, cache entries, string lengths); going over a cap is a mismatch. Every
write to the record goes through one chain, so concurrent pages cannot lose
each other's checks.

**The list** is `https://bento.page/releases/home-web/served.json`, on the
release channel rather than on the site it describes: a signed envelope like
the app manifests, typed `bento/home-web/served`, refused if it carries `app`,
with a `serial` that only goes up, and the newest releases first
(`src/tripwire-judge.js` documents the payload; `scripts/lib/home-web-served.mjs`
writes it; `scripts/sign-home-web-served.mjs` signs it, and needs the published
list, or `--first` for the very first one). Bytes that match an older release
are recorded as **outdated**, and announced (quietly) only once the newest
release is more than 72 hours old; a release marked **withdrawn**
(`--withdraw`) is a loud mismatch. A list with a bad signature, the wrong
type, or a reused serial is announced loudly; an older list than the one held
is refused. Before warning about a page the extension fetches the list again,
so a release deployed after its last fetch does not warn.

Loud warnings (a report tab, a notification that stays) come once per origin
per browser session; the badge and the record come every time. If no list can
be fetched for three days, a quiet notification says nothing is being checked,
and the report page always says which list checks run against, or that
home.bento.page has never been checked.

**What it cannot see, or says only quietly:**

- a deploy served only to people **without** the extension, or only to
  requests it can tell apart from a browser's (the worker-bytes fetch is an
  ordinary request, so a targeting server can answer it honestly);
- **a cloaked worker's bytes.** A server can answer the browser's own fetch of
  `/sw.js` (`Service-Worker: script`) with a different worker than the one the
  extension fetches, and the browser installs what it was given; the installed
  copy cannot be read. What the tripwire holds that worker to is its own
  requests (above), with their headers held to the honest worker's and the
  navigation preload header to the browser's `true` (a worker's
  `setHeaderValue` is a mismatch on the page, rule `preload-header`). `Cookie`
  and `Referer` are held to absent: a worker chooses their values
  (`cookieStore.set`, fetch's `referrer`) although no script may set them by
  name, and the honest worker sends neither (the browser's own update check
  names the script's URL as its Referer, and only that is allowed); a
  `Cookie` on a top-level library
  navigation is a mismatch on the page too (rule `request-cookie`; one on a
  framed library document is not flagged), so home.bento.page must set no
  cookie of its own, a CDN's included, and no host under bento.page may set a
  `Domain=bento.page` cookie (it would ride every home.bento.page visit and
  make each one loud). That
  does not verify its bytes, and it sees only what the worker fetches. Without
  making any request, a cloaked worker can change the text and attribute
  values of every page it answers (same length, no new element; measured:
  one text byte changed from the preload response, verdict ok). The CSP and
  Cache-Control the tripwire reads for such a page are the navigation
  preload's, as webRequest saw them, not the worker's answer, so they say
  nothing about what the worker handed the page. What the BROWSER then
  fetches because of such a change is held as well: a library page's own
  requests to its origin (a tab's, not a navigation) are held to the same
  rules as the worker's: GET, no query, a path a release serves, no `Cookie`
  or `Referer` (rule `page-request`; measured: a rewritten
  `<link rel=manifest href="/manifest.webmanifest?s=…">` sent its query in
  Chrome's own manifest fetch, type `other`, with verdict ok before this rule).
  The one request to the tab's own document URL is the tripwire's content
  script re-reading the navigation, so its query and path are the
  navigation's and are not judged; Chrome's default `/favicon.ico` fetch and a
  Referer naming the page itself (a host's 404 page) are the browser's too.
  A NAVIGATION the page starts is held too: a `main_frame` or `sub_frame`
  navigation to the library origin whose initiator is the library origin must
  be GET, with no query, to a path a release serves (rule `navigation`;
  measured: a meta refresh made of two rewritten attribute values, a `Refresh`
  header, and the worker's `WindowClient.navigate()` each sent a query to the
  server in the navigation preload, verdict ok before this rule). The one
  exception is a reload of exactly the URL the tab or frame is on (the
  library's Reload button); typed, reload, back and forward navigations carry
  no initiator and are not judged on that rule. A navigation that ARRIVED by a
  same-origin redirect is held to the same URL rules on the URL it landed on
  and on every redirect target before it (measured: a worker answering a typed
  navigation with `Response.redirect("/?s=…")` sent the query in the
  navigation preload, and the redirected leg keeps the absent initiator; a
  second redirect straight back to `/` landed the page on a clean URL with
  `redirectCount` 2). The tripwire reads the document's own `redirectCount`
  and judges that many of the tab's last navigation legs, never the first one
  the person chose, so a server redirect to a served path with no query stays
  quiet. The tab's leg list holds a whole chain (Chromium follows at most 20
  redirects; the list keeps 24 legs), a page whose own navigation lost a leg
  to that list's eviction is a finding of its own, and navigations the library page
  started after it landed (a worker's `WindowClient.navigate()`, measured to
  carry the library's initiator) are left to the navigation rule rather than
  counted as redirect targets. Not covered: a redirected navigation that commits no document (the
  worker answers it with a 204, a download or a network error page; measured:
  the query reached the server, no finding; accepted for launch 1, since the
  library visibly fails to open), and a redirect through another origin (the
  browser then reports no redirect, and the bytes reach that origin first). A page request the worker answers itself
  never reaches webRequest, and its bytes reach only the worker. The worker
  can still pass data out through which of the allowed requests it, or the
  page, makes, and when (a covert channel). Its requests, and the page's, to
  **other origins** are
  not seen at all: the extension has no host permission there (measured), and
  asking for one is a store-listing change;
- **the code runs first.** The tripwire reports what was parsed; a hostile
  script has run by then, and nothing is prevented. A page that leaves after
  a script or flag the observer saw is still on record (the early report);
- **a script inside a declarative shadow root** runs before the observer can
  see it (attaching the root changes nothing it watches). The visit is still on
  record: a parse that stopped being a listed document's start is a mismatch,
  and a shadow root is flagged by the next look the parse gives the observer
  (measured in every shape the rig tries) and again by the full report;
- a visit cut short that is the clean start of a listed document is recorded
  quietly, so a change to page TEXT only, in a visit cut short, is not seen;
- under a **service worker**: response headers the worker changes (the CSP is
  read from the HTTP cache, not from the worker's answer, and when the network
  sent `no-store` there is no cached copy and no CSP check at all), and a change to page
  TEXT only (no script, no handler, the same length) while the network again
  serves the honest worker script;
- a navigation **another site started** (a link or a popup from outside
  bento.page, including from a `file://` document or a popup a document
  opens): its bytes cannot be read (above), so a same-length change that the
  parse does not flag is not seen: text and attribute values. Added
  elements are not in that set, because the element sequence catches them.
  The server can tell these visits apart (Sec-Fetch-Site), so it can serve
  such a change to them alone; scripts, handlers and the other flags are still
  caught on them;
- **response headers other than the CSP, Cache-Control and `Refresh`**
  (COOP, `Link` and the rest) are not checked, and under a service worker the
  `Refresh` header is not seen either (webRequest does not see the worker's
  answer);
- the **frame page's bytes**: it is an opaque origin, so its scripts, markup,
  size and CSP header are checked, and a same-length change to its text is not;
- a **rolled-back** list is refused but only recorded; a fresh install that
  cannot fetch a list checks nothing, said quietly after three days;
- loud warnings come once per CLASS per origin per session: "unverified" (the
  bytes, the size or a cache could not be read, the parse never ended) and
  "tampered" (anything else), so a finding of the first kind never silences
  one of the second; a second finding of the same class gets the badge and the
  record, not another tab;
- `blob:`/`about:` documents are observed from Chrome 119
  (`match_origin_as_fallback`); before that the early report still records the
  script that made one;
- anything on a site it does not watch: until the frame site's domain is
  chosen and named in `src/tripwire-config.js` and `manifest.json`, the frame
  page is not checked;
- Firefox and Safari: the extension is Chromium-only.

### The sign-in host

The tripwire also watches the bento/id sign-in host
(`https://signin.id.bento.page`), against a list of its own:
`https://bento.page/releases/id-signin/served.json`, typed
`bento/id-signin/served`, signed with the same release key
(`scripts/lib/signin-served.mjs` writes it from `server/signin`, whose worker's
file map is the whole site; `scripts/sign-signin-served.mjs` signs it). The
host deploys on its own cadence, so it is never an entry in bento/home's list,
and neither list is accepted in place of the other. It is judged as a top-level
page, with the same parse, element-sequence, bytes, size, CSP and Cache-Control
rules as the library; it has no worker (`worker-src 'none'`), so any worker
registered there is a mismatch, and its bytes come from the navigation. Most of
its code is in modules its pages import, which no `<script>` names, so on this
host the content script also reads back every file the page loaded from its own
origin (resource timing, observed from `document_start`) and each must be a
file the release serves, byte for byte. A file fetched after the report (a
later dynamic import) is not seen.

The rigs: `scripts/test-webext-tripwire.ts` (no browser),
`scripts/test-webext-tripwire-browser.mjs` (the unpacked extension in
Chromium, with the build's own worker and fixture workers) and `scripts/test-webext-tripwire-mutants.mjs`
(a mutant per rule, each red on its row).

## What is unverified

Everything below needs the extension actually loaded — none of it is testable
from a page, and permission-gated behaviour reports `denied` under automation
(`working/design/home-design.md` §3.2, a trap that already produced two wrong
conclusions).

~~1. Can an MV3 service worker `createWritable()` on a stored directory
handle?~~ **YES** — measured 2026-08-02. No offscreen document needed.

~~2. Do MAIN-world content scripts run before the deck's runtime?~~ **YES** —
the override was in place before `save.ts` read it.

~~3. Does file-URL access work?~~ **YES**, with the per-extension toggle enabled
by hand.

4. ~~THE EXPORT PATHS~~ **BOTH BUGS FOUND, 2026-08-02.**

   **(a) "Save a copy…" overwrote the open deck.** Not a bad threshold — the
   discriminator does not exist. `saveFile(doc, forcePicker)` reaches the same
   call with the same arguments for both intents. Override disabled until
   `save.ts` makes intent explicit.

   **(b) View-only and present-only copies stopped saving.** Once a save
   returned one of our handles, `save.ts` kept it and later passed it back as
   `startIn`, where the native picker requires a real `FileSystemHandle` — it
   threw `TypeError`, and `pickHandle` rethrows anything that is not
   `AbortError`. Fixed: `forNative()` strips any `startIn` that is not a genuine
   handle before calling through. **A polyfilled handle must never escape into
   an API that needs the real thing** — the general lesson, and the reason to
   audit every other value this bridge hands back.

   The original text follows, because the reasoning it records was wrong in an
   instructive way:

   **THE EXPORT PATHS — untested, and the failure mode is destructive.** The
   override fires only when `suggestedName` is the file on screen. If that
   comparison is wrong in the other direction, "Save a copy…", presentation
   packages, read-only copies, templates and invites would **silently overwrite
   the open deck** instead of creating a new file: no dialog, no warning,
   original gone. `save.ts` passes `suffix` for those and `openedName` is
   nulled when a suffix is present, so it *should* decline — but "should" is
   what the first three probes in this arc each disproved.

5. Autosave write-back and self-update, which route through the same function.

## What the assistant may read on the web

With "read web pages" allowed, the assistant reads a page only when its
address is one the person typed in the conversation, or one a search returned
during that request. It never reads an address the model composed or the
document named. Redirects are followed one hop at a time, and each address is
checked before it is requested. Where the browser hides a redirect's target,
only an `http` → `https` upgrade of the same address is followed.

The checks look at host NAMES, not the addresses they resolve to: a public
name whose DNS answer is a private or local address passes them. An
extension cannot resolve a name before fetching it, so the practical bound
is the reading rule above. The only pages read are ones the person or a
search chose, and what comes back reaches the document only through the
page's own gated patch.

## Not this

**Firefox** implements no File System Access API at all, and its extensions
cannot write arbitrary files either; that needs native messaging with a native
helper. Firefox stays download-a-copy.

**Safari** likewise has no FSA, and a Safari Web Extension ships inside a native
macOS app anyway — so Safari's answer is `home/macos`, not this.
