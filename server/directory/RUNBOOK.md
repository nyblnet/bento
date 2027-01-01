# Runbook: putting bento/id on line

For whoever carries it out, with no other context needed. Reasons and details
are in the three READMEs (`server/directory/`, `server/signin/`, `home/web/`);
where this file and they differ, stop and ask.

bento/id has three hosts: the **directory** (`id.bento.page`, a Cloudflare
Worker with storage), the **sign-in host** (`signin.id.bento.page`, a Worker
with static pages) and **bento/home** (`home.bento.page` plus a **frame site**
on another domain, static files).

## How to use it

- **Who.** Every step names one: **OWNER** (by hand: accounts, payments,
  domains, passkeys, keys, permanent choices), **LOCAL** (a session on the
  owner's computer, with the owner's logins), **CLOUD** (a cloud session: code
  changes, checks from outside).
- **A session deploys nothing unless the owner says so for that step.** Every
  deploy, publication and signature below waits for the owner's word.
- **Ticks.** The repository is public. Copy this file out of it and tick there;
  write account names, addresses and dates only in that copy. You can stop
  after any step and go on days later.
- **Where do I stand?** It only reads, and names the next step of part C:

  ```sh
  node server/directory/where.mjs --frame https://<frame site>          # before step C5
  node server/directory/where.mjs --frame https://<frame site> --log    # after it
  ```

- **⛔ STOP** marks what cannot be taken back. The owner decides there, in
  person.
- Node 24.7 or later (`.nvmrc`), commands from the repository's root, on an
  up-to-date `main`, unless a step says otherwise.

### Private keys

1. The owner makes them, on a machine that is off line, into an encrypted
   stick. The tools print only public halves.
2. **A session never reads that stick**, never gets a path on it to open, and
   never sees a private value: not pasted, not in a command, not in a log. It
   works with the public lines the owner hands over.
3. Commands that need a key are run by the owner **in a terminal window of
   their own, with the session closed or away from that folder**. They name a
   file, never a value, so the shell's history holds only a path.
4. The mail key is made in the AWS console, where it is shown once, and typed
   straight into the file on the stick. `aws iam create-access-key` prints it:
   do not use it.
5. A value that was seen by a session, a chat or a log is spent. Mint another.

## Part A: what takes days (start all of it now)

- [ ] **A1 · OWNER · The permanent choices.** The host names; `LOG_ORIGIN`; the
  Cloudflare account that holds the directory (its storage cannot move to
  another); that the storage is in the EU, and what that does not cover (README,
  "Where it is kept"); `MIN_COUNTERSIGN_AT`; the mail sender's
  domain. *Shows:* a written yes to each. *Undo:* free until step C4.
- [ ] **A2 · OWNER · Domains.** One for the rehearsal (never under
  `bento.page`), one for the frame site (never under `bento.page`). *Undo:*
  let them lapse.
- [ ] **A3 · OWNER · The sign-in host's place.** It needs credentials that can
  change nothing else, and `wrangler.toml`'s custom domain works only in the
  account that holds the zone. The ways are in `server/signin/README.md`,
  "Deploy". Pick one; part B tries it. *Undo:* pick another before C7.
- [ ] **A4 · OWNER · AWS account**, a login for the LOCAL session limited to
  SES and SNS, and **the request to leave the SES sandbox** in the EU region
  that will send to everyone. AWS gives a first answer within about 96 hours,
  and may ask more. *Needs:* A1. *Undo:* nothing to undo.
- [ ] **A5 · LOCAL · Mail.** *Needs:* A4. In a second EU region that **stays in
  the sandbox** for the rehearsal and the testers (a sandboxed region sends
  only to addresses verified in it), and later the same again in the open one:

  ```sh
  aws sesv2 create-email-identity --region <region> --email-identity <mail subdomain>
  aws sesv2 create-configuration-set --region <region> --configuration-set-name <set> --suppression-options '{"SuppressedReasons":[]}'
  aws sns create-topic --region <region> --name <topic>
  aws sns set-topic-attributes --region <region> --topic-arn <topic ARN> --attribute-name SignatureVersion --attribute-value 2
  aws sesv2 create-configuration-set-event-destination --region <region> --configuration-set-name <set> --event-destination-name bounces \
    --event-destination '{"Enabled":true,"MatchingEventTypes":["BOUNCE","COMPLAINT"],"SnsDestination":{"TopicArn":"<topic ARN>"}}'
  ```

  *Shows:* `aws sesv2 get-email-identity` says `"VerifiedForSendingStatus":
  true` once the DNS records of A6 are there; `aws sns get-topic-attributes`
  says `"SignatureVersion": "2"`. *Undo:* the matching `delete-…` commands.
