# Releasing a Bento app

Releases are cut **locally** — the signing key never leaves the maintainer's
machine, and the signed bytes are exactly the served bytes (no CI rebuild can
drift from the manifest hash). Shipped files check
`https://bento.page/releases/<app>/manifest.json` (at launch, and on demand)
and verify the manifest signature against the public key embedded in every
shell.

**One release builds one app.** `scripts/apps.mjs` is the registry — three apps
today, each with its own directory, shell name, changelog, tag prefix, app id
and manifest path:

| app | `--app` | tag | manifest | GitHub release title |
|---|---|---|---|---|
| bento/slides | `slides` (default) | `vX.Y.Z` | `/releases/slides/manifest.json` | `bento/slides vX.Y.Z` |
| bento/spaces | `spaces` | `spaces-vX.Y.Z` | `/releases/spaces/manifest.json` | `bento/spaces spaces-vX.Y.Z` |
| bento/dash | `dash` | `dash-vX.Y.Z` | `/releases/dash/manifest.json` | `bento/dash dash-vX.Y.Z` |

dash's first published release is 0.3.0. The tags `dash-v0.1.0` and `dash-v0.2.0`
mark stages of its development: they have no GitHub release and no manifest.

The steps below are the same for all three; where an app differs, the registry
says so rather than this file. `scripts/test-release-apps.mjs` pins the
registry against the tree (CI runs it), and
`scripts/test-release-channel.mjs` rehearses a whole release with a throwaway
key it generates and discards — including the refusals, which is the half that
matters. Neither needs the signing key.

## One-time setup

1. **Signing key** (already done): `node scripts/keygen.mjs` →
   `~/.bento/release-key.json`. Keep an offline backup (password manager or
   printed). Losing it orphans the update channel for every shipped file;
   leaking it hands the update channel to an attacker. Never commit it, never
   put it in CI secrets.
