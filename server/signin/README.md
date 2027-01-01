# bento/id sign-in host

The only web page that runs passkey ceremonies for the bento/id relying party
`id.bento.page`. Working name **`signin.id.bento.page`**; the name is the
maintainer's to settle, and changing it means changing `wrangler.toml`, the
origin list the verifiers accept, and `check-hosting.mjs`.

| host | what it is |
|---|---|
| `id.bento.page` | the directory (`server/directory/`). It is the rp, and it never runs a ceremony |
| `signin.id.bento.page` | **this**: a few static pages, no document code, no directory key |
| `home.bento.page` | bento/home. It cannot use rp `id.bento.page` (the browser refuses), so it asks this page |

## What it does

bento/home generates a browser key `W` and a key-agreement key `kx`, opens this
page in a popup, and sends it one message. This page shows its own consent
screen, runs one passkey assertion when the person approves, hands it to the
directory, and posts the directory's answer back.

```
home  → S     window.open('https://signin.id.bento.page/')
S     → home  { t: 'ready' }                       targetOrigin 'https://home.bento.page'
home  → S     { t: 'enrol', W, kx, label }         exactly these four keys
S     → id    POST /v1/web/challenge { address }, then /v1/web/enrol { text, rq, assertion }
S     → home  { t: 'enrolled', wdev, watt }        (or { t: 'cancelled' } / { t: 'failed' })
```

`W` and `kx` are raw uncompressed P-256 points in base64url; `label` is 1–40
characters, none of them a control or format character (bidi controls
included), private-use, unassigned, a line or paragraph separator,
default-ignorable, or the braille blank.

## The rules (each has a rig row)

1. A request is accepted only when `event.origin === 'https://home.bento.page'`
   **and** `event.source === window.opener`; one request per window (a second
   message voids the first, also when it arrives while the first is still
   being checked); and it is exactly `{t:'enrol', W, kx, label}`.
2. Every reply goes to the literal origin `https://home.bento.page`, never `'*'`
   and never a value from a message or the URL.
3. Nothing is read from the page's own URL.
4. Opened without an opener (`noopener`), it refuses and does nothing.
5. It never makes an account change because its opener asked: no roster add or
   remove, no deletion, no sign-out, no WebAuthn Signal API call. Account
   changes start only from this host's own pages, by the person (below).
6. `rq`, the opener origin the directory logs, is `event.origin`.
7. The consent screen shows the opener's origin, the account this host has
   saved (from its own storage, never from the request: the certificate names
   the account, so with none saved the page asks for nothing and says so), and
   the label marked as chosen by bento/home. It says to approve
   only if you just asked bento/home to sign in, and it never claims the key is
   this browser's: the page cannot know that. The origin, the account and that
   sentence are in view; the label, the fingerprint and what the page cannot
   check stand behind "More about this".
8. With no account saved it leads on to `/account`, in the same window. It never
   leads back by itself: bento/home asks again, with new keys.

## The host's own pages

Everything that changes an account starts here, from the person's own button
press, never from a message. These pages answer no message and post none.

| path | what it does |
|---|---|
| `/setup#v=1&e=<address>&t=<token>` | a mailed setup link (G13): make a passkey for the address; the account is ready with it. Its last page leads on to bento/home (`/#id`: one constant word, nothing of the account) |
| `/reset#v=1&e=<address>&t=<token>` | a mailed reset link: make a new passkey; the reset waits 72 hours at the directory |
| `/account` | ask for a setup link (first, for a browser with no account here); sign in on this host; ask for a reset link; see the account's passkeys, add one, remove one; sign out every browser; stop a waiting reset; ask for the account's deletion |

The rules (`public/account-client.js`; each has a rig row):

1. **The fragment is the only thing read from a URL**, on the two link pages
   only, in the directory's link format (`server/directory/src/links.js`):
   exactly `v`, `e` and `t`, once each, `v=1`, a 43-character token, an ASCII
   address, and no query string. It is taken out of the address bar and the
   history entry before it is read (the browser's own history still records the
   link, so an opened, unused link stays usable from there until it expires).
   Opening a link sends nothing.