- [ ] **A5b · OWNER · The sending key**, in the AWS console (never with `aws iam`,
  which prints it). A user of its own with this policy and nothing else, and an
  access key for it: one for the rehearsal, another for the real directory, and
  a third for D3. *Needs:* A5.

  ```json
  { "Version": "2012-10-17", "Statement": [{ "Effect": "Allow", "Action": "ses:SendEmail",
    "Resource": ["arn:aws:ses:<region>:<account>:identity/<mail subdomain>",
                 "arn:aws:ses:<region>:<account>:configuration-set/<set>"] }] }
  ```

  *Shows:* the key once; it goes straight into the secrets file (B2, C3).
  *Undo:* delete the key.
- [ ] **A6 · OWNER · DNS** for the mail subdomain, which is never under
  `id.bento.page` (only the sign-in host may be): the three DKIM records from
  A5, SPF, DMARC. Up to a day or two to spread. *Undo:* delete them.
- [ ] **A7 · OWNER · A log witness** off this Cloudflare account: its name,
  verifier key and submission address. Its operator needs the log's `vkey`,
  which C1 prints: send it then, before C4. *Undo:* a witness can be added or taken
  out at any time.
- [ ] **A9 · OWNER · The backup's provider**: object storage in the EU, at a
  company that is not Cloudflare. What it has to offer is in README, "The
  backup". Two buckets, the rehearsal's and the real one, each with versions, a
  rule that removes replaced versions after 30 days, a key that can only write
  and a key that can only read. The reading key goes into a file
  `{"keyId": "…", "secret": "…"}` on the owner's computer. **Still open:** who
  keeps the second copy of the backup's offline key: ____________ (the owner
  decides it before C4b). *Shows:* `backup.mjs probe`, in B2b and C4b. *Undo:*
  another provider, any time: a new bucket and another `BACKUP_EPOCH` (records of
  accounts deleted more than 31 days before stay behind: README, "Deleted accounts").
- [ ] **A8 · OWNER · Outside review and the privacy notice.** The review reads
  the code as it is on `main`; what it finds may change what is permanent, so
  it ends before C4. `site-src/id-privacy.html` has blanks only the owner can
  fill (controller, contact, processors, legal basis, how long records are
  kept).
- App stores: nothing of the web launch waits for one. The bento/home browser
  extension checks the new hosts against their signed lists; if it should do so
  from the first day, the version that knows them goes to its store now.

## Part B: a complete rehearsal on other names

Nothing in it touches a real name, and nothing signs with the release key.
Ideally other accounts, too. The names are constants in the code, so it runs
from a renamed copy.

- [ ] **B1 · LOCAL · The renamed copy.** *Needs:* A2.

  ```sh
  node server/directory/testnames.mjs --domain <test domain> --out <new folder>
  cd <new folder>
  git init -q && git add -A && git commit -q -m rehearsal
  ```

  *Shows:* `88 files name id.<test domain> …` (about that many). *Undo:* delete
  the folder. **Every step of part B runs in this folder.** Its
  git history is its own, for "commit" and "Go back"; the throwaway key files
  stay outside it. Never merge anything back from it.
- [ ] **B2 · LOCAL · Throwaway keys**, on this computer, since they are worth
  nothing: README, "The first deploy", steps 2 to 4, with a sandboxed mail
  region. The `kernel/src/directory-keys.ts` of step C8 goes into the copy as
  well. *Shows:* `every needed value is there and reads`. *Undo:* delete them.