2. **Two repos, BOTH PUBLIC**: `nyblnet/bento` (this repo, `main` only) +
   `nyblnet/bento-site` (the published site — a sibling clone at
   `../bento-site`, deployed by Pages from its `main` branch, root). They are
   separate so release artifacts never enter the source repo's history, not for
   secrecy — this is an open-source project and the source repo is world
   readable, including its full history.

   Said plainly because the stale wording here ("source stays private until
   launch") outlived the launch and was believed: a 2026-08-09 audit treated
   this repo's history as private on the strength of it, and had to be
   corrected by an anonymous fetch returning 200. **Nothing in a commit is
   private.** The signing key, the guestbook admin token and the room owner
   keys stay out by `.gitignore` and by never being committed — never by
   repository visibility.

   The `CNAME` file in the site sets the custom domain; after the certificate
   is issued, tick *Enforce HTTPS* (mandatory for `.page` anyway).
3. **A browser for the pins gate.** `release.mjs` won't sign until it has
   checked the release's pins in a real browser (below), so the release machine
   needs Playwright and Chromium, pinned outside the app packages as CI does:

   ```sh
   npm install --prefix ~/.bento/browser --no-package-lock playwright@1.61.1
   ~/.bento/browser/node_modules/.bin/playwright install chromium
   export PLAYWRIGHT_MODULE=~/.bento/browser/node_modules/playwright/index.mjs
   ```

   Or point `CHROME_PATH` at an installed Chrome. Without either, the release
   stops before anything is signed. There's no unchecked path.
4. **DNS at the registrar** for the apex `bento.page`:
   - `A` records → `185.199.108.153`, `185.199.109.153`, `185.199.110.153`, `185.199.111.153`
   - `AAAA` records → `2606:50c0:8000::153`, `2606:50c0:8001::153`, `2606:50c0:8002::153`, `2606:50c0:8003::153`
   - Optional `www` `CNAME` → `<user>.github.io`
5. **Verify the domain on GitHub** (Settings → Pages → Verified domains: add
   the `_github-pages-challenge-<user>` TXT record it gives you). This
   prevents Pages domain takeover if the site is ever unconfigured.

## Cutting a release

0. **Get the CHANGELOG right first — it is not just prose any more.** The
   first EIGHT bold lead-ins of the version's section go into the SIGNED manifest
   (`notesFrom`), and shipped files show all eight inline in the About dialog
   while the reader decides whether to update. (Files older than 1.0.13 show
   `notes`: the first six.)

   **Each app has its own changelog** (`scripts/apps.mjs` → `changelog`):
   slides reads the root `CHANGELOG.md`, spaces reads `spaces/CHANGELOG.md`,
   dash reads `dash/CHANGELOG.md`.
   Every app read the root one until 2026-08-03, which would have signed
   slides' release notes into a spaces manifest and shown them to every spaces
   user. `scripts/test-release-apps.mjs` now pins the distinctness, and:

   ```sh
   node scripts/release.mjs --app spaces --print-notes
   ```

   prints exactly what would be signed and exits, touching nothing. Run it.
   The notes are the one artifact with no way back — they are inside the signed
   envelope, and re-signing a version is refused by the monotonicity check.

   So:
   - lead with what the release IS (features), not the last thing merged —
     entries otherwise sit in merge order and a stray fix ends up introducing
     the release;
   - write lead-ins that carry information on their own, since in the dialog
     the lead-in is ALL the reader gets;
   - drop entries for bugs introduced AND fixed inside the same unreleased
     cycle. Check with `git merge-base --is-ancestor <fix-commit> <last-tag>`:
     if the bug never shipped, announcing it tells people about breakage they
     never had. The commit history is the record for those.

1. Bump **that app's** `package.json` version — `slides/package.json`,
   `spaces/package.json` or `dash/package.json` (it becomes `APP_VERSION` in
   the shell and the manifest version — single source of truth). Apps version
   independently. **Bumping the version stales `schema/*.json`** — the
   generated schema carries the version — so run `node scripts/build-schema.mjs`
   and commit `schema/slides.json` plus the new `schema/slides-<version>.json`
   in the same PR, or CI's "Schema is current" step goes red. Earlier
   `slides-<version>.json` copies stay: they are the pinned URLs old files may
   point at.
2. Land it and tag. `main` is branch-protected and requires a pull request, so
   the bump CANNOT be committed directly — open a small PR for it, merge, then
   tag the merge commit.

   **Tags are per app**, from the registry's `tagPrefix`. Slides keeps the bare
   `vX.Y.Z` form it has used for 23 releases; every other app is prefixed:

   ```sh
   git tag vX.Y.Z <merge-sha>          # slides
   git tag spaces-vX.Y.Z <merge-sha>   # spaces
   git tag dash-vX.Y.Z <merge-sha>     # dash
   ```

   Slides is at 1.0.x and the others start at 0.x, so an unprefixed tag would
   sort into the middle of slides' history and claim a version slides can never
   use again. `publish-site.mjs` derives the tag from the same registry field,
   so the tag you push and the release it creates cannot disagree.

   **Build from a clean checkout of that tag**, not from whatever the main
   working tree happens to be on. Several sessions may have their own branches
   and uncommitted work there, and `git checkout <tag> -- .` in the wrong tree
   is destructive:

   ```sh
   git worktree add /tmp/rel vX.Y.Z --detach
   ```
3. **Push the tag now, before publishing.** The GitHub release is created *for*
   a tag, so the tag must exist on the remote before step 5 can run — publishing
   first leaves the site live with no release, which is what happened cutting
   v1.0.12:

   ```sh
   git push origin vX.Y.Z
   ```

   Do NOT use `git push origin main --tags`: it also pushes every local tag,
   including scratch ones (a `backup/…` tag from a history rewrite escaped this
   way and had to be deleted from the remote).

4. `node scripts/release.mjs [--app slides|spaces|dash]` — builds, signs,
   assembles `./site/` (CNAME, landing page, live demo, download, signed
   manifest, language packs + their signed index). `--app` defaults to
   `slides`. It finishes by printing the exact tag-push and publish commands
   for the app it just built.

   Before it signs, it derives the release's **pins** from the release's own
   bytes (`scripts/derive-pins.mjs`): the hashes of its code blocks, its loader
   and its preview remover, taken from a file the release itself saved through
   ⌘S. It then boots the release under the CSP a host will serve it with, while
   driving its UI. Any mismatch, or any script refusal beyond the loader's two
   designed fallbacks, stops the release. The pins go into the manifest
   (additively: shipped shells ignore them) and into the app's signed
   **release history**, `releases/<app>/history.json`. That cumulative list
   lets a host verify a file saved by ANY genuine release, not only the newest.
   The history only grows: `sign-history.mjs` verifies the published one, adds
   this release, and refuses an older version or a changed entry.

   **Marking an earlier release unsafe** (the security floor): when this
   release fixes a known security problem in earlier ones, pass
   `--mark-unsafe <version> --ref <advisory id>` (repeatable; one `--ref` for
   all, or one per mark). The history then marks each as fixed by this release,
   and a host that enforces marks won't start a marked release's code: its
   files open in the newest release instead. **Only bento/home in a
   browser enforces them**, from the first build that carries its floor checks
   and against the history it holds when a file opens, so deploy such a build
   before signing a first mark.
   The browser extension and the native hosts don't yet, and each must before
   it launches; a file opened directly in a browser is never affected. The
   newest release can never be marked, and a mark is permanent: no later
   history can drop or change it. If the fixing release turns out to have a
   problem too, a later release marks it the same way.

   Unknown flags and `--flag=value` are refused, so a misspelt mark never
   passes for a signed one. Before anything is signed, a release also compares
   the `../bento-site` clone's history with the live one and stops if the clone
   is behind (or the live one can't be fetched): update the clone first.

   The FIRST history is backfilled from every earlier signed release, found in
   the history of the `../bento-site` clone (`scripts/backfill-history.mjs`).
   Each shell is checked against its own signed manifest before it's pinned.
   That needs the clone's FULL history, so don't use a shallow clone. Releases
   from before the runtime shipped compressed (slides < 0.7.0) can't be pinned,
   and stay unknown to hosts.

   It also stamps `site/.bento-release.json` with the app and version it
   staged. `publish-site.mjs` reads that to name the tag, the release title and
   the shell it attaches — all per app, and all silently wrong if it guesses.
   The marker is never mirrored to the site.

   **One release builds one app.** `site/` is mirrored authoritatively, so the
   script SEEDS it from the published tree first and overwrites only what this
   build produces — that is what stops a spaces release from deleting slides'
   signed shell, manifest and 22 language packs, which shipped files fetch by
   frozen URL and cannot recover.

   It therefore needs the published tree beside this repo (`../bento-site`, or
   `BENTO_SITE_DIR`) and **refuses without one**. Pull it before releasing, or
   you will restore a stale copy of every app you are not building. The very
   first release of a brand-new site is the one exception:
   `--allow-missing-published`.

   The shared site — landing, gallery, agent guide, skills, `/help`, `/q`, 404,
   guestbook — is slides-derived and rebuilt only by a slides release. Every
   other app leaves the published copies untouched.
5. Publish `./site/` to the public site repo — one step:

   ```sh
   node scripts/publish-site.mjs "release vX.Y.Z"
   ```

   **From a `/tmp` build worktree, set the destination explicitly.** The script
   resolves `../bento-site` relative to the repo root, so from `/tmp/rel` it
   looks for `/private/tmp/bento-site` and stops:

   ```sh
   BENTO_SITE_DIR=~/devel/bento-site node scripts/publish-site.mjs "release vX.Y.Z"
   ```

   **Build anywhere; publish from a path under `~/devel`.** The shell picks
   the `gh` profile by directory (a chpwd hook), and a job or temp worktree
   — `/tmp/rel`, a tool’s scratch directory — maps to the WORK profile,
   which cannot create a release on this repo. `publish-site.mjs` checks the
   active `gh` account against the repo owner **before it mirrors anything**
   and, on a mismatch, prints the exact command to run from `~/devel/bento`
   and exits non-zero. Three releases were created by hand before this check
   existed because the site went live first and the release step failed
   after. So: `cd ~/devel/bento` (or any checkout under `~/devel`) and run
   the publish from there, pointing `BENTO_SITE_DIR` at the site repo. A
   collaborator with release rights who is not the owner can be allowed with
   `BENTO_RELEASE_ACCOUNTS=name1,name2`. The repo owner is read from the
   `origin` remote — of the checkout, or of the main gitdir when the checkout
   is a worktree (a detached release worktree included). A checkout with no
   remote at all is **refused**, not skipped; `BENTO_RELEASE_OWNER=<owner>`
   is the way out for a copied tree.

   This mirrors the assembled `site/` tree into `../bento-site` (or
   `$BENTO_SITE_DIR`) and pushes it. **`site/` is fully generated — never edit
   it by hand.** The authored sources are tracked in *this* repo and assembled
   into `site/` by `release.mjs`:
   - `site-src/` — the landing (`landing.html`), the page of each app, guestbook,
     404 and QR pages. `site-src/suite.json` says which apps are out, one line per
     app; `node scripts/build-site.mjs --preview` builds the pages into
     `working/site/`, which opens from the disk. An app is shown as out only once
     `site/` holds its release; bento/id once it holds `id/privacy/index.html`, and
     bento/home once it holds `releases/home/status.json`. So put those there first,
     and build the pages after them.
     **The pages are held until launch day** (maintainer, 2026-12-30): while `"site"`
     in `site-src/suite.json` is not `"out"`, a release of any app and `build-site.mjs`
     leave the published start page, help, guestbook, 404, `/convert`, `/q` and
     `/llms.txt` as they are, and `publish-site.mjs` refuses to touch them. On the
     day, set it to `"out"`, build, and publish. A correction of a page that is out
     there is made in the published tree (`bento-site`) until then: every release
     starts from it.
   - `scripts/build-example-decks.mjs` + `scripts/gallery-photos/` — the gallery.

   So a content-only change is: edit `site-src/` (or the deck scripts) → rebuild
   → publish. For a copy tweak without cutting a new app version you can rebuild
   just the pages and publish in one go:

   ```sh
   node scripts/build-site.mjs site
   node scripts/publish-site.mjs "landing: copy tweak"        # add --gallery to regen decks
   ```

   Preview any publish first with `--dry`. `publish-site.mjs` also re-seeds the
   live **guestbook daemon** onto the freshly-published shell as a best-effort
   final step (see below) — no separate command needed.

   > **Publish site-only changes from a tree whose `site/releases/` is current.**
   > `site/` is local staging, and releases are assembled from a clean checkout
   > of the tag (step 3) — so an everyday working tree can hold a months-old
   > manifest while bento.page serves something far newer. Mirroring that would
   > republish the older signed shell over the newer one and break the update
   > channel for every deck already in the world.
   >
   > `publish-site.mjs` refuses this: it compares the staged manifest version
   > against the live one and dies if the staged one is older. If you hit that,
   > you are publishing from the wrong tree — use the release checkout, or
   > refresh `site/releases/` from the live site first. `--allow-release-downgrade`
   > exists only for a deliberate rollback.

6. **The GitHub release is created for you** by `publish-site.mjs` — it makes
   the release for **that app's** tag, attaches that app's shell from
   `site/releases/<app>/`, and takes the notes from that app's CHANGELOG
   section for this version (so the two can't drift). It is idempotent:
   an existing release is left alone and only a missing asset is uploaded, so
   re-running publish is safe.

   It is deliberately **not** best-effort. The account is checked before the
   mirror (step 5); if `gh` is unauthenticated or the wrong account, nothing
   is published; if the asset is missing afterwards, publish exits non-zero
   and tells you the exact command to run. This used to be a manual step, and it was silently missed
   for v1.0.10 — the site was live and self-updating while the repo showed no
   release at all. Documentation didn't prevent that, so the check now does.
7. **Verify against the LIVE channel, not the local build.** These are the
   things no local gate can prove, and some are only exercisable once published:

   ```sh
   curl -s https://bento.page/releases/<app>/manifest.json | head -c 200
   curl -s -o /dev/null -w '%{http_code}\n' https://bento.page/releases/slides/packs.json
   gh release view <tag> --json body --jq '.body | length'
   ```

   - the served shell's sha256 matches the manifest AND the artifact you
     actually tested — re-verify rather than assuming the rebuild is identical;
   - **the language-pack channel answers 200**. It is easy to publish a release
     whose packs never made it; the channel 404s silently and "Manage
     languages…" just shows nothing to add;
   - **the GitHub release page shows the CHANGELOG entries**, not just the
     download intro. `publish-site.mjs` now dies rather than degrading to a
     bare pointer, but the release is what people arriving from the repo read,
     and v1.0.11 published with only its two-line intro while every release
     before it carried its entries — nobody noticed until a reader compared the
     two pages. A body under ~1KB means the notes are missing; recover with
     `gh release edit vX.Y.Z --notes-file <notes>`;
   - open the PREVIOUS version's file → About → Check for updates. It should
     offer the new version, show the inline notes, and the downloaded copy must
     boot with the document intact.

## Rehearsing a release (no key, nothing published)

```sh
cd dash && npm run build:single && cd ..
node scripts/test-release-channel.mjs --app dash
```

Cuts a COMPLETE release into a temp directory with a throwaway ECDSA key the
rig generates and deletes — it never looks at `~/.bento/release-key.json` —
then checks the artifacts with `kernel/src/update.ts` **itself**, the code
every shipped file runs, with only the embedded public key swapped for the
throwaway half. It asserts the positives (gate passes, manifest shape, the pin
is the sha256 of the staged bytes, a correctly signed manifest is offered) and,
more importantly, the refusals: a tampered payload, a manifest validly signed
for a **different app**, a downgrade replay, a shell with one bit flipped, and
a shell whose doc block closes its own script. It also checks that the
manifest carries the pins and that the signed history holds this release with
the same pins. CI runs it for dash on every PR, in the required `validate`
job, which installs Chromium for it.

This is as close to a release as anything can get without the key. What it
cannot cover is the live channel — step 7 above is still the last word.

## Releasing an app that is not slides

Everything above, with three things worth saying plainly:

- **The shared site is slides-derived** (landing, gallery, `/help`, `/q`, 404,
  guestbook, the root `agents.md`). Only a slides release rebuilds it; every
  other release leaves the published copies exactly as they are — which is why
  a release SEEDS `site/` from the live tree first and why publishing refuses
  to delete anything (`--allow-deletions` is not a habit to acquire).
- **Language packs are slides-only today** (`packs: false` in the registry).
  `build-i18n.mjs`/`sign-packs.mjs` are slides-hardcoded end to end, so another
  app stages no packs rather than staging unsigned ones. Its core catalogs ship
  compiled into the shell and are complete; the pack CHANNEL is deferred, and
  deferring the channel would be the thing not to do.
- **The first release of an app has no predecessor to update from.** Its
  manifest starts the channel; the download and the GitHub release are how the
  first copies get out. Test the update path with the SECOND release, from a
  copy of the first — that is the first moment the channel can actually be
  exercised end to end.

## Language packs

`release.mjs` also emits every non-core language pack
(`scripts/build-i18n.mjs --packs`) into `site/releases/slides/packs/` and signs
an INDEX over them at `site/releases/slides/packs.json`
(`scripts/sign-packs.mjs`) — same envelope, same offline key and the same
signing code as the manifest (`scripts/sign-payload.mjs`). The index pins each
pack's sha256; shipped files verify the index signature once and then hash each
downloaded pack against it. Design and payload shape: `docs/i18n-packs.md`.

Both steps are no-ops until a pack catalog exists, so nothing changes for a
release with no packs.

Preview what would be signed, without the key and without writing anything:

```sh
node scripts/build-i18n.mjs --packs /tmp/packs
node scripts/sign-packs.mjs /tmp/packs --dry     # prints the exact payload
```

Re-publishing packs **without cutting an app release** is supported and is the
reason the index is its own artifact (a corrected translation is not a new app
version). Re-emit, re-sign the index, publish:

```sh
node scripts/sign-packs.mjs site/releases/slides/packs \
  --out site/releases/slides/packs.json --version <app version>
node scripts/publish-site.mjs "packs: fix the Korean plural forms"
```

`publish-site.mjs` refuses to push if any published pack does not match its
signed hash, if an indexed pack is missing, or if packs are staged with no
index at all — an unsigned pack must never reach the CDN.

**Between releases, re-emit only the packs you mean to change.** Packs are keyed
on the ENGLISH SOURCE STRING, so a pack rebuilt from `main` is keyed to `main` —
not to the shell people are actually running. Rename a UI string after a release
and every rebuilt pack silently swaps the old key for the new one, while the
shipped shell still asks for the old. The pack verifies, installs, and drops
that string to English in every language at once.

This is not hypothetical: adding Turkmen on 2026-08-01 rebuilt all 22 packs, and
the diff against the published set was exactly one key per pack — `#168` had
renamed "restore earlier versions from **About** → Version history" to
"**Save** → Version history". Publishing the rebuilt set would have regressed
that string across 21 languages in exchange for adding one.

So the safe republish is surgical: copy in only the pack(s) that changed, leave
the rest byte-identical, and re-sign the index over all of them (the index pins
each pack's own sha256, so a mixed set is fine). Confirm it before pushing:

```sh
node scripts/publish-site.mjs --dry "packs: …"   # change set must be ONLY what you intend
```

Check which key the LIVE shell actually uses before assuming a rename is safe —
decode the `bento-rt` payload of the published shell (`unpack` in
`scripts/lib/payload.mjs` reads every block type) and grep for the string.
A pack added this way carries the newer key and lacks the older one, so its own
first release shows that one string in English until the shell catches up. That
is the right trade for a NEW language and the wrong one for an existing pack.

### Testing the pack UI locally

Point a shell at a local pack channel with the `bento-packs-url` localStorage
override — but the local server must be **the same origin as the page**, because
the pack fetch is a cross-origin XHR and `python -m http.server` sends no CORS
headers. Serving the shell on one port and the packs on another silently yields
"Nothing new right now" rather than an error, so it reads exactly like a working
build with nothing to install. Serve both from one directory tree:

```sh
node scripts/build-i18n.mjs --packs /tmp/site/packs
cp slides/dist-single/Bento_Slides.bento.html /tmp/site/
```

Then open the shell from that server and set the override to the same origin.

### Adding a UI string

New strings go in ALL core catalogs (`slides/src/i18n/*.ts`), and
`slides/src/i18n/packed.ts` is GENERATED — regenerate it or CI fails:

```sh
node scripts/build-i18n.mjs
```

Each app has its own catalogs and its own generator, and CI gates all three:

```sh
node scripts/build-spaces-i18n.mjs      # spaces
node scripts/test-dash-i18n.ts --write  # dash
```

## Rules

- Never edit files on `gh-pages` by hand — the manifest signature covers the
  shell's exact bytes; any drift bricks the update check (integrity refusal).
  The same holds for `packs.json` and everything under `packs/`.
- Version only goes up. Shipped files refuse manifests that aren't strictly
  newer than themselves (downgrade-replay protection), so a "rollback" is a
  new higher version that reverts the code.
- The update channel ships **signed code**; future sync/collab channels ship
  **inert data**. Never blur the two.

## Deploying the sync relay (one-time + on worker changes)

The relay (`server/sync-worker/`) is separate from the static site — it
lives on Cloudflare Workers and only needs redeploying when its code
changes (client releases do NOT require it):

```sh
cd server/sync-worker
npx wrangler login          # one-time, opens the browser
npx wrangler deploy         # builds + publishes; prints the workers.dev URL
```

`wrangler.toml` requests the custom domain `sync.bento.page` — with the
zone on the same Cloudflare account this is provisioned automatically at
deploy (DNS + cert). Verify with:

```sh
curl https://sync.bento.page/        # → "bento-sync relay — see https://bento.page"
```

Local development: `npx wrangler dev --port 8787` (no account needed), and
in the editor set `localStorage['bento-sync-url'] = 'ws://localhost:8787'`
before starting a share session.

The relay stores ONLY ciphertext (room-key-encrypted frames) and a hash of
the room key; there are no secrets to manage server-side. Rooms self-delete
after ~30 idle days — the file is the durable artifact.

## The guestbook daemon and the shell (why the guestbook can lag)

`bento.page/guestbook.bento.html` is **NOT served from the static site** — a
separate Cloudflare daemon (`server/guestbook-daemon/`) serves it from KV so it
can archive/roll epochs. `release.mjs` re-shells the *static*
`site/guestbook.bento.html` (only the KV-empty fallback), so a shell release does
**not** by itself update what visitors see — the daemon keeps serving the deck in
its KV until it's re-seeded. (Tell: the plain URL shows an old app-hash while
`?cb=1` — GitHub Pages — shows the new one.)

`scripts/reseed-guestbook.mjs` closes the gap and `publish-site.mjs` runs it
automatically after every push:

- It fetches the daemon's **own** current deck, so the live room + walls are
  preserved (the walls live in the relay room; the KV deck only carries the
  shell + creds), re-shells that doc onto the fresh shell, and `PUT`s it back
  through the daemon's maintainer-only admin endpoint.
- Idempotent — a no-op when the daemon already serves the current shell.
- Best-effort — needs the maintainer's local admin bearer token (kept in a
  gitignored working file, never committed); a missing token or unreachable
  daemon is a warning, never a failed publish. Run it by hand any time with
  `node scripts/reseed-guestbook.mjs` (`--dry` to preview).

An epoch **roll** (fresh room + blank walls) is a separate, deliberate
maintainer action (`build-guestbook.mjs` locally, or the daemon's admin roll
endpoint) — re-seeding never rolls.
