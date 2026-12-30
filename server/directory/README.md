# bento/id directory (`id.bento.page`)

Layer 1 of bento/id. It answers one question: *does this key belong to this
mailbox?* Under option G an address's account is a **roster of passkeys**
(see "The passkey roster" below).

**The first design is retired.** It bound one account key to an address with
a typed code mailed to the address and entered, signed, in bento/home
(`bind.`), served the binding at `/v1/lookup`, and removed it with a
holder-signed `del.` or another typed code. Under option G every mailed
confirmation is a link that completes only on the sign-in host (G13), so a
typed code on this host contradicts it, and with no way to make a binding the
lookup and deletions had nothing to serve. Every one of those routes answers
**410**, and the object that held bindings is gone. The directory was never
deployed, so nothing was migrated. Account deletion is back as a member's
request on new paths (below); deletion without a passkey is not built.

## What it never holds

No private key, no document, no access list, no share, no "who looked up
whom". Storage is one Durable Object per address, **named by a hash of the
address**, and nothing lists or iterates them. Per-IP limits key on a
daily-salted HMAC, so no raw IP is stored and one day's hashes can't be
linked to the next.

## Where it is kept

**In the EU.** Every Durable Object (accounts, the roster log, the incident
index, the per-IP ledger, the backup's list) is made in Cloudflare's jurisdiction `eu`, in one
place, `src/stores.js`; nothing else may make or find one
(`scripts/test-directory-stores.ts`). There is no other storage: no KV, R2, D1
or cache. It is **permanent from the first request on**: an object does not
move, and the same name without the jurisdiction is another, empty object.
`GET /v1/log/info` says where the log's object really is (`storedIn`).

What Cloudflare promises for it
([Data location](https://developers.cloudflare.com/durable-objects/reference/data-location/),
read 2026-12-28), and what not:

- Promised: such an object **runs and stores its data only in the EU**.
- Not covered: **the Worker in front of it**. It may run near the person who
  asks, so a request, the address in it included, may be handled outside the EU
  before it reaches the object. Keeping that in the EU too is Regional
  Services, an Enterprise add-on.
- Not covered: **the object's id**, which Cloudflare logs outside the
  jurisdiction for billing and debugging. It is derived from the address's hash
  and does not give the address back; whoever runs the directory, or
  Cloudflare, could tell which id belongs to a known address.
- Not said there: where Cloudflare's own 30-day recovery data is kept.
- **Workers Logs** are not bound to the EU and are on by default for a new
  Worker, so `wrangler.toml` turns them off. `wrangler tail` streams live lines
  to whoever runs it, from anywhere.
- Mail goes through Amazon SES in the region `SES_REGION` names; from there it
  goes wherever the mailbox is. The sign-in host and bento/home store nothing
  on a server.
- **The backup** goes to a second provider, which has to keep it in the EU
  ("The backup" below). It holds everything the accounts hold, encrypted to a
  key that is on neither side; that provider sees sizes in steps, times and how
  many objects there are.
- **One object lists the accounts**, for the backup: by Cloudflare's own ids of
  their objects, not by the hash of the address, which anybody could work out
  for an address and compare. Whoever holds the Cloudflare account can still
  look there whether an address they already know has one. A deleted account's
  id goes 31 days after its deletion record was first in the backup.
- The operator of the Cloudflare account can read what is stored there,
  addresses included. The jurisdiction does not change that.

A local directory (`DEV=1`, `MAILER=log`) keeps its objects on the computer it
runs on: `wrangler dev` answers that it has no jurisdictions. `--local` starts
it on this computer; do not press `l` there, which switches to a preview at
Cloudflare (whose objects would be in the EU as well).

**What it keeps only for a while** (the privacy notice states each; the
rigs pin the code to it). Each is deleted by the object's own alarm, so an
address nobody asks about again still ends up holding none of it:

- a setup link's send time: 31 days, the budget's window (`setupTimesKeepMs`),
  whether or not an account was then set up;
- an unused setup or reset link's hash: until the link expires;
- an ended void link's hash (to answer "too late" or "already used"): 31 days
  after it ended (`endedKeepMs`); past that the link answers like one never known;
- a spent challenge: 10 minutes;
- the per-IP ledger's day salt and counters: until a minute after that day
  ends (UTC). Minting a new day's salt never pushes the pending purge later.

Every write of one of these brings the alarm forward to its time
(`schedule`), never later.

## Routes

| route | answer |
|---|---|
| `/v1/bind/start`, `/v1/bind/complete`, `/v1/lookup`, `/v1/delete`, `/v1/delete/start`, `/v1/delete/complete` | retired: **410** `{error: "gone"}` for any method (a preflight included) and body; nothing is read, mailed or stored (account deletion uses new paths, `/v1/roster/delete*`) |
| `GET /v1/keys` | the directory's public keys, for diagnosis (clients trust the list in the signed release) |
| `GET /v1/log/checkpoint` | the roster transparency log's latest checkpoint (a C2SP signed note) with every witness cosignature, `text/plain; charset=utf-8`, `cache-control: max-age=60` |
| `GET /v1/log/checkpoint/<size>` | an archived hourly checkpoint, else 404 |
| `GET /v1/log/info` | `{origin, logKey, vrfPub, minCountersignAt, witnesses, genesis, storedIn}`: the log's public configuration (signed-note vkeys, the VRF public key, the minimum countersign date, the genesis payload) and the jurisdiction its object is in |

The roster's routes and the sign-in host's are below.

**The roster transparency log is write-only at launch** (`src/rosterlog.js`,
`src/vrf.js`). The directory appends a leaf for roster events and publishes
witnessed checkpoints; no route returns a leaf, an account index or a proof,
and any other `/v1/log/` path or method answers 404. The public reads never
keep the log object busy (every write needs it): each answer is kept in the
isolate for a minute, and a read it has not kept costs the caller's per-IP
`logRead` budget (`LIMITS`, 120 an hour; over it, 429) before the log object
is asked. Leaf, index and
checkpoint formats are fixed (docs/DECISIONS.md, 2026-11-30), so entry and
proof routes can be added later without changing anything already logged.
The log's keys are minted offline with `node server/directory/logkeys.mjs
keygen --out <path>` (prints only the public halves); `MIN_COUNTERSIGN_AT`
and `LOG_WITNESSES` are `[vars]` in `wrangler.toml`.

**Log before countersign.** Every chain link's ripening (`r`) is appended to
the log before its `rip.` is signed, a deletion record (`d`) before its
`rdel.`, and every incident record (`i`), the lever's and the hand-published
`INCIDENTS` ones alike, before its `inc.`; a log that refuses or is
unreachable signs and stores nothing. A hand-published record is issued when
the directory first signs its window, and its signed copy is kept in the
incidents object, so every answer serves one text per window (an edited window
is issued again; one that ends in the future cannot be issued). Each queued
request (`q`: a member change, a reset, the removal after a Remove or a
lever revert, a deletion, and the reset an undo puts back) is appended after
its slot is held and before its waiting notice goes; a refusal queues nothing
and answers as a mailer outage does. Stops (`v`: Cancel, Remove, an undo, a
member's stop of a reset) are appended before they act. Cancel's and a
member's stop are best effort, so a log outage never stands between the
person and a cancel; Remove and an undo change the chain, so they need the
log, and while it is down they change nothing and answer `503 mail` (try
again). A change that comes due while the log is down stays waiting (a void
still stops it) and is retried a minute on; the op that ripened it carries
on. A try the log refused forgets its ripening time; one that got no answer
keeps it, and a retry reuses it only within five minutes of it. Stopping the
change drops it. An append closes the account's gate (`blockConcurrencyWhile`,
at most 10 seconds), so no other request acts on the account between what an
op read and what it stores. Per-account leaves are salted with a
secret the account's deletion destroys; the deletion record keeps its own
leaf's salt. An account's index is a VRF over its address and its
generation (the hash of its first chain link), so an account set up again at
a deleted address gets a new index (confirmed by maintainer, 2026-12-12;
**PERMANENT from the first deploy on:** every leaf carries an index made from
it, so it can never change in this log).

Every answer, an unexpected failure included, is JSON with the full header
set: an exception is caught at the top and answered as a 500
`{error: "internal"}` that names nothing inside.

## Status

The `ros.` roster format and the address normal form are the KERNEL's
(`kernel/src/roster.ts`, `kernel/src/address.ts`), so the directory and every
agent verify with one implementation. `src/address.js` only adds the storage
name. The rig runs kernel's address vectors
(`kernel/fixtures/identity-v1.json`) through the directory's normal form.

Phase 1 accepts **ASCII addresses only** (confirmed by maintainer, 2026-12-12):
the platforms disagree on internationalised domains, so one address could
otherwise mean one mailbox on one host and another elsewhere.

**Not here yet:**
- the route that serves a roster chain to peers (every link is countersigned
  and stored; nothing serves the chain yet)
- the passkey key-blob store and the access-ledger blob

## Deploying is the maintainer's

### The first deploy

[RUNBOOK.md](RUNBOOK.md) is the whole launch, step by step: who does what, a
rehearsal on other names, stops, undoing, switching off. This section is the
directory's own part of it.

In this order. Nearly every value below fails **closed**: a directory deployed
without one answers, and nobody can sign in. So step 4 checks all of them, and
wrangler refuses a deploy while a secret is missing (`[secrets]` in
`wrangler.toml`). Node 24.7 or later (`.nvmrc`), from the repository's root.

Some of it can never be changed afterwards: the log's name and its two keys,
`BACKUP_NAME_KEY` (for as long as the same bucket is used),
`MIN_COUNTERSIGN_AT`, the Worker's name and account (its storage belongs to
them), the EU jurisdiction of its Durable Objects, and every host name a passkey or a leaf
carries. Settle those first.

**1. Outside, all first.** The `bento.page` zone on the Cloudflare account that
deploys (the custom domain makes its own DNS record and certificate). Amazon
SES in an EU region: **in its sandbox** for the testers' phase (it then sends
only to addresses verified there, which keeps everybody else out), out of it
before opening (AWS answers that request within days, not minutes, so ask now).
With SPF, DKIM and DMARC on a dedicated sending subdomain, never
one under `id.bento.page` (`mail.bento.page`, say). In
AWS, everything under "Mail" below except the topic's subscription, which is
step 7. At least one roster-log witness off this Cloudflare account. The
sign-in host's account and how it gets its name (`server/signin/README.md`,
"Deploy"), and the frame site's domain (`home/web/README.md`): both have to be
settled, and the first one tried, before anything here is permanent.

**2. Mint the keys, on an offline machine.** Each file is mode 0600 and never
written over; every command prints only what is public:

```sh
node server/directory/dirkey.mjs  keygen --out <offline path>/dir-key-2.json --kid dir-2   # the next key: it stays offline
node server/directory/dirkey.mjs  keygen --out <offline path>/dir-key.json --next <offline path>/dir-key-2.json   # DIR_KID, DIR_PUBKEYS, the kernel's pin: use THESE lines, they carry both keys
node server/directory/logkeys.mjs keygen --out <offline path>/log-keys.json   # the log's vkey, the VRF public key
node server/directory/pqkeys.mjs  keygen --out <offline path>/pq-key.json     # DIR_PQ_KID, its public key and pin
node server/directory/lever.mjs   keygen --out <offline path>/lever-key.jwk   # LEVER_PUBKEY
node server/directory/backup.mjs  keygen --out <offline path>/backup          # BACKUP_KEY, RESTORE_PUBKEY; three files
```

`dir-2` is pinned from the start and used for nothing, so that `dir-1` can be
replaced one day without waiting for everyone to have a newer build. Give the
log's `vkey` to the witness's operator. Keep two copies of all of them:
Cloudflare never shows a secret again, the log's two keys cannot be replaced
(losing them means a new log), and `backup-offline.json` is the only thing that
opens a backup.

**3. Fill in `[vars]` in `wrangler.toml`** and commit it. Every value is a
quoted string: `DIR_PUBKEYS` and `LEVER_PUBKEY` as printed in step 2,
`SES_REGION`, `MAIL_FROM`, `SES_CONFIGURATION_SET`, `SES_EVENTS_TOPIC_ARN`,
`BACKUP` and its four values with `BACKUP_KEY` and `RESTORE_PUBKEY` ("The
backup" below; `BACKUP` may stay `"off"` for the testers),
and `MIN_COUNTERSIGN_AT`, the launch day's midnight (UTC),
which must not be in the future at the deploy:

```sh
node -p 'Date.parse("<YYYY-MM-DD>T00:00:00Z")'   # epoch milliseconds, 13 digits
```

`LOG_WITNESSES` stays `"[]"` until step 6 looks right: once a witness has
signed, the log's name and keys are known outside, and nothing before it can be
taken back. Then fill it in and deploy again.

**4. Make the secrets file and check everything**, still off line, on step 3's
commit. `secrets`
puts the minted keys and a fresh `CHALLENGE_KEY` into one file; put the two SES
values and the bucket's writing key into it by hand (`none` for the bucket's
two while `BACKUP` is `"off"`). It goes on a stick of its own, never in the repository:
the key files stay off line, `dir-key-2.json`, `lever-key.jwk` and
`backup-offline.json` above all, which no deploy needs:

```sh
node server/directory/preflight.mjs secrets --dir-key <offline path>/dir-key.json \
  --log-keys <offline path>/log-keys.json --pq-key <offline path>/pq-key.json \
  --backup-key <offline path>/backup/backup-online.json --out <deploy stick>/secrets.json
node server/directory/preflight.mjs check --secrets <deploy stick>/secrets.json
```

Go on only when it ends `every needed value is there and reads`. `DO NOT
DEPLOY` names each value that is missing or wrong. Read the `WARN` lines too:
no witness, or no lever, works but is not a launch.

**5. Deploy**, code and secrets together, so no version ever runs without them:

```sh
cd server/directory
npx wrangler whoami   # the account that is to hold accounts and log, for good
npx wrangler deploy --secrets-file <deploy stick>/secrets.json
```

It lists the five Durable Objects and the `[vars]`, and ends with
`id.bento.page (custom domain)`. (`wrangler secret put` before the first deploy
is not the way: the Worker does not exist yet.) A later deploy is
`node preflight.mjs check` (exit 3: the secrets are not looked at) and
`npx wrangler deploy`, which keeps the secrets.

**6. Look at it.** The first line writes the log's genesis leaf, for good (as
any request to the log does, from anyone, once the directory is up):

```sh
curl https://id.bento.page/v1/log/info         # 200: "storedIn":"eu"; origin, logKey, vrfPub, minCountersignAt, witnesses: compare each with steps 2 and 3
curl https://id.bento.page/v1/log/checkpoint   # 200 within a minute or two: a signed note of size 1 (no witness yet)
curl https://id.bento.page/v1/keys             # 200: DIR_PUBKEYS
curl -X POST -d '{"email":"nobody@example.com"}' https://id.bento.page/v1/roster/challenge   # 200 {"challenge": …}
```

`storedIn` that is not `"eu"`: stop, and make no account (RUNBOOK.md, C4,
"Undo"). `{"error":"log"}` or `{"error":"internal"}` (500) means a value does not read;
`npx wrangler tail` names it. `{"error":"log"}` with `the configuration no
longer matches the genesis leaf` means one of the permanent values was changed.
`setup/start` answers 202 even when no mail can be sent, so it proves nothing:
step 8 does. Once all four answer, erase the deploy stick: every later deploy
keeps the secrets, and the key files are the backup. Then `cd ../..`.

**7. Subscribe the SNS topic** to `https://id.bento.page/v1/mail/events`
(HTTPS, raw message delivery off). The directory confirms it by itself; the
subscription reads `Confirmed` within a minute. If it stays pending, the
topic's `SignatureVersion` is not 2 ("Mail"), or its ARN is not the one in
`[vars]`: mend it, and ask for the confirmation again.

**8. The other hosts, in this order.**

1. The sign-in host: `server/signin/README.md`, "Deploy". Then ask for a setup
   link at `https://signin.id.bento.page/account` for an address of your own:
   the mail arrives, its link makes an account, and the setup's own notice
   follows. That proves mail, the log, the countersign and the passkey.
2. `kernel/src/directory-keys.ts` gets the `DIRECTORY_KEYS` line of step 2 (a
   kernel change of its own; the file does not exist before it). **Not**
   `DIRECTORY_PQ_KEYS`: see "The post-quantum seals".
3. bento/home: `home/web/README.md`, "The first deploy". A browser signed in
   there makes the first check-in, which proves the seals.
4. `node scripts/check-id-hosting.mjs --live --zone <the zone's records>`: exit
   0, no row failed and none NOT RUN.

**The minimum countersign date.** `MIN_COUNTERSIGN_AT` (epoch ms, a `[vars]`
value set once at launch) is the earliest time anything the directory signs
may carry: every `rip.`, `rdel.`, `inc.` and `watt.` time is checked against
it before signing (`src/floor.js`; the sentinels `watt.` mb 0 and `inc.` to
null are not times). While it is empty or does not read, every countersign
fails closed, exactly as without `DIR_KEY_JWK`. The same value is written
into the roster log's genesis leaf for good: it is never lowered, and raising
it means a new log.

The incident lever stays off until `LEVER_PUBKEY` (a `[vars]` value in
`wrangler.toml`) holds the public half of a lever key minted offline:

```sh
node server/directory/lever.mjs keygen --out <offline path>/lever-key.jwk   # prints the LEVER_PUBKEY value
```

The deploy that adds the `ObIndex` class (migration `v3`) must come before
anything is enrolled or requested at bento/home's request, or those events
are missing from the lever's index.

**Rotating the countersign key.** Every key the directory ever countersigned
with stays one it reads its own chains with: before switching `DIR_KEY_JWK`
and `DIR_KID` to a new key, put the old key's public point in the
`DIR_RETIRED_KEYS` variable, a JSON object `{"<old kid>": "<raw P-256 point,
base64url>"}` (the same point peers keep pinning). Without it every chain
countersigned before the rotation fails to verify, so no consent key's
ripeness can be read and every request on an account that holds one answers
500. `DIR_RETIRED_KEYS` never names the current `DIR_KID`, and holds nothing
but points; anything else refuses to decide.

**The post-quantum seals** (`src/pqseal.js`). Beside every check-in's P-256
countersign, the directory can hand out two ML-DSA-65 seals: one over the
account's whole chain from seq 0 (`pqc.v1.`), one over that check-in's
`watt.` (`pqw.v1.`). Peers will require both halves. The key is a 32-byte
ML-DSA-65 seed minted offline, and needs the `webcrypto_modern_algorithms`
compatibility flag (set in `wrangler.toml`):

```sh
set -o pipefail   # and look at the first command alone before you pipe it: wrangler stores an empty value without an error
node server/directory/pqkeys.mjs keygen --out <offline path>/pq-key.json   # prints DIR_PQ_KID, the public key and the kernel's pin line
node server/directory/pqkeys.mjs secret --key <offline path>/pq-key.json | npx wrangler secret put DIR_PQ_KEY --config server/directory/wrangler.toml   # a later replacement
```

Seals are made only while `PQ_SEALS` is exactly `"on"`, and it ships `"on"`
from day one: no client older than the kernel's room for seals exists at
launch. While it is on, a seal key that is missing or does not import fails the
check-in closed.

**Making seals is not requiring them.** An agent requires them once it pins the
public key (`DIRECTORY_PQ_KEYS` in `kernel/src/directory-keys.ts`). The rule,
for the maintainer: **agents that require seals are deployed only once every
host that resolves proofs, the native apps included, makes seals for its own
proofs and accepts them in others', and 24 hours after the last of them does.**
A peer that requires seals refuses every proof without them, and today only
bento/home's check-in seals: a native app's certificate (`dev2.`) carries none,
so its owner would vanish for everyone on the new build. So "on from day one"
does not pin anything. The order:

1. the directory, with the key and `PQ_SEALS = "on"` (the first deploy);
2. native apps get a check-in that seals, and every host that resolves proofs
   runs a kernel that accepts a proof with seals;
3. at least 24 hours after the last of them, so every live browser has checked in and every
   live chain and certificate carries seals (that is the re-attestation: seals
   are made at each check-in, never stored);
4. the pin, and the agents built with it.

## Testing

```sh
node scripts/test-directory-preflight.ts # the first deploy's tools: preflight.mjs, dirkey.mjs, testnames.mjs, where.mjs, wrangler.toml's list of secrets
node scripts/test-directory-stores.ts   # every Durable Object is made in the EU jurisdiction, in one place, and there is no other storage
node scripts/test-directory.ts          # the retired routes, the address normal form, limits
node scripts/test-directory-roster.ts   # the passkey roster, setup links, the void, the reset, mail, headers
node scripts/test-directory-browsers.ts # browser certificates: challenges, enrolment, renewal, the 7-day cap, revocation
node scripts/test-directory-lever.ts    # the incident lever, its records, D1 both ways, and lever.mjs's drill and dry run
node scripts/test-directory-log.ts      # the roster log: VRF vectors, leaf grammar, tree, checkpoints, a test witness, time rules, routes
node scripts/test-directory-void-page.mjs [--chrome]  # the void page in a real browser (Playwright; PLAYWRIGHT_MODULE)
```

Both rigs drive the real worker and Durable Object classes against an
in-memory namespace and a hand-moved clock.

End to end, with every other piece of bento/id (the sign-in host, bento/home
in a browser, a live slides deck) and this directory under `wrangler dev`, on
test keys only:

```sh
node scripts/test-id-local-e2e.mjs          # the rig
node scripts/test-id-local-e2e.mjs --try    # the same, in browser windows you click through
```

A local directory cannot wait 72 hours, so the rig restarts it with
`--var DEV_CLOCK_SKEW_MS:<ms>` (`src/devclock.js`): every `Date.now()` reads
that much later. It is honoured only with `DEV=1` and `MAILER=log`, so a
deployed directory ignores it.

## Mail

Every mail the directory sends (setup and reset links, roster notices, what
the void page did, and any kind added to `MAIL_KINDS` later) goes through
`deliver()` in `src/mail.js`, and with `MAILER = "ses"` through `src/ses.js`:
one Amazon SES v2 `SendEmail` call (`POST
https://email.<SES_REGION>.amazonaws.com/v2/email/outbound-emails`), signed with
AWS Signature Version 4 on WebCrypto, text only, one recipient, the
configuration set named. No AWS SDK, no retries inside the sender.

| SES answers | the caller sees | meaning |
|---|---|---|
| 200 with a `MessageId` | sent | the only "accepted" (a change waits only once its notice was accepted) |
| any other 4xx (rejected, throttled 429, paused, unverified sender), a 2xx without a `MessageId`, a setting that does not read, a recipient that is not a normalized address | an error with no `code` | refused: not sent |
| no answer within `MAIL_TIMEOUT_MS` (the request is aborted), a broken connection, or a 5xx | an error with `code: 'timeout'` | it may still arrive; never reported as "not sent" |
| the address is on the stop list, for a kind the stop applies to | an error with `code: 'suppressed'` | refused before anything is sent |

A failure is logged by kind, status and AWS's error type only: never the
body (it carries 256-bit link tokens), the Authorization header, the secret
or the address.

**The stop list.** SES publishes Bounce and Complaint events for the
configuration set to an SNS topic, which delivers them to `POST
/v1/mail/events` (`src/sns.js`). The route believes nothing before it is
proven, in this order: a body of at most 64 KB; Type `Notification` or
`SubscriptionConfirmation`; `TopicArn` exactly `SES_EVENTS_TOPIC_ARN` (a valid
AWS signature only proves that SOME topic sent it); `SignatureVersion` 2;
`SigningCertURL` exactly `https://sns.<SES_REGION>.amazonaws.com/SimpleNotificationService-<hex>.pem`,
and only then the certificate is fetched; the RSA signature; a Timestamp no
older than an hour. A Permanent bounce or a complaint then records a stop in
that address's Roster object (`mailStop`: reason, subtype, time; no address,
the object is named by the address's hash). The first record stands. A
Transient bounce, Delivery, Send and other events change nothing. A
SubscriptionConfirmation is confirmed by fetching its SubscribeURL only once
that URL is pinned to the same host, action and topic.

Which kinds a stop refuses is `MAIL_STOP_APPLIES` in `src/mail.js`:
`'budget'`, the maintainer's ruling: a stop holds back setup links only, and
account notices are always tried; `'all'` would refuse every kind. Either way a refusal is an error, never a
silent success. A refused setup link is withdrawn, as any refused link is.
How an address leaves the stop list, and how long a record is kept, are the
maintainer's (no expiry and no way out are built).

**What the maintainer sets** (nothing here works until then; every send is
refused and every event answered 503 while a setting is empty): the two secrets
`SES_ACCESS_KEY_ID` (an IAM user's key, allowed `ses:SendEmail` only) and
`SES_SECRET_ACCESS_KEY` (in the first deploy's secrets file; replaced later with
`npx wrangler secret put <NAME>`), and in `wrangler.toml` `[vars]`: `SES_REGION` (an EU region, e.g. `eu-west-1`),
`MAIL_FROM` (the verified sending address on the mail subdomain, optionally
`Name <address>`), `SES_CONFIGURATION_SET`, `SES_EVENTS_TOPIC_ARN`
(`arn:aws:sns:<SES_REGION>:<account>:<topic>`). `MAILER = "ses"` is already set.
In AWS: the configuration set with **SES-side suppression turned off** (its
suppression options list no reasons; otherwise SES answers 200 and drops the
mail, and "accepted" no longer means sent); an event destination for Bounce
and Complaint to the SNS topic, a standard topic with **`SignatureVersion` set
to 2** (a topic starts at 1, and the directory refuses 1, the subscription's
own confirmation included):

```sh
aws sns set-topic-attributes --topic-arn <SES_EVENTS_TOPIC_ARN> --attribute-name SignatureVersion --attribute-value 2
```

the topic's HTTPS subscription to `https://id.bento.page/v1/mail/events`, raw
message delivery off, made once the directory is deployed (it has to answer the
confirmation); and an IAM policy limited to
`ses:SendEmail` on the sending identity and that configuration set.

**Testing:** `node scripts/test-directory-ses.ts` drives the real worker and
Roster object against a fake AWS (an `env.AWS_FETCH` function, which no
wrangler var can be) that re-derives every signature with `node:crypto`; the
signer is also held to AWS's published example vectors
(`fixtures/sigv4-aws-vectors.json`), and SNS events are signed with a TEST key
made for each run, in a self-signed certificate the rig builds (no key file is
kept in the repo). Each rule has a rig row.

## Licence

This directory is licensed under the GNU Affero General Public License,
version 3 only (`AGPL-3.0-only`, full text in [LICENSE](LICENSE)); the rest of
the repository is MIT. It runs as a network service, so anyone who offers a
modified copy to users over a network must offer those users its source.
Contributions to it need the contributor licence agreement in
[CLA.md](CLA.md); see [CONTRIBUTING.md](../../CONTRIBUTING.md#license).

## The passkey roster (option G)

Under option G a bento/id account is a **roster of passkeys** (the kernel's
`ros.` chain, `kernel/src/roster.ts`); no account private key exists anywhere.
`src/roster.js` keeps each address's roster in its own Durable Object
(`Roster`, named by the same address hash) and enforces the directory's half:

- **One constant** (`src/passkey.js` `PASSKEY`): rp `id.bento.page`, and the
  only accepted origin is the sign-in host `https://signin.id.bento.page`. Not
  `https://id.bento.page`, `https://home.bento.page` or `https://bento.page`.
  Native origins join as each is measured; none is listed yet.
- **Registration** is checked here (strict client data, exact challenge and
  origin, never cross-origin, exact rp hash, UP+UV, ES256 P-256 only; the
  directory relies on no attestation). **Assertions** go through the kernel
  verifier with the credential's stored signature counter.
- **A change** is asked for by an unquarantined passkey member over the exact
  new `ros.` text, which names a single-use directory challenge. One member
  added or removed; an added passkey brings its registration over the same
  challenge. It waits **72 hours on the directory's clock**; one change at a
  time. A member removing itself is immediate only while another
  unquarantined passkey stays.
- **Setup** needs a 256-bit single-use setup token, with no attempt counter.
  The token arrives in a **mailed link** (`src/links.js`, below) that opens on
  the sign-in host; it completes only there, in the browser that opens it,
  when that browser makes a passkey.
- **The setup budget** (one link a minute, 3 a day, 10 in 31 days per
  address) can be filled by anyone, so it may hold a link back **only while a
  link it already mailed is still live**. With the budget full and no live
  link, one link goes anyway, and that link lives **24 hours** (a link inside
  the budget lives 20 minutes). Its life is what limits mail beyond the
  budget: a stranger asking as often as they like costs the address at most
  the day's 3 plus one, about 4 setup mails a day, and the address always has
  a live link. A link whose mail is still going out (younger than the
  mailer's 30-second timeout plus 5 seconds) holds the next back as a mailed
  one would, so a burst of starts during a slow send mails one link, not one
  each. A link the mailer refused is withdrawn and holds nothing back.
  Per IP: 10 setup starts an hour. `setup/start` answers the same bytes
  (`202 {"ok":true}`) whatever happened.
- **No other mail ever reads a stranger-fillable budget.** `src/mail.js`
  `MAIL_KINDS` classes every kind of mail: setup links alone may be
  budgeted; roster, reset, void and freeze mail never are. Sending an
  undeclared kind throws, and the rig checks that the budget is read in one
  function per object, called from one place.
- **Log**: every enrolment and change, with the FULL public key it is about
  (and the full key that asked), the request `Origin`, the ceremony origin,
  the opener the sign-in host reports, and the time. The incident lever acts
  on the exact key, so the log never stands in a fingerprint for it.
- **Mail**: every roster mail names the change in words, to the second, with
  the host class, and lists the whole roster. No budget a stranger can fill
  holds one back.
- **The waiting notice gates the wait.** That mail is how the person stops a
  change, so a change waits to take effect only once the mailer has accepted
  its notice. With the mailer down the request fails (503 `{error: "mail"}`)
  and nothing is queued. A change whose object stopped between holding the
  slot and hearing from the mailer never takes effect, and frees the slot
  after 10 minutes. A send counts as failed after 30 seconds, and what
  follows it (marking the change sent, or clearing it after a failure)
  touches the stored change only if it is still that request's: a change
  that was dropped or replaced meanwhile is never brought back (409
  `{error: "superseded"}`).
- **Spent challenges** are one storage key each (`spent:<issued>:<nonce>`),
  kept 10 minutes and swept a few at a time by later spends, and by the
  object's alarm once nobody spends. Anyone can spend a challenge without an
  account, so one growing value would let a stranger fill it to the storage
  limit and break every request on the address.

| route | proof | answer |
|---|---|---|
| `POST /v1/roster/setup/start` `{email}` | none | **always 202**; mails a setup link if the address has no roster and the setup budget allows (see above) |
| `POST /v1/roster/challenge` `{email}` | none | a sealed single-use challenge for that address (5 minutes) |
| `GET /v1/roster?e=` | none | the head `ros.` text and any waiting change, or 404 |
| `POST /v1/roster/setup` `{email, token, dirNonce, reg}` | the setup token + a registration over `dirNonce` | 200 with `ros.0` |
| `POST /v1/roster/request` `{email, ros, credId, assertion, reg?, rq?}` | a member's assertion over `ros` (+ the new passkey's registration for an add) | 202 queued, or 200 for an immediate self-removal; 403 `cooldown` for 72 h after its last change was cancelled |
| `POST /v1/roster/request` `{email, ros, signer, cns, sig, …}` | a consent key's request: its key, its `cns.` (purpose `roster`) over `ros` and the signature; for any member's request, `cosign: {signer, cns, sig}` from another ripe consent key; for adding a consent key, `newKey: {cns, sig}` from that key (consent.js) | 200 in force at once when the asker or the co-signer is ripe (72 h at the request), once the notice was accepted; else 202 queued (7 days for any key added from a browser, a consent key included, on an account with a ripe consent key); a co-sign that does not count is a 400 |
| `GET /void`, `/void.js`, `/void.css` | none | the void page (below): fixed bytes, nothing read or changed |
| `POST /v1/void` `{email, token, choice}` (60 an hour per IP) | the void token | `choice` `cancel`, `remove` or `undo`, as the token allows: 200 `{done}`; 409 `late` `{at, by?}` (what it was for took effect; `by: 'reset'` when a reset did), 409 `used` `{at}`, 409 `preempted` `{at}` (a reset cancelled the change), 409 `busy` (another press or a reset holds the roster: try again), 400 `invalid` (a token the directory does not know), 400 `choice` (not offered; the token is kept), 503 `mail` (Remove whose notice the mailer refused: nothing changed), 503 `mail-timeout` (the mailer did not answer in 30 s: nothing changed, but the notice may still arrive, so the page says it may and that the page is right) |
| `POST /v1/roster/reset/start` `{email}` (10 an hour per IP) | none | **always 202**; mails a reset link if the address has a roster, no reset waits, and no reset link is live |
| `POST /v1/roster/reset` `{email, token, dirNonce, reg}` | the reset token + a registration over `dirNonce` | 202: the reset waits 72 h, preempting any waiting change |
| `POST /v1/roster/reset/void` `{email, text, credId, assertion}` | a member's passkey over `text` = the kernel's `vrs.<b64u(address)>.<sha256(reset ros.)>.<dirNonce>` (the roster challenge is read from it and spent first) | 200 `{done: 'stopped', removesAt?}`: the reset is dropped, a removal it set aside waits again (its undo link still works), the address is mailed and the stop logged (`reset-stop`), and the reset's own link then answers 409 `stopped`. 409 `no-reset`; 403 `new-account` when the reset was FIRST asked in the account's first 14 days (an undo's re-ask keeps that time); 400 `signer`; 403 `quarantined`; 400 `signer-kind` (a recovery or consent key: not wired yet); 409 `busy`; 400 `assertion-sign-count` (the counter, which the directory compares and stores in the same step); otherwise the kernel's reason (`reset-mismatch`, `address`, `assertion-…`) |

**The countersign.** Every link is countersigned (`rip.`, the kernel's
format) with the online key when it takes effect, never at request: the
setup head at once, a member's change at 72 hours, under the authority word
for the act (`m` member change and setup, `q` suspension on a void, `x` the
suspended passkey's removal, `u` its undo, `r` a reset).

**The void (G3, G4).** Every waiting notice carries a void link to the void
page, a 256-bit single-use token in the fragment with no count of wrong
guesses. For a member's change the page offers *Cancel this change* (the
change is dropped; the passkey that asked cannot ask again for 72 hours) and,
while another live member would remain, *Cancel, and remove the passkey that
asked for it* (that passkey is suspended at once and its removal waits 72
hours; the removal's own notice carries a link that puts it back). A reset
offers Cancel only. A cancel never waits on the mailer; a Remove waits for
its notice, since that carries the undo.

**The hold.** A Remove and a reset send their mail BEFORE they act, so first
they hold the roster, for the mailer's timeout and a margin: while the hold
is on, the waiting change cannot take effect, and another press, a reset or a
member's request is refused (`busy`, or `pending`) before any mail of its own
goes. So every mail states an act that then happens. A mailer refusal takes
the hold off. A send that outlives its hold (the object stopped) acts only if
nothing changed meanwhile and no one else holds the roster.

**Ended links.** The directory remembers the last 16 void links whose life
ended, by their token's hash, and says how: `late` (with the time it took
effect), `used`, or `preempted`. The page never says "Nothing changed" when it
cannot know.

**The reset (G5).** For someone who has lost every passkey: a mailed link
(no budget holds it back; a live one holds the next back, and it lives a
day) completes on the sign-in host with a new passkey, then waits 72 hours
and preempts whatever change waits. A waiting member change is cancelled for
good; a waiting removal of a suspended passkey is only set aside: its undo
link keeps working (the reset then starts its 72 hours again, since the chain
takes no link asked for before the one before it took effect), and if the
reset is stopped the removal waits again at its own time. It can be stopped from its own notice's
link; by a member's passkey (the kernel's `vrs.`, checked by `verifyResetStop`
over the chain the directory holds) only for a reset FIRST asked once the
account was 14 days old, counted from its setup. An undo that asks a reset
again keeps that first time (`firstRequestedAt`), so it never makes a young
reset stoppable; the kernel is given the re-asked time, which its order rule
needs. When it takes effect the roster is
that one passkey. `GET /v1/roster` reports `createdAt` and `newAccount`.

**Not built yet**: the chain route, recovery-key members (a reset stop by a
recovery key or a consent key is refused by name), route D (a phone
approving a browser), and deletion without a passkey.

### Account deletion (`src/deletion.js`)

| route | body | answer |
|---|---|---|
| `POST /v1/roster/delete/challenge` | `{email}` | `{challenge}`, sealed for its own audience (`adel`): no other request's challenge carries a deletion |
| `POST /v1/roster/delete` | `{email, text, credId, assertion}` (a passkey); `{email, text, signer, sig}` (the recovery key); `{email, text, signer, cns, sig}` (a consent key) | **202** `{requestedAt, ripensAt}` queued; 400 `grammar` (the text is not an `adel.`; the challenge is NOT spent), `nonce`, `rq`, `signer`, `proof`, a kernel reason; 403 `cooldown`, `quarantined`; 409 `pending`, `roster-head`; 410 `deleted`; 503 `mail` |

`text` is the kernel's `adel.<b64u(address)>.<headHash>.<dirNonce>` over the
current head, signed by an unquarantined member (the kernel's `verifyAdel`
is the one verifier; the object spends the challenge first and checks a
passkey's counter). The rules:
- It is QUEUED like a change: one at a time (409 `pending` while anything
  waits, a removal's undo window included), 72 hours on the directory's
  clock, and only once its waiting notice was accepted by the mailer. The
  notice says DELETE in words, the second, the host class, the key that asked
  by name and age, the whole roster and the void link. No budget holds it back.
- An opener can never cause a deletion: a request naming one (`rq`) is refused.
- The void link is kind `d` (Cancel or Remove) or `e` (Cancel only, when the
  asker is the only live member). **Cancel bars the asker 72 hours whatever its
  kind**, so a stolen key cannot re-file the moment it is voided and keep the
  owner's removal of it out of the queue. **Remove** suspends the asker at once
  with a `q` link that carries the `adel.` and its proof (the kernel verifies
  it), and queues its removal with an undo link, as for a member change.
- **A reset request drops a waiting deletion**: logged `preempted`, never set
  aside, and stopping the reset does not bring it back.
- When the wait ends it is carried out only if it is still the waiting change,
  the hold is off, the head is still the one it named and its times say 72
  hours passed. The directory first signs the deletion record (the kernel's
  `rdel.`: storage name, last head hash and seq, requested and deleted times):
  without the key nothing is removed. Then every other key the object holds
  goes (chain, passkeys, browser certificates, cooldowns, tokens, challenges,
  the event log) and the address is told.
- Afterwards `GET /v1/roster` and the browser head answer **410**
  `{error: "deleted", deleted: {text, sig}}`, a certificate's status answers
  `{state: "deleted", deleted}`, a check-in 403 `deleted`, the deletion's void
  link `deleted`: never a bare 404 or `unknown`. A new setup at the address
  works; its head carries the earlier record (`deleted`), so a peer with the old
  pin reads it as a new account that changed.

Not decided here (the maintainer's): deletion without a passkey (a mailed link,
which would need a member's stop statement to be no faster or less stoppable
than a reset, or "reset, then delete"), and how long the record is kept.

### Mailed links: the contract with the sign-in host

`src/links.js` is the only place a link is built, and the sign-in host
(`server/signin/`) must read exactly this format:

    <SIGNIN_ORIGIN>/setup#v=1&e=<address, percent-encoded>&t=<token>
    <SIGNIN_ORIGIN>/reset#v=1&e=<address, percent-encoded>&t=<token>

(and the void link, `https://id.bento.page/void#v=1&e=…&t=…&k=c|o|r|u`, the
one link that opens on the directory itself: the void page runs no ceremony.
`k` picks the buttons it shows; the directory decides what the token may do.)

- `SIGNIN_ORIGIN` is the sign-in host (`src/passkey.js`). Never
  `id.bento.page`, which serves no page that reads a link.
- Everything is in the fragment, which no browser sends to a server: a mail
  scanner that fetches the link gets the bare page, cannot make a passkey,
  and never sees the token. No route anywhere completes on a GET.
- `v` is `1`; `e` is the normalised address; `t` is 32 bytes, base64url
  without padding (43 characters). Any other key, a missing or repeated one,
  a query string or another path: refuse (`parseSetupLink` is the reference).
- The page clears the fragment from the address bar first, then, once the
  person makes a passkey over a fresh `POST /v1/roster/challenge` for `e`,
  sends `POST /v1/roster/setup {email: e, token: t, dirNonce, reg}`.

### Browser certificates (`/v1/web/*`, `/v1/home/*`, `src/browsers.js`)

A browser's device key is certified by a roster passkey on the sign-in host
(the kernel's `wdev.`, `kernel/src/devices.ts`) and kept in force by the
directory's countersign (`watt.`): 24 hours at most, never past 7 days after
the ceremony. The `/v1/web/*` routes answer CORS to the sign-in host only and
the `/v1/home/*` routes to bento/home only (never `*`, with `Vary: Origin`);
each requires that Origin and refuses any other, or none, with 403 `origin`.
Bodies are JSON, sent as text/plain.

| route | answer |
|---|---|
| `POST /v1/web/challenge` `{address}` | 200 `{nonce, at, rosHash}`: a challenge for an enrolment, the directory's time for it (the ceremony time), and the hash of the latest ripened roster head; 404 for an address with no account |
| `POST /v1/web/enrol` `{text, rq, assertion}` (60 an hour per IP) | 200 `{ok, wdev, watt}`; 400 `text`, `rq`, `assertion`, `nonce`, `ceremony`, `head`; 403 `signer`, `assertion`; 409 `device-known` |
| `POST /v1/home/challenge` `{address}` | 200 `{nonce}`: a challenge for a renewal; 404 for an address with no account |
| `POST /v1/home/checkin` `{wren, sig, pin?}` (120 an hour per IP per address, once the signature verifies and the challenge is the directory's) | 200 `{watt, wattSig, signer, assertion, roster, incidents}` (the roster as kernel RosterLink objects from the pinned head, or from setup); 403 `{error: unknown \| revoked \| retired \| cap, incidents}`; 400 `wren`, `nonce` |
| `POST /v1/home/retire/challenge` `{address}` | 200 `{nonce}`: a challenge for a retirement (its own audience); 404 for an address with no account |
| `POST /v1/home/retire` `{wret, sig}` (20 an hour per IP per address, once the signature verifies and the challenge is the directory's) | the kernel's `wret.` WITHOUT a successor, signed by the browser key it retires. 200 `{ok, retiredAt}` (a key already retired: the first time, nothing new written); 400 `wret`, `successor`, `nonce`; 403 `unknown` |
| `POST /v1/web/signin/challenge` `{}` (120 an hour per IP) | 200 `{nonce}`: a sign-in challenge, 5 minutes |
| `POST /v1/web/signin` `{nonce, assertion}` (60 an hour per IP) | 200 `{address, passkeys}`: the account a discoverable passkey belongs to, named by the first 32 bytes of its 48-byte user handle, and that account's passkeys for the person themselves: `[{pub, credId, addedAt, how}]`, `how` being `setup`, `browser` or `app` as the mails say it, null where the record does not say. No other answer lists it: `GET /v1/roster` has no credential ids and no date per passkey (the account's own `createdAt` and the head's `created` it does have, and the chain a signed-in bento/home gets carries each version's time); 400 `nonce`, `assertion`, `assertion-<reason>`; 403 `not-member`, `quarantined`. Nothing is logged or mailed; the passkey's counter is stored |
| `POST /v1/web/signout/challenge` `{address}` | 200 `{nonce, at}`; 404 for an address with no account (a per-IP lookup) |
| `POST /v1/web/signout` `{text, assertion}` (60 an hour per IP; 3 accepted a day per account) | `text` is the kernel's `wout.<b64u(address)>.<at>.<nonce>`. 400 `text`, `nonce` (spent first; `at` must be the challenge's), `assertion`, `assertion-<reason>`; 403 `not-member`, `quarantined`; 429 `rate-limited` past the account's sign-outs for the day; 200 `{ok, at, signedAt}` |
| `GET /v1/device/status?e=<address>&c=<sha256 of the certificate>` (CORS `*`) | 200 `{state: ok \| revoked \| retired \| cap \| unknown, incidents}` |

- A browser challenge is sealed for its audience (enrolment, renewal or
  retirement) and
  its address and lives 60 seconds. The address's object spends it before any
  other check, so reuse, a failed assertion and a challenge used at the other
  route each use it up. Nothing is stored when one is issued.
- Asking for one costs a per-IP lookup (the budget `GET /v1/roster` uses; both
  answer 404 for an address with no account) and one of 20 an hour from that
  IP for that address, enrolments, renewals and retirements counted apart. No count is
  shared by every caller.
- A check-in is counted (120 an hour per IP per address) only once its
  signature verifies and it carries a challenge the directory issued for that
  address. A `wren.` verifies under the key it names, so anyone can make one:
  a check-in without such a challenge, from the owner's network, never uses
  up the owner's renewals and writes no count.
- An unreadable `INCIDENTS` list answers 500 at enrolment and check-in alike,
  before the challenge is opened: nothing is countersigned and the challenge
  is left.
- An enrolment must name the challenge's own time, the latest ripened head,
  bento/home as the page that asked, an unquarantined passkey member, an
  assertion from the sign-in host with a forward-moving counter, and a device
  key never enrolled before.
- A renewal's `wren.` signature is checked before its challenge is spent (only
  the browser that asked knows it). It is refused for an unknown key, a revoked
  one (signed out everywhere, marked by the incident lever, its account deleted,
  or its passkey removed, suspended or added again since the ceremony), and from
  7 days after the ceremony. Membership is judged against the head the check-in
  itself ripens, so a removal that came due is in force even if no alarm and no
  other request ran first. The judgement fails closed: no head, a head without
  members, no passkey record, or an `addedAt` or ceremony time that is not a
  time each read as revoked. These refusals are what bounds a peer's view of a
  signed-out, deleted or revoked browser to its last countersign (24 hours).
- A browser key RETIRES itself (`src/retire.js`): bento/home signs the
  kernel's `wret.` with the key, without a successor, over a retirement
  challenge, whenever it stops keeping or trusting the key (a local sign-out,
  a key found extractable, a new ceremony that replaced it). The signature is
  checked before the challenge is spent. Only a browser key this address
  enrolled can be retired (anything else is 403 `unknown`, nothing written).
  From then on its renewals are refused (403 `retired`), so a copy taken
  earlier dies with its last countersign, within 24 hours. The retirement is
  kept for the life of the account (`rt:<key>`, which the certificates' sweep
  never deletes), so the key can never enrol again (409 `device-known`) and
  nothing un-retires it: not a suspension undone, not the lever. It is logged
  (`wret`) and not mailed, because it happens at every routine sign-out and
  sign-in. It is not a revocation: it touches no other certificate and no
  sign-out cut-off, and the status route reads `retired`, never `revoked`, so
  peers never show a routine renewal as a revoked sign-in (a certificate
  that IS revoked still reads `revoked`). It is never a gate at a ceremony:
  an enrolment looks only at its own new key. The form naming a successor
  is refused (400 `successor`).
- `ob` is 1 when bento/home asked (the `rq` the sign-in host reports), in the
  countersign and on every event-log entry; nothing decides on it.
- `mb` in the countersign is the account's mailbox state: 0 while the address
  is confirmed, which is every account today (the address is proved at setup,
  and nothing yet asks for it again), else the time it went unconfirmed.
- `incidents` comes from the `INCIDENTS` variable, `[{id, from, to}]`; a list
  that does not read answers 500 and countersigns nothing.
- Signing out everywhere is a time, the moment the sign-out is accepted (not
  the time in the signed text; both are logged): every browser certificate
  made by then is refused (403 `revoked`, and the status route says
  `revoked` at once), and a ceremony whose challenge was issued by then
  cannot finish. A countersign already issued stays valid at peers that do
  not check the status route, for up to 24 hours. It is logged
  (`signout-all`) and mailed to the address naming the passkey that signed
  (roster mail, never held back). At most 3 are accepted per account in any
  24 hours, whoever signs them and from whichever IP (security's D-W2 on
  #962): a stolen member key could otherwise keep every browser signed out
  until it is removed. A refused one revokes and logs nothing; the incident
  lever is not counted.
- A sign-out's `wout.` and its assertion are checked by the kernel's
  `verifyWout`, the one verifier, over the account's stored chain (verified
  as a peer verifies it, with `src/consent.js` `chainOpts`: the directory's
  own keys, retired ones included, and the consent rp, so an account holding
  a consent key signs out too; a reset stop reads the chain the same way)
  and with the sign-in host as the only origin. The directory spends the
  challenge before it and keeps what the kernel does not: the passkey's
  signature counter (it must move forward, and is stored compare-and-set;
  `src/dirkeys.js` reads it) and the per-account limit.
- A sign-in challenge is spent in the object of the account the passkey's
  user handle names (once per account); a handle naming no account is
  refused before anything is written. A passkey's signature counter is
  stored only over the value its assertion was checked against.
- Not here yet: a `dev2.`
  made by a passkey alone, a retirement inside a new ceremony's own request
  (bento/home retires the old key by its own request instead), and mail for
  a new browser.

A path that is no route answers 404 with no CORS at all.

**What id.bento.page answers**: JSON with `nosniff`, a Permissions-Policy that
turns off WebAuthn create and get, a CSP with `default-src 'none'` and
`frame-ancestors 'none'`, and `X-Frame-Options: DENY`, on every response. It
serves no `/.well-known/webauthn`. The Permissions-Policy does not cover the
WebAuthn Signal API, so no page here may run script, except the void page
(`src/voidpage.js`), under its own headers: script, style and fetch from its
own origin only, nothing inline, `frame-ancestors 'none'` and DENY, no
referrer, no caching, the same Permissions-Policy, and Trusted Types with no
policy. It is fixed text, sends nothing until a button is pressed, takes the
token out of the address bar first, and calls no WebAuthn or Signal API.

Rigs: see Testing above.

## The backup (`src/backup.js`, `src/restore.js`, `backup.mjs`)

Accounts and log, written to a bucket at **a second provider in the EU, not
Cloudflare**, over the common S3 interface. `BACKUP` is `"on"` or `"off"` and
nothing else: any other word refuses every change. `"off"` is for the testers'
phase; whatever is made meanwhile is noted, and written once it is on.

**What the provider has to offer.** `backup.mjs probe` tries each of these on
the real bucket, with both keys, but the first:

- the bucket is kept in the EU (the contract says it; no request can);
- **versions**: a replaced object stays as a version;
- a rule that removes **replaced** versions after 30 days, and no rule that
  removes current ones;
- a **writing key that can only write**: not read, not delete;
- a **reading key that can only read**, for the owner. The directory never has it.

**What is written.** One object per account, with its whole stored state; the
log's lines in runs, and its newest checkpoint; the incident records; once a
day, a signed list of every object and its number. Not saved: challenges,
unused setup and reset links, rate counters, the browsers' daily renewals. Each
is encrypted to an offline key (X25519 with ML-KEM-768, AES-256-GCM), signed by
the directory, padded to steps of size, and named by a keyed hash.

**When.** A change that gives or takes something is in the backup before it
exists, and in the log only after that. A person waits for one write, at most
5 seconds, then reads that nothing changed. Within about a minute the account is
written again as it was really stored, so each step costs two writes. The log
publishes no checkpoint whose lines are not in the backup.

| the backup cannot be reached | |
|---|---|
| setup; asking to add or remove a passkey, for a reset, for a deletion; a passkey removing itself | refused (503 `backup`): nothing changed, no mail |
| a waiting change that is due (addition, removal, reset, deletion) | goes on waiting, tried every minute; it can still be stopped |
| cancelling, "Cancel, and remove the passkey that asked", putting one back, stopping a reset or a deletion, an incident mail's revert, signing out every browser, the incident lever | go on, and are written later |
| signing in, a browser's renewal, checking work | go on |

**One object every change depends on.** `Backup` keeps what is owed, and a
change waits until it has noted the account (at most 3 seconds, then "backup").
So it is kept light: noting is a few small writes, the public status is one
read and is kept for a minute in front of it, and whatever goes through all
accounts does so page by page in its alarm. Restarted, it loses nothing: all of
it is stored, and the alarm comes back. Slow or gone, new changes are refused,
while everything in the table's last two rows goes on, up to 3 seconds later
once a minute for each account; an account that could not be noted remembers
that itself. Measured in the local runtime (2026-12-28):
it takes some 330 notes a second one after the other and 700 with 50 to 300 at
once; at 1,000 in the same instant 260, and then many wait longer than the 3
seconds and are refused. The incident lever and the mail stops come one account
after the other, wait for nothing, and are far below that. Cloudflare's own
speed is not measured.

**What the last seconds before a loss can cost.** A change that waited for the
backup is in it. What waits for nothing (a cancel, a suspension, a sign-out) is
written some 5 seconds later, up to a minute if a run is under way, and after
everybody else if everything is being written again (a new `BACKUP_EPOCH`); if the storage is lost in between, a restore does
not know of it. Every browser is signed out by a restore anyway.

**Deleted accounts.** The deletion record replaces the account's object, and is
written once more a day later in case an older write arrived late. The versions
with the account in them are gone 30 days after they were replaced. A day after
that its id is struck from the list, so nothing can write that record again:
with a new, empty bucket the ones struck before are not in it, and after a
restore from there such an address reads as never used instead of deleted. The
account itself never comes back.

**Looking after it.** `GET /v1/backup/status` says whether it is on, since when
something is owed and when something was last written, to the hour, never how
much; `where.mjs` reads it and says STOP past two hours. Every week, on the owner's
computer (no offline key needed):

```sh
node server/directory/backup.mjs check --public <backup-public.json> --read <reading key file> --log <checked.json>
node server/directory/where.mjs --frame https://<frame site> --log --keep <checkpoint file> --backup-check <checked.json>
```

`check` reads the whole bucket and names what is missing, broken, older than it
should be, or not the directory's. It has to be run more often than every 30
days: after that, what somebody wrote over is gone. `where.mjs` says STOP once
the last good one is 14 days old. Keep the checkpoint file: a restore is held
against it. `where.mjs` writes only a longer log's checkpoint over it, and says
STOP if the log has become shorter or another one.

**Changing a key.**

- *The writing key* (known to somebody, or lost): a new one at the provider, the
  old one inactive, `npx wrangler secret put` twice. If something was written
  over, change `BACKUP_EPOCH` to any other text and deploy: everything is
  written again.
- *The signing key*, `BACKUP_SIGN_KEY` (the Worker's secrets may be known):
  `backup.mjs newsign --offline … --last <day> --out …`, off line; the new
  secret; another `BACKUP_EPOCH`. The old key then counts for nothing the
  provider received after that day.
- *The names' key*, `BACKUP_NAME_KEY`: **never, for the same bucket.** Every
  object would get another name, and the ones under the old names would stay
  there for good, deleted accounts too. Only together with a new, empty bucket.
- *The offline key* (lost, or known to somebody): `backup.mjs newoffline
  --public … --online … [--offline <the old one>] --out …`, off line, **never
  `keygen`**, which would make other signing and names' keys too; the new
  `BACKUP_KEY` and `RESTORE_PUBKEY`, another `BACKUP_EPOCH`. Given the old
  file, the new one opens what was written before as well. Lost, the versions
  from before cannot be opened by anybody, nor the records of accounts deleted
  more than 31 days before; a restore counts them. Known, whoever also reads the bucket
  can read what is there until those versions are gone; and another names' key
  and bucket are not needed.

### Closing the directory (`CLOSED`, `src/closed.js`)

While `CLOSED` in `[vars]` holds a word, `pause-<date>` or `restore-<date>`,
every request answers 503 `closed` and every alarm only looks again later:
nothing takes effect, nothing is published, nothing is written to the backup.
Taking the Worker's name away does **not** do that: without a name it goes on
running, changes that wait take effect, and nobody can stop them, because the
links in the mails answer nothing.

**Time while it is closed does not count.** Whatever was waiting then waits at
least as long as was left when it closed (for a restore: when the copy was
made), and never less than 24 hours. That begins only once a mail that says so,
with a link that works, was accepted; until then it waits, and the mail is tried
again after 10 to 15 minutes, then more and more rarely, up to 6 to 9 hours
apart. A **deletion** alone does not wait for that mail for ever: refused for 14
days, it takes effect, since the person asked for it and had a mail with a link
when they did. The links from before keep working too. An account notices within an hour
that the directory was closed: a shorter closure can pass unnoticed, and then
the time counts.

### Restore

Into an **empty** directory, from the owner's computer. RUNBOOK.md, "Restore",
has the steps. `backup.mjs restore` reads the bucket, opens it with the offline
key and says what it would write; with `--go` it writes it, each part signed for
this origin, this restore number and this one object. The directory takes it
only while `CLOSED` holds that number, answers 503 to everything else
meanwhile, and takes nothing into an object that holds something already.

- **The log** comes back line by line and must give every checkpoint known, the
  one the owner kept included, or the restore stops and sends nothing. It then
  goes on where it stood. Of the lines newer than the last checkpoint, which may
  be lost, those of the accounts' changes, of what waits, of deletions and of
  incidents are put back; a cancel's, and a request's that ended since, are not.
- **Accounts** come back as they were in the newest copy (or on a chosen
  `--day`), with what was waiting: it waits on ("Closing the directory" below),
  and its mailed links still work. Every browser is signed out.
- **Deleted accounts stay deleted**, whatever day is chosen, and an account set
  up after that day comes back as its newest copy.
- **What was stopped since that day stays stopped**: the newest copy is asked
  too, so a change cancelled minutes before the loss does not wait again.
- **LOCKED**: the log, or the account's newest copy, knows a later change than
  the copy has (an older day was chosen, or the newest copies are lost). A removed passkey could
  be on it again, so none works: no sign-in, no change. The person is mailed
  which day the copy is from and when it was changed since, and a reset by
  mailed link, with its 72 hours, unlocks it.
- **Other people** see everybody verified as before. Only somebody who has had
  the same document open since before the loss reads "not verified" beside a
  person whose account was locked and reset, until they open it again (measured
  with the kernel's resolver, `scripts/test-directory-restore.ts`, R8).
- **Which version counts**: the highest number signed by a key that still
  counted when the *provider* received it. A number that jumps far above the one
  before is not followed, and is named; `--follow <name>` takes it. A version
  that is broken or not the directory's is counted and passed over. One that
  could not be *read* ends the command: nothing is decided on half a bucket.

**When the log is lost** (the restore says STOP: a published checkpoint has more
lines than the backup, or other ones): that log has ended. It must not go on
from an older state, because two histories under one name are exactly what it
exists to rule out. A new log needs a new name (`…/v2`), new keys, and a public
word about it. Ask before doing anything.

## The incident lever (`src/lever.js`, `src/obindex.js`, `lever.mjs`)

If bento/home's served code may have been hostile over a window [t0, t1], the
maintainer pulls the lever. Over that window, for every account with an event
asked for at bento/home's request (`ob` = 1, `rq` = bento/home as the sign-in
host reported it), it:

1. revokes each browser certificate whose ceremony was in the window at
   bento/home's request (`ceremonyAt` in [t0, t1], both ends included; `ob`
   exactly 1, so a record with `ob` 0 or none is untouched). The kernel's
   `leverCovers` decides, as every peer does: never the enrolment's
   `loggedAt` or a renewal. One already signed out is
   included: its mark becomes the incident's and keeps its earlier time. The
   mark is sticky (`revokedBy: 'incident'`): no undo, re-add or new head
   brings it back. A
   peer that is offline still accepts it until its countersign expires, 24
   hours at most;
2. voids a waiting member change asked for at bento/home's request in the
   window, as a Cancel: nobody is suspended and no cooldown is set. A reset, a
   change asked for elsewhere, and an account under a hold are left alone (a
   held account is finished by a later run);
3. for each member change in the window that has taken effect and added one
   passkey, mails a **Revert this change** link (the void page, kind `v`,
   single use, 30 days, no attempt counter). Pressing it suspends the passkey
   the change ADDED (kernel authority `l`, carrying the cited change) and
   queues its removal 72 hours later (`x`), with an undo link (`u`). The
   passkey that asked is never touched. A change that removed a passkey cannot
   be reverted by the directory (no directory word adds a member): the mail
   says so in words;
4. mails each affected address once (kind `incident`, never held back by a
   budget): the revoked browser keys by full fingerprint, the voided change,
   the changes with their revert links, and the whole roster;
5. publishes the incident record, open and then closed. Every browser
   check-in and status answer carries `{id, from, to, inc, sig}`: `inc` is the
   kernel's `inc.` text signed by the directory's online key, never issued
   with a `to` after its `issuedAt`. Records in the `INCIDENTS` variable are
   served the same way. A store that does not read answers 500.

While any record is open, a new browser enrolment and its challenge answer
**503** `{error: "incident"}` (`INCIDENT_ENROL` in `src/browsers.js`: the
maintainer's ruling; `'allow'` would restore the earlier behaviour). A revoked
certificate's status says why: `by: 'incident'` (with the incident's id),
`'signout'` or `'member'`.

How it finds the accounts: a Worker cannot list its per-address objects, so the
`ObIndex` object keeps, per UTC day, the storage name (a hash, never the
address) of every account with an `ob` = 1 event that day: an enrolment under
its ceremony's day (the challenge's issue time, the `ceremonyAt` the lever
judges), a change under its `requestedAt`'s. The Roster object
writes it before it stores, logs or countersigns anything for the event, and a
failed write fails the request: the index can over-include, never miss one.
It is kept for the life of the account, like the log.

The route, `POST /v1/lever {cmd, sig}`, has no CORS and is in no public list.
The command is the directory's own text,
`lvr.<op>.<id>.<t0>.<t1|empty>.<cursor|empty>.<n>.<issuedAt>.<nonce>`, signed
by the offline lever key; it must be issued within 5 minutes and its nonce is
single use. `plan` is a dry run of `run`: it changes nothing and spends no
nonce. Every answer is counts only.

```sh
node server/directory/lever.mjs --directory https://id.bento.page --key <jwk> --id <id> open  --t0 <time>            # dry run
node server/directory/lever.mjs --directory https://id.bento.page --key <jwk> --id <id> open  --t0 <time> --apply
node server/directory/lever.mjs --directory https://id.bento.page --key <jwk> --id <id> run   --t0 <time> --t1 <time> --apply
node server/directory/lever.mjs --directory https://id.bento.page --key <jwk> --id <id> close --t0 <time> --t1 <time> --apply
node server/directory/lever.mjs --drill --directory http://127.0.0.1:8787 --key <drill jwk>   # a local directory only
```

Running it against id.bento.page, and choosing the window and the id, are the
maintainer's. The drill refuses any host but a loopback one before it sends
anything. Start a local directory with TEST keys first (from
`server/directory`):

```sh
node lever.mjs devvars --out .dev.vars --key <scratch path>/drill-key.jwk   # fresh test keys; refuses to overwrite either file
npx wrangler dev --port 8787 --ip 127.0.0.1 --local --var DEV:1              # reads .dev.vars (git ignores it)
node lever.mjs --drill --directory http://127.0.0.1:8787 --key <scratch path>/drill-key.jwk
```

(`--var DEV:1` too: wrangler takes from `.dev.vars` only names `wrangler.toml`
knows, and `DEV` is deliberately not one of them. It warns that the two SES
secrets are missing: a local directory logs its mail.)

`.dev.vars` holds `DEV=1`, `MAILER=log`, a test `DIR_KEY_JWK` with its
`DIR_KID` (`dev-1`) and `DIR_PUBKEYS`, a `CHALLENGE_KEY`, a test `DIR_PQ_KEY`,
the roster log's two test keys, `MIN_COUNTERSIGN_AT` (2026-01-01), and the
drill key's `LEVER_PUBKEY`. Without `DIR_KEY_JWK` and `DIR_KID` nothing can be enrolled or
countersigned, and without `DIR_PUBKEYS` the drill cannot check the record's
signature. None of these are real keys; never reuse them.

The drill first seeds a victim through the public routes (`drill.mjs`): an
account with a software passkey, a browser enrolled at bento/home's request
and a second passkey asked for there, still waiting. Then it opens an
incident, plans, runs, runs again and closes. It fails unless the run revoked
at least one certificate, voided at least one change and mailed, and the
victim reads back revoked by that incident (its id in the status answer),
with no waiting change and one incident mail; a second run must change
nothing, and the closed record must verify. A local directory logs its mail
rather than sending it, so the setup link and the incident mail are read back
through `POST /v1/dev/mail` (`src/devdrill.js`). Each read-back is signed
by the drill key, over the address it reads, and the route verifies it
against `LEVER_PUBKEY`; it answers as an unknown route given the same body
(404) unless `DEV` is `1`, `MAILER` is `log`, `LEVER_PUBKEY` is set, the
caller reports a loopback address and the signature is good, fresh and not
replayed. The signature is the gate, not the address: `wrangler dev` takes
`cf-connecting-ip` from the client, so on a dev directory bound to a LAN
address anyone can claim 127.0.0.1 (and it rewrites the request's host to
id.bento.page, so the host cannot be the test either). A deployed directory
has `MAILER = "ses"` and no `DEV`. While an
incident is open a new browser is refused (D1), so the drill seeds before it
opens; a local directory left with an open incident by an interrupted drill
must have it closed first. The rig runs the same drill in process.

Runs may be repeated, and a later run may cover a wider window (a later `t1`,
or an earlier `t0` no earlier than the record's `from`). Each account keeps,
per incident, which certificates and changes a mail already named
(`lever:<id>`), so a later run acts on and mails only what is new, and a run
over the same window mails nobody twice. That includes a change the mail
could only name in words (one that removed a passkey, or one whose added
passkey was the only usable one, or is no longer on the account or suspended): it is marked by
its seq once mailed, so a later run never turns it into a revert offer, even
if the account has since gained another live passkey. The mail has already
told the owner about it. A void whose mail failed is kept
(`leverOwe:<id>`) until a mail names it. A run that leaves an account
unfinished (a hold, or a failed mail) says so and exits 3: run the same
command again later.

`close` runs nothing. While an incident is open, a member change asked for
through bento/home is still accepted (the ruling refuses new browsers only). A change asked for after
the last run and before `close` is voided only by another run, and only while
it is still waiting (72 hours). So after `close`, run once more over the
closed window, with the same `--t0` and `--t1`.

A browser check-in reads the incident records only after its signature, its
challenge and its per-IP charge pass: the records are one global object,
which a junk request must never reach.