2. **`bento-id-account` is written in one place**, `remember()`, and only with
   the address the directory answered: after verifying a passkey assertion made
   on this page (`signInHere()`), or after a setup this page completed
   (`setUpAccount()`: the answer must be the first head of the link's account,
   with one passkey, over the challenge of this very request; any other answer
   counts as none). Never from a URL, a message, a typed address or a link. A
   setup that failed or was stopped half way writes nothing. It asks for the
   new passkey once: one that was not kept shows in the sign-in window, which
   then leads to the reset. A reset writes nothing: its passkey is not on the
   account until the reset takes effect.
3. **Passkeys**: rp `id.bento.page`, ES256 only, discoverable, user
   verification required, attestation `none`. The user handle is
   SHA-256(`bento-dir/1/addr\n` + address), the account's storage name at the
   directory, then 16 random bytes: a discoverable sign-in finds the account
   by it, and the random tail keeps a reset's new passkey from overwriting an
   older one on the same authenticator.
4. **A raw challenge is the directory's sealed 40-byte one**, never 32 bytes:
   a statement's WebAuthn challenge is its 32-byte SHA-256, so an assertion
   over a raw challenge cannot pass as one over a statement.
5. **Sign out everywhere** is a member's assertion over `wout.` for the
   account this host is signed in to, after a confirmation screen that names
   it.
6. **Stop a waiting reset** is a member's assertion over the kernel's `vrs.`
   text for the reset the directory showed, after a confirmation screen that
   says when it was asked for and when it would take effect. `vrsText` is the
   kernel's `buildVrs`, byte for byte (rig row). The directory judges the
   account's age, the signer and the proof; the page only names the refusal.
7. **Your passkeys** (`passkeysOf`, `makePasskey`, `approvePasskey`,
   `removePasskey`), over the routes the directory already has. `rosText` is
   the kernel's `buildRos`, byte for byte (rig row).
   - **A change starts with a passkey of the account** used on this visit; the
     page keeps which one, and what that sign-in's answer told the person about
     their own passkeys, in memory only.
   - **Add:** the new passkey is made first, then that one approves. Each prompt
     has its own button. A closed second prompt has sent nothing, and the same
     screen offers it again; the directory hears of a new passkey only in the
     approved request. Then it waits, and is shown as waiting, never as added.
   - **Remove:** never the last passkey that can sign. The one used on this visit
     goes at once, any other waits; the confirmation says which.
   - One change at a time: while one waits the page offers no other, and the
     directory refuses one.
   - **Dates and origins** come with the answer to a sign-in, so they are shown
     once a passkey was used on this visit, in the mails' words; one the
     directory has no record of says "not known". Every passkey of the account
     is excluded when a new one is made. The public answer has none of it.
   - **A lost answer is never "nothing changed"**: once the request is sent, only
     the directory's own refusal says so.
   - The page has words for a directory that answers `incident` to an addition.
8. **No recovery code on the web** (X7): no page makes, shows, asks for or
   mentions one. What a browser-only account loses (X3) is said once the app and
   the recovery code exist.