- [ ] **B2b · LOCAL · The rehearsal's bucket.** *Needs:* A9. `BACKUP = "on"` and
  its values in the copy's `wrangler.toml`, the writing key in the throwaway
  secrets file. Then

  ```sh
  node server/directory/backup.mjs probe --secrets <throwaway secrets file> --read <reading key file>
  ```

  *Shows:* `the bucket does what the backup needs`; what it lists as NOT RUN is
  looked at by hand at the provider. *Undo:* empty the bucket.
- [ ] **B3 · LOCAL, on the owner's word · The directory.** *Needs:* B2, A5, the
  test zone on the account.

  ```sh
  cd server/directory && npx wrangler deploy --secrets-file <throwaway secrets file> && cd ../..
  node server/directory/where.mjs --log
  ```

  *Shows:* `id.<test domain> (custom domain)`, then C4 and C5 `done`, and that
  the log is stored in the jurisdiction `eu`: the first proof of it on the real
  platform. *Undo:* `npx wrangler delete` in `server/directory` **of the
  copy**; the name ends in `-test`. Check it before you press return.
- [ ] **B4 · LOCAL, on the owner's word · The topic's subscription**, as C5b.
- [ ] **B5 · LOCAL, on the owner's word · The sign-in host**, in the way chosen
  in A3. This is where that choice is proven. `node
  server/signin/check-hosting.mjs`. *Shows:* `N/N hosting rows passed`. *Undo:*
  delete the Worker, or choose another way.
- [ ] **B6 · LOCAL · bento/home**, without a release. Fetch the published
  history of each released app, build, and put the two folders on two static
  hosts, the frame first:

  ```sh
  npm ci --prefix slides && npm ci --prefix home/web
  curl -fO https://bento.page/releases/slides/history.json
  node home/web/build.mjs --identity --live --frame-origin https://<test frame site> --history history.json --out out
  node scripts/check-home-web-hosting.mjs out
  ```

  *Shows:* `ok: bento/home hosting rules`. *Undo:* take the two sites down.
- [ ] **B7 · OWNER · From sign-in to deletion**, with passkeys of your own, on
  the devices people have. Verify three addresses of yours in the mail region
  first.
  1. Ask for a setup link at `https://signin.id.<test domain>/account`; open
     it; make a passkey. The notice arrives.
  2. Sign in at `https://home.<test domain>`, open a released deck, use your
     bento/id in it; the same with the second address in another browser.
  3. With the first address: ask for a reset link, make a new passkey. The
     notice arrives, and its link stops the reset. Ask again, and leave it.
  4. Set up a third address as in step 1. "Your passkeys", add one on another device (a phone, a
     security key). The notice arrives, and the page shows it as waiting; try to
     sign in with it: it is refused. Leave it.
  5. Sign out every browser of the second address.
  6. Ask for the second account's deletion, and leave it.
  7. **After 72 hours** (a deployed directory's clock cannot be moved): the
     first account has only the new passkey; the second one is gone, and
     bento/home says so; the third has two. Remove the older one while signed in
     with the newer: it waits again, and its email stops it.
  8. Ask for a setup link for `bounce@simulator.amazonses.com` twice, some
     minutes apart, with that address allowed by the sandbox. `npx wrangler
     tail` shows `setup mail failed: address stopped (…)` for the second:
     bounces arrive.
- [ ] **B8 · LOCAL · The emergency moves**, once each, on the rehearsal: "Switch
  it off" and "Go back" in part E, and the lever's dry run (README, "The
  incident lever"). *Shows:* what part E says. *Undo:* part E.
- [ ] **B8b · OWNER, with a LOCAL session for all but the offline key · Lose it,
  and get it back.** After B7, with its accounts still there: one with two
  passkeys, one deleted, one with a change waiting. Do "Restore" in part E on the
  rehearsal, whole. Then remove a passkey of one account, wait until
  `where.mjs` says nothing is owed, and do it again with `--day` set to before
  that. *Shows:* the first time, everybody signs in as before, the deleted one
  is gone and the change waits until its old time; the second time, the account
  that changed is LOCKED, gets the mail, and is open again after a reset and its
  72 hours. *Undo:* nothing to undo: it is the rehearsal.
- [ ] **B9 · OWNER · Is it good?** Everything that was not as written goes to a
  CLOUD session as a code or text change, and the part it touched is done
  again. Then take the rehearsal down.

## Part C: the real names, for testers only

"For testers only" rests on the mail: with `SES_REGION` in a **sandboxed**
region, mail goes only to addresses verified there, and without its mail nobody
can make an account. A stranger who asks gets the same answer as ever and no
mail. The code itself has no list of testers.

- [ ] **C1 · OWNER · The keys.** *Needs:* part B, A1, an offline machine with
  this repository and Node. README, "The first deploy", step 2. *Shows:* the
  files, eight in all; public lines; the witness has the `vkey`. Two copies, in two places, tried once each by reading
  them. *Undo:* free until C4: mint again.
- [ ] **C2 · CLOUD · `[vars]`.** *Needs:* the public lines of C1, A5 and A6.
  README, step 3, as a pull request, with the **sandboxed** region's mail values
  and `LOG_WITNESSES` still `"[]"`. *Shows:* `node
  server/directory/preflight.mjs check` ends with exit 3 and no `FAIL`. *Undo:*
  revert it (until C4).
- [ ] **C3 · OWNER · The secrets file**, made off line and put on a **second
  stick of its own**: the key stick never goes into an online machine. README,
  step 4. *Shows:*
  `every needed value is there and reads`. *Undo:* delete the file.
- [ ] **C4 · OWNER · ⛔ STOP: the directory.** From here the log's name and two
  keys, `MIN_COUNTERSIGN_AT` and the storage in the EU are permanent: anyone's
  first request to the log writes them. Read them once more. Then, in your own
  terminal, on the commit of C2:

  ```sh
  cd server/directory
  npx wrangler whoami      # the account of A1, and no other; else `npx wrangler login`
  npx wrangler deploy --secrets-file <second stick>/secrets.json
  ```

  *Shows:* `id.bento.page (custom domain)`. Take the stick out, and erase it
  after C5. *Undo:* only **before the first account and before a witness was
  asked** (C5c, so `LOG_WITNESSES` is still empty here, and preflight warns of
  it): delete the Worker and its storage and begin again at C1. After that,
  never.
- [ ] **C4b · OWNER · The backup.** Now, or at the latest before D1: until then
  `BACKUP` stays `"off"` and `where.mjs` says so. *Needs:* A9 for the real
  bucket, B8b, and the second copy of `backup-offline.json` in its place. On the
  owner's computer, `backup.mjs probe` with the real bucket; then `BACKUP = "on"`
  and its values in `[vars]` (a CLOUD pull request), the writing key with `npx
  wrangler secret put BACKUP_ACCESS_KEY_ID` and `… BACKUP_SECRET_ACCESS_KEY`,
  and `npx wrangler deploy`. If C12b is done, the privacy notice comes **before
  that deploy**: from the merged checkout, with the facts `BACKUP` = `"on"` and
  `BACKUP_PROVIDER`, built and published as there, together with `id_backup` =
  `"out"` in `site-src/suite.json`; the notice promises to change first.
  *Shows:* after some minutes `where.mjs` says that
  everything made before is in it and nothing is owed, and `backup.mjs check`
  says `the backup is whole`. *Undo:* `"off"` again, before D3 only.
- [ ] **C5 · LOCAL · Look at it.** README, step 6, and `where.mjs --log`,
  which must say that the log is stored in the jurisdiction `eu` (if not: stop,
  C4's *Undo*). It prints the log's two public keys: compare them with what C1
  printed. `npx wrangler secret list` names the seven secrets. *Undo:* nothing
  changed.
- [ ] **C5b · LOCAL, on the owner's word · Bounces.**

  ```sh
  aws sns subscribe --region <region> --topic-arn <topic ARN> --protocol https --notification-endpoint https://id.bento.page/v1/mail/events
  aws sns list-subscriptions-by-topic --region <region> --topic-arn <topic ARN>
  ```

  *Shows:* a subscription ARN, not `PendingConfirmation`. *Undo:* `aws sns
  unsubscribe`.
- [ ] **C5c · CLOUD, then OWNER · ⛔ STOP: the witness.** *Needs:* C5 all `done`.
  From its first signature on, the log's name and keys are known outside, and
  C4 cannot be undone. `LOG_WITNESSES` in `[vars]`, as a pull request; then the
  owner deploys (`npx wrangler whoami`, `npx wrangler deploy`; the secrets stay).
  *Shows:* nothing yet: the log publishes when it grows, so the witness signs
  within the hour after the first account (C7). *Undo:* a witness can be taken
  out again; what it signed stays.
- [ ] **C6 · OWNER · The sign-in host's signed list**, with the release key,
  published with the site (`server/signin/README.md`, "Deploy"). *Shows:*
  `where.mjs`: C6 `done`. *Undo:* publish a later list; never a first one again.
- [ ] **C7 · OWNER · The sign-in host**, with its own credentials: `npx wrangler
  login`, then `npx wrangler whoami` names the other account. *Shows:*
  `check-hosting.mjs`: all rows passed. Then the owner's own account, by a
  mailed link (verify that address in the sandboxed region first), and
  afterwards `npx wrangler login` back to the directory's account. **Lead nobody
  else there before C10 is `done`,** no tester and no link on a website: the
  setup ends with "sign in this browser" at bento/home, and that is true only
  of a build with the identity in it. *Undo:* take the name off the host. **⛔ STOP before the first
  account:** passkeys belong to `id.bento.page` for good.
- [ ] **C8 · CLOUD · The kernel's pins**: one small change of its own, with
  nothing else in it, serialized like every kernel change. The new file
  `kernel/src/directory-keys.ts`, whole:

  ```ts
  // SPDX-License-Identifier: MIT
  // Copyright (c) 2026 The Bento authors
  //
  // The bento/id directory's public countersign keys, by key id: the current
  // one and its successor. A production bento/home --identity build trusts these
  // and no others. A key is added before it is used and stays for as long as a
  // chain it countersigned does.
  //
  // No DIRECTORY_PQ_KEYS here: exporting one makes the directory's post-quantum
  // seals REQUIRED, and that waits until every host that resolves proofs, the
  // native apps included, makes and accepts them (server/directory/README.md).
  export const DIRECTORY_KEYS: Readonly<Record<string, string>> = Object.freeze({
    'dir-1': '<public point from C1>',
    'dir-2': '<public point from C1>',
  })
  ```

  Compare both points with `curl https://id.bento.page/v1/keys`. *Shows:*
  `node scripts/check.mjs --affected` and `node scripts/test-home-web-build.mjs`
  pass (the second needs `npm ci --prefix slides`, `npm ci --prefix home/web`
  and `npm run build:single --prefix slides` first). *Undo:* revert, until C9.
- [ ] **C9 · OWNER · ⛔ STOP: an app's release with bento/home.**
  `home/web/README.md`, "The first deploy", steps 3 to 6. A published release
  cannot be called back, only followed by another. *Shows:* `where.mjs`: C9
  `done`.
- [ ] **C10 · OWNER · bento/home**, the frame site first, then the library, a
  build with `--identity`: `where.mjs` looks for the sign-in on its page.
  *Shows:* `where.mjs`: C10 `done`. *Undo:* put the previous files back, or
  take the names off the host.
- [ ] **C11 · OWNER · The first status**, the kill switch's file:
  `home/web/README.md`, step 8. *Undo:* publish a later one.
- [ ] **C12 · CLOUD · From outside.**

  ```sh
  node scripts/check-id-hosting.mjs --live --zone <the zone's records, exported by the owner>
  node server/directory/where.mjs --frame https://<frame site> --log
  ```

  *Shows:* exit 0 from both; `where.mjs` counts a witness only when each one
  in `[vars]` has signed. The zone's export stays out of the repository.
- [ ] **C12b · OWNER · ⛔ STOP: the privacy notice, before anybody else's
  address is kept.** *Needs:* A8. The facts go into a file outside the
  repository; the page is built into the site and published with it. The fact
  `BACKUP` is `"on"` or `"off"`, as C4b left it: while it is `"off"` the notice
  calls the backup planned and says that there is no copy yet. The build refuses
  while a blank is left, and when that fact is not what `[vars]` says. **The
  website has a second switch for the same thing:** `id_backup` in
  `site-src/suite.json`, `"later"` while the backup is off and `"out"` once it is on. Nothing compares
  the two, so set both:

  ```sh
  node scripts/build-id-pages.mjs --facts <facts.json> --out <site>
  ```

  *Shows:* `https://bento.page/id/privacy` and `/id/delete`, read once as a
  tester would, "The backup" above all. *Undo:* publish a corrected one.
- [ ] **C13 · OWNER · The testers.** Verify each address in the sandboxed
  region (AWS mails each one a link), then send them the page. As B7, for two
  weeks or more, one deletion and one reset among them. *Undo:* take an address
  out; an account already made stays.

## Part D: open

- [ ] **D1 · OWNER · Ready?** The review's findings are closed; the privacy
  notice still says what is so (it was published at C12b); B8's moves are known; someone reads the mail at the
  contact address. The backup is on and whole (C4b), and was restored in the
  rehearsal (B8b). `node server/directory/preflight.mjs check --open` has no
  `FAIL`: it refuses `BACKUP = "off"`.
- [ ] **D2 · CLOUD · The open mail region.** *Needs:* A4 granted, A5 and A6 done
  there. `SES_REGION`, `MAIL_FROM`, `SES_CONFIGURATION_SET` and
  `SES_EVENTS_TOPIC_ARN` in `[vars]`, as a pull request.
- [ ] **D3 · OWNER · ⛔ STOP: open it.** Strangers' accounts cannot be taken
  back. `node server/directory/preflight.mjs check --open`, then in
  `server/directory` `npx wrangler whoami` (the account of A1) and `npx wrangler
  deploy` (it keeps the secrets; the mail key needs the new
  region's identity and set in its policy), then C5b for the new topic. *Shows:*
  an address verified nowhere gets its setup link. *Undo:* deploy the previous
  `[vars]`: no new accounts, the old ones stay without mail.

## Part E: afterwards

### What to watch

| what | how | how often |
|---|---|---|
| the hosts and the lists | `where.mjs --log`, `check-id-hosting.mjs --live --zone …` | every deploy; weekly |
| the backup is written | `where.mjs`: owed for two hours says STOP | weekly, and when somebody reads that changes cannot be saved |
| the bucket is whole | `backup.mjs check --log <file>`, then `where.mjs --log --keep <checkpoint> --backup-check <file>` | weekly; never less than every 14 days |
| the log grows and is signed | `where.mjs --log`: entries, witness signatures | weekly |
| errors | `npx wrangler tail` in `server/directory`: `directory error:`, `roster log:`, `setup mail failed:`, `backup:` | the first days, then on a complaint |
| mail | SES's bounce and complaint rates (AWS pauses an account over them) | daily at first |
| storage and requests | the Cloudflare dashboard | weekly |

`tail` shows request addresses, and some hold a person's mail address: read it,
do not save or paste it.

### Switch it off, fast

| what is wrong | the move | what people see | back |
|---|---|---|---|
| anything, all of it | OWNER: `CLOSED = "pause-<date>"` in `wrangler.toml`, `preflight.mjs check --closed`, `npx wrangler deploy` | no sign-in, no change, and nothing that waits goes on; browsers' certificates run out within 24 hours; documents open and save as ever | `CLOSED = ""` and deploy: what was waiting waits at least 24 hours more, and everybody it concerns is mailed |
| the same, and no computer with this repository at hand | OWNER: in Cloudflare, take `id.bento.page` off the Worker (Settings, Domains & Routes). **Then, within the hour, the line above:** without its name the Worker goes on running, changes that wait take effect, and nobody can stop them | as above, but what waits goes on | deploy again: the storage was not touched |
| the sign-in host | take its name off its host | no new sign-in, no account change | put it back |
| a bad bento/home build | withdraw it: the list, then the status (`home/web/README.md`, "Publish order") | the page stops itself on its next load | release a good one |
| bento/home may have been hostile for a while | the incident lever (README) | affected browsers signed out, people mailed | it has its own steps |
| mail goes wrong | make the SES key inactive in AWS | no setup, no change; nothing half done | make it active |

**Never** `wrangler delete` on the real directory: it deletes every account and
the log. Never empty or raise `MIN_COUNTERSIGN_AT` as a switch.

### Go back

A bad directory version: check out the last good commit and deploy it. `[vars]`
come from that commit, the secrets stay. Not past a commit that added a
`[[migrations]]` entry: storage migrations only go forward.

### Backups, and who holds them

- **The owner** holds the key files, twice, in two places. Cloudflare
  keeps a working copy of the deployed secrets and never shows it, so the
  sticks are the only way to deploy them anywhere again. Without the log's keys
  the log then ends; without `dir-1` and `dir-2` no sign-in counts until people
  have a newer build; without the lever's key there is no lever.
- **The accounts and the log** go into the backup (README, "The backup"), from
  C4b on. What opens it is `backup-offline.json` alone: not Cloudflare, not the
  provider, not a session. The second copy is with whoever A9 names.
- While `BACKUP` is `"off"`, for the testers, a lost storage means that everybody
  sets up again and that the log is a new one.
- **The backup is down or not whole:** nothing to hurry about for a day: people
  sign in and can stop everything, but nobody can set up or change an account.
  Look at the provider first (outage, bill, a key that was withdrawn, a full
  bucket), then README, "Changing a key". Once it is back, what is owed is
  written within minutes.
- The zone's records: export them after C12, outside the repository.

### Restore

⛔ STOP. For storage that is lost or wrong beyond repair, never to undo one
person's change. The owner decides, and does what needs the offline key alone,
on a computer that may read it; a session never sees that file. Accounts go
back to the newest copy: usually nothing is missing.

1. **OWNER · Stop the old one.** `CLOSED = "pause-<date>"` on it, if it still
   takes a deploy; take `id.bento.page` off it, and
   make its **writing key inactive at the provider**: a Worker without a name
   goes on running, and would write over what you are about to read. Leave the old
   Worker and its storage as they are; that is the way back.
2. **LOCAL · Look at the bucket:** `backup.mjs check`. It says what is wrong
   there; a restore goes round what is broken.
3. **OWNER · Try it.** The number is a new one each time, `restore-<YYYY-MM-DD>`:

   ```sh
   node server/directory/backup.mjs restore --offline <backup-offline.json> --read <reading key file> --number <restore number> --seen <checkpoint file> --report <a new file>
   ```

   `--seen` is the file `where.mjs --log --keep` wrote last; ask the witness's
   operator for a newer one. `--day "<YYYY-MM-DD HH:MM>"` (UTC) only if the
   newest state itself is wrong: whoever changed something since is locked until
   a reset. *Shows:* the counts, and versions that are broken or not opened, if any. `STOP` means what it says: README, "When the
   log is lost".
4. **CLOUD · A new, closed directory**, as a pull request: in `wrangler.toml`,
   `name = "bento-id-directory-r2"` (the next free number) and `CLOSED =
   "<restore number>"`. `preflight.mjs check --closed`.
5. **OWNER · Deploy it** as in C4, with a secrets file made as in C3 and a **new**
   writing key. *Shows:* `curl https://id.bento.page/v1/log/info` answers
   `{"error":"closed"}`.
6. **OWNER · Write it:** the command of step 3 with `--go`; its report stays as it is.
   *Shows:* `written: … parts`. If it breaks off, the same command goes on.
7. **OWNER · Open it:** `CLOSED = ""`, `preflight.mjs check`, deploy. *Shows:*
   sign in yourself; `where.mjs --log`; the log has at least the lines it had.
   Every browser has to sign in again, and locked accounts have their mail.
   Erase the report: it holds addresses.
8. **The mails.** Within minutes of the opening one mail goes to each LOCKED
   account and to each with something waiting; step 3 counts the locked ones.
   SES refuses what is over its rate per second or its daily quota (`aws sesv2
   get-account`): those are tried again after 10 to 15 minutes, then ever more
   rarely, so nothing is lost, but it can take days. With more locked accounts
   than a fifth of the daily quota, ask AWS for more before step 7: setups and
   resets need the same quota.

*Undo*, until step 7: the old Worker gets its name and its writing key back.
After it, never: two directories with one log are worse than either.

### Costs

The repository gives no basis for a monthly figure. What costs: Cloudflare
(requests and storage of the directory, two static sites), the backup's bucket
(two writes for each step of a change, one or two an hour for the log), SES per mail (each
account change sends at least one), the domains, the outside review. Read the
providers' prices at A2 and A4, and the first real bill after C13.