9. **Delete this account** is a member's assertion over the kernel's `adel.`
   (`adelText`, which the directory rig checks writes exactly what the
   kernel's `buildAdel` writes) for the account this host is signed in to,
   after a confirmation screen that names it and says it waits 72 hours.
   Every refusal the directory can give before the passkey prompt comes before
   it (no account, deleted, a change already waiting, the route not live), so
   no ceremony runs for a request that cannot be taken. An opener's message
   never starts one (rule 5 above). Deleting without a passkey is not built.
10. **The page acts only on the account it names.** If another tab signed in as
   somebody else meanwhile, the next press shows that account instead.

## Directory routes for the pages

`public/account-client.js` is the pages' seam. The routes the directory has
are used as they are: `/v1/roster/setup/start`, `/v1/roster/reset/start`,
`/v1/roster/challenge`, `/v1/roster/setup`, `/v1/roster/request`, `/v1/roster/reset`, the roster
read `GET /v1/roster?e=` and `/v1/roster/reset/void`, for a deletion
`/v1/roster/delete/challenge` and `/v1/roster/delete`, and the four below,
whose contract, check by check, is
`scripts/lib/id-signin-directory-stub.mjs`, which the rigs run against:

| route | request | answer |
|---|---|---|
| `POST /v1/web/signin/challenge` | `{}` | `{nonce}`, sealed, 40 bytes, audience `signin` |
| `POST /v1/web/signin` | `{nonce, assertion}` | `{address, passkeys}` of the account whose live passkey made it: `passkeys` is `[{pub, credId, addedAt, how}]`, for the person alone |
| `POST /v1/web/signout/challenge` | `{address}` | `{nonce, at}`, audience `signout`, bound to that account |
| `POST /v1/web/signout` | `{text, assertion}` | `{ok: true, at}`; every browser certificate of the account is revoked |

The `wout.` text (`wout.<b64u(address)>.<at>.<nonce>`) is the kernel's
layout (`kernel/src/roster.ts` `buildWout`). The directory accepts at most a
few sign-outs per account a day, across every member and IP (security's D-W2
on #962), and answers 429 `rate-limited` past that. A directory that cannot
sign browsers out answers 501 at `/v1/web/signout/challenge`, before any
passkey prompt; the page then says signing every browser out is not
available yet.

## Phone approves this browser (route D): designed, not built

Route D enrols a browser key with an app's approval instead of a passkey
prompt. It runs **no ceremony, so it does not run on this host**: bento/home
generates W and kx, shows a short code, and the person types that code into
the Bento app (a native app, not a page, so G13 holds). The app reaches the
browser over link v1's slot transport, shows the label and key fingerprint,
and on approval signs the `wdev.` text with its consent key: a `cns.` of
purpose `web-add`, audience `dir`. The directory verifies it against the
account's ripened consent key, logs, mails, and countersigns `watt.`. A
hostile bento/home cannot complete it alone. It needs:

- kernel #949 merged: `cns.` purpose `web-add`, `wdev.` with `via` `cns`, and
  `verifyDevice` taking that branch;
- a directory route that verifies the `cns.` (contract to write with that
  PR) and an enrolment log entry naming the approving app;
- link v1's slot transport reachable from bento/home in a browser;
- the app's approval screen on each native host.

## Headers (set by `src/worker.js` on every response, 404s included)

- `Content-Security-Policy: default-src 'none'; script-src 'self'; style-src 'self'; connect-src https://id.bento.page; worker-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'; require-trusted-types-for 'script'; trusted-types 'none'`
- `X-Frame-Options: DENY`, `X-Content-Type-Options: nosniff`, `Referrer-Policy: no-referrer`
- **No COOP on the sign-in host; bento/home at most `same-origin-allow-popups`.** Measured in Chromium and Chrome:
  `same-origin` **and** `same-origin-allow-popups` on this page both cut
  `window.opener`, and the protocol dies. bento/home may send at most
  `same-origin-allow-popups`. (`scripts/test-signin-host-coop.mjs`.)
- No `/.well-known/webauthn`, here or on `id.bento.page`. Only the paths in
  `src/worker.js` `FILES` exist; everything else is a 404.

## The popup's directory seam

For the popup, `public/directory-client.js` is the only file that knows the directory's API:
its origin, the two routes, the request and answer shapes, and the text the
passkey signs, which is the kernel's `wdev.` (`kernel/src/devices.ts`; the
rig compares it with the kernel's own builder):

| route | request | answer |
|---|---|---|
| `POST /v1/web/challenge` | `{address}` | `{nonce, at, rosHash}`: a single-use challenge bound to the account, the directory's time for it (the certificate's ceremony time, from which its 7-day cap counts), and the hash of the account's current roster head |
| `POST /v1/web/enrol` | `{text, rq, assertion}` | `{ok: true, wdev, watt}`, where `wdev` is exactly `text` |

The directory must allow CORS from this origin on those two routes. Bodies
are JSON sent as `text/plain`, so there is no preflight.
`scripts/lib/id-web-directory-stub.mjs` states every check the directory
makes, in order, and the rigs run against it until the directory's routes
exist.

## Deploy (the maintainer's, never CI)

The host is deployed with **its own credentials**, which can change nothing
else: not bento.page, not bento/home, not the directory. On Cloudflare,
Workers permissions are per account, so this means a separate account.

**Settle first how that account gets the hostname.** `wrangler.toml` asks for
`signin.id.bento.page` as a custom domain, which works only in the account that
holds the `bento.page` zone, so in a separate account the deploy as written
fails at that step. Giving the other account a zone of its own for the name
(a subdomain zone) needs Cloudflare's Enterprise plan. Without it: another host
that can set these headers, reached by a DNS record; or Cloudflare for SaaS (a
custom hostname on a domain the second account owns, a CNAME in `bento.page`),
with the route in `wrangler.toml` changed to match. Neither has been tried
here: try it on a throwaway name first. The `bento.page` zone's login needs the
same care as this host's.

**Order.** The directory is deployed first (`server/directory/README.md`, "The
first deploy"): these pages do nothing without it, and the check below asks it
for `/.well-known/webauthn`. bento/home comes after this host.

**Before every deploy, its signed list.** The extension's tripwire checks this
host against `https://bento.page/releases/id-signin/served.json`; a deploy the
published list does not hold makes every tripwire warn. On the maintainer's
machine, with the release key, then published with the site:

```sh
node scripts/sign-signin-served.mjs --out <site>/releases/id-signin/served.json --first                                  # the very first
node scripts/sign-signin-served.mjs --out <site>/releases/id-signin/served.json --held <published>/releases/id-signin/served.json   # every later one
```

Then, from the same commit, logged in to **this host's** account (`npx wrangler
login`; `npx wrangler whoami` names it), not the directory's:

```sh
cd server/signin
npx wrangler deploy
node check-hosting.mjs                                   # every deploy, against the live host
node check-hosting.mjs --home https://home.bento.page    # once bento/home is hosted
# then list the zone's records under id.bento.page in the DNS provider (below)
```

`check-hosting.mjs` reads headers and DNS and changes nothing. It checks a
strict CSP, `X-Frame-Options` and `nosniff` on every response; no COOP that
cuts the opener (here: none or `unsafe-none`; on bento/home: at most
`same-origin-allow-popups`); no `/.well-known/webauthn` on this host or on
`id.bento.page`; only the host's own paths; `worker-src 'none'` stated, not
left to fall back to `script-src 'self'`; Trusted Types with no policy; and that there is no wildcard name under
`signin.id.bento.page` or `id.bento.page`. It exits non-zero on any failure, and ends with `N/N hosting rows
passed`. A certificate for a new name can take some minutes: `no answer` right
after the first deploy is that; run it again.

**By hand, every deploy:** DNS cannot list explicit names (there is no zone
transfer), so the check above catches a wildcard but not, say, a forgotten
`test.id.bento.page`. Every name under `id.bento.page` can use, and wipe, the
passkeys. So the maintainer also lists the zone's records under
`id.bento.page` in the DNS provider (its dashboard or API) and confirms that
only `id.bento.page` and the sign-in host exist.

## Local

```sh
node server/signin/local.mjs              # the worker on http://127.0.0.1:8789/ (headers only)
node server/signin/check-hosting.mjs --origin http://127.0.0.1:8789 --local
```

A passkey ceremony cannot run locally: only a page on `id.bento.page` or under
it may use that rp. The browser rig routes the real names to the worker in
process instead.

## Rigs

- `node scripts/test-signin-host.mjs`: the worker, the page-source rules, and
  the hosting check (passes on the real worker, fails on stand-in servers
  that break a hosting rule).
- `node scripts/test-signin-host-browser.mjs [--chrome]`: the popup protocol,
  the consent screen, framing, COOP and the rp rows, in Playwright's headless
  shell and in Google Chrome, every WebSocket blocked, a row per rule.
- `node scripts/test-signin-host-engines.mjs [--chrome]`: the rows that need
  no passkey in every engine, WebKit included: back-to-back requests, the
  refusals, every label case, and the consent screen's claims.
- `node scripts/test-signin-host-coop.mjs [--chrome]`: which COOP values keep
  the protocol alive, in Chromium, Chrome and WebKit.
- `node scripts/test-signin-host-pages.mjs [--chrome | --webkit]`: the host's own
  pages against the real directory, a
  CDP virtual authenticator in Chromium and Chrome; WebKit runs the rows that
  need no passkey.

Not covered yet: Safari on a device (popups open as tabs there; whether a
mailed link opened in Mail's in-app browser can make a passkey), real
authenticators, and the redirect variant (not designed).
