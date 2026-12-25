# Improvement brief: bento/mail (mail/): mail and calendar

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

An unreleased, local-only mail and calendar file. You can import .eml/.mbox, then read, triage and search the messages. HTML mail is shown sanitized in a sealed frame. Writing a message only saves a draft or downloads an .eml, because nothing can send. The calendar works well: month, week and agenda views, correct time zones and DST, drag to create, move and resize, .ics import and export, and RSVP cards for invitations. A full JMAP client, an IndexedDB cache and token storage are written and tested but no UI uses them, so you cannot connect an account, sync or send.

## Maturity

Unreleased. The README calls it 'a scaffold', but it is well past that. It is not in scripts/apps.mjs, has no release, the update manifest at bento.page/releases/mail/ is empty, and the format may still change without migration. About 13.8k lines of TS/CSS in 39 files under mail/src, plus 15 rigs (about 6k lines). WORKS END TO END: (1) the format and load contract (model.ts: deterministic repair, refuses rather than replaces unreadable files, additive unknown fields, credential keys stripped from accounts); (2) a store with named undo and redo, saving into the file, Save as, and the outgoing() check against held tokens on every export (outgoing.ts); (3) the mail view (mailview.ts, 991 lines): folders with roles, labels with colours, threading (thread.ts), virtualized list tested at 5,000 messages, search operators from: to: subject: has:attachment/invite is:unread/starred in: label: before: after: (search.ts), a reader in an empty-sandbox frame with no hrefs (links are numbered and listed below the message and open after you confirm), remote images allowed for one drawing only, view source, reply / reply-all / forward quoting plain text, an attachment-capable composer that writes to Drafts or downloads .eml, import of .eml/.mbox by picker or drop, export of one .eml or the whole mailbox as .mbox; (4) keys j/k/Enter/o/ / e # s u c r a f 1 2 ? and ⌘S ⌘Z ⌘, (commands.ts: keys are commands); (5) a bar matching slides (#1136): File menu, title edited in place, Save with caret, shortcut sheet, help, Preferences (theme, time zone); (6) the calendar (calview.ts 1139, ical.ts 1412, callayout.ts): month, week and agenda, wall-clock time plus zone per event, a second zone, DST-correct days, create, move and resize by drag, edit one occurrence or the whole series, .ics round trip; (7) the invitation card (invite.ts / invite-core.ts): Accept / Maybe / Decline write a reply draft, and updates and cancellations show a diff and need a second click; (8) starter content (mailstarter.ts, calstarter.ts). BUILT BUT NOT WIRED: jmap.ts (977 lines: RFC 8620/8621 core, mail and submission, with the endpoint rule and redirect handling, tested by test-mail-jmap.ts against a mock), cache.ts (780: IndexedDB mail cache with a password seal), grants.ts (474: AES-GCM-wrapped token custody, memory only on file://). No module in the app imports jmap.ts or cache.ts. MISSING: sending, accounts, sync, autosave and recovery, the bento/enc envelope (encrypted files are refused), collab, the signed-update check, translated catalogs (only 'en'), rules, templates and signatures (reserved, empty lists), snooze and reminders, contacts.

## Leader to beat

Gmail, together with Google Calendar. Outlook (with its calendar) is the enterprise co-leader and is in the same position.

## Disruptor to beat

Superhuman, the one to beat. It made 'fast and keyboard-first' the standard for premium email: everything is under 100 ms, there is ⌘K for everything, Split Inbox, and triage built around reaching inbox zero. HEY is the second reference, for structural and privacy ideas (the Screener, Imbox / Feed / Paper Trail, tracker blocking), and those ideas suit Bento's local-file model best. On the calendar side, the disruptor is Notion Calendar (formerly Cron), with Fantastical for natural-language entry.

## Leader's strengths

- Search that is good enough over years of mail, plus operators people have memorised (from:, has:attachment, older_than:, label:)
- Conversation threading, labels, filters and rules that run on the server automatically
- Spam and phishing filtering, and the automatic Primary / Social / Promotions tabs
- Snooze, Schedule send, Undo send, 'nudges' (follow-up reminders), and confidential mode
- Calendar built in: invitations are understood in the message, RSVP in one click, find-a-time, Meet links, working hours, appointment schedules
- Works on every device, syncs everywhere instantly, free, and with effectively unlimited storage
- Contact autocomplete from your whole history; Smart Compose and Smart Reply; Gemini summaries
- Templates, multiple signatures, delegation and aliases (send-as); offline mode in Chrome
- Outlook adds focused inbox, rules, deep calendar and scheduling, shared mailboxes, PST/archive handling, and enterprise compliance

## Disruptor's strengths

- Superhuman: very fast, with every action under 100 ms and optimistic UI
- Superhuman: keyboard-first, ⌘K for any command, and shortcuts taught inside the app
- Superhuman: Split Inbox (VIP, team, calendar, news) switched with Tab, plus auto-labels and AI triage
- Superhuman: Remind me if no reply, Snooze with natural-language times ('mon 9am'), Send later, Undo send
- Superhuman: Snippets (templates with variables, triggered by typing ;), and Instant Reply / Write with AI
- Superhuman: a social / contact sidebar showing past threads with the person, their links and their next meeting
- Superhuman: read statuses (pixel-based), 'share availability' that inserts free slots into a message, and a calendar inside the mail view
- Superhuman: inbox zero as a ritual, with a celebration screen and team shared conversations
- HEY: the Screener, where first-time senders must be approved before reaching you; you own your attention
- HEY: Imbox / The Feed / Paper Trail as a structural split; Reply Later and Set Aside stacks; Focus & Reply mode
- HEY: tracking pixels blocked and named ('this email contains a spy tracker from X'); All Files across mail
- HEY: merge threads, rename subjects, notes and clips on messages, bundles of senders
- Notion Calendar / Fantastical: natural-language event entry, shared availability, keyboard calendar, multi-zone timeline, one-key join links

## Bento's structural edge

- The mailbox is a file, so rules, Screener decisions, labels, snippets, signatures and saved searches all travel with it. Moving providers or archiving a project mailbox loses nothing. Neither Gmail nor Superhuman can offer this: their rules live on their servers.
- Zero-knowledge by construction: no server of ours, no account. Credentials never ride in the file (model.ts, outgoing.ts, grants.ts are already built and tested). Superhuman and Shortwave proxy or index your mail on their servers; Bento never sees it.
- Offline first: the whole archive is searchable and readable with no network, including on file://. Gmail's offline mode is Chrome-only and partial.
- A per-project or per-case mailbox can be handed over as one HTML file (legal discovery, a client handover, a trip). It contains the viewer, the threads and the calendar, and it opens anywhere with no install. No competitor has this.
- Privacy is structural: the reader frame already has an empty sandbox, no hrefs, and images allowed for one drawing only. That is stronger than HEY's tracker blocking, and naming the trackers is a small step from here.
- Mail and calendar in one document: the invitation card already applies RSVPs with a diff and a second click. Exceeding Superhuman's calendar pane needs no second service.
- Undo for everything, through one store with named steps. Gmail can only undo a send or an archive briefly.
- Signed self-update (kernel/src/update.ts) and the bento/enc password envelope give an encrypted mailbox that updates itself, with no vendor lock-in.
- Collab through E2EE CRDT (kernel sync) could give a shared team calendar or a delegated triage mailbox that no relay can read. Superhuman's team features require trusting its servers.

## Gaps vs bento/slides

- i18n: slides ships 8 catalogs (de, es, fr, it, ja, pt, zh-Hans, zh-Hant under slides/src/i18n/) plus packs. Mail registers only 'en' (mail/src/i18n.ts says no catalogs on purpose).
- Autosave and crash recovery: slides and spaces use kernel/src/autosave.ts (putRecovery, addVersion, version history). Mail has none; it only prompts on beforeunload.
- Password envelope: slides and spaces open and save bento/enc. Mail refuses an encrypted file, even though cache.ts sealDocument() was built for exactly this.
- Signed-update check in the chrome (applyUpdateInPlace, kernel update.ts): mail sets a manifest URL but nothing checks it, and there is no release registry entry.
- Collaboration and presence (kernel/src/sync, slides share.ts, follow.ts, presencetoasts): none in mail.
- Command palette: slides has palette.ts. Mail's is in open PR #1140, not on main.
- Context menus (slides editor/ctxmenu.ts), hover tips (tips.ts) and the hints overlay: mail has none on rows, messages or events.
- Inspector and panels: slides has a full inspector (editor/inspector/) and panels.ts. Mail has no right-hand pane, such as a contact or person pane, attachment details or event details beside the grid.
- Present and share: slides has present mode, an audience window and a share panel. Mail has no 'share this thread or calendar as a read-only file' export and no print stylesheet for a thread or the calendar.
- Polish: slides has animation primitives (kernel anim.ts) and measured transitions. Mail has none: no optimistic list animation for archive, no empty-state art, no inbox-zero moment.
- Rigs: slides has dozens of browser rigs including a11y and pseudo-locale sweeps. Mail has 15, none of them an a11y (axe or roles) rig and none a pseudo-locale (x-pseudo) sweep.
- Compact load / blob offload (slides compact.ts, compactload.ts; docs/blob-offload.md): a mailbox holding years of raw RFC 5322 will be very large. Mail has no compression or offload of message bodies and attachments beyond postbuild-compress of the shell.
- Starter, onboarding and tips: the slides starter deck teaches features. Mail's starter teaches only a little and has no first-run 'connect an account' path, because there are no accounts.

## Top gaps, ranked

- 1. Connect a JMAP account, read-only (Fastmail, Stalwart and other JMAP hosts). Add an Accounts sheet in Preferences / the File menu, taking a session URL and token. Use grants.ts for token custody, jmap.ts for session discovery and the endpoint rule, and cache.ts for mailboxes, summaries and on-demand sources. Map server mailboxes onto doc.folders by role, and show online, offline and syncing state in the bar. This is the pivot from 'mbox viewer' to 'mail client'. New: mail/src/accounts.ts and mail/src/sync.ts, wiring in views.ts, mailview.ts and appmenus.ts. Rig: extend the scripts/test-mail-jmap.ts mock into a browser rig.
- 2. Send through JMAP EmailSubmission, with Undo send. The composer gets a real Send button only when the From address has a signed-in account that canSubmit. Hold the send for N seconds in memory (Undo send, as in Gmail and Superhuman) and put the result in Sent. Record a DECISIONS.md entry first, because 'no outbox' is a settled decision (cache.ts header, DECISIONS 2026-11-30): send-now only, and a failed send goes back to Drafts. Files: mail-compose.ts, new mail/src/send.ts. Every way out goes through outgoing().
- 3. Screener plus a split inbox (HEY's Screener and Imbox / Feed / Paper Trail, Superhuman's Split Inbox). Use the reserved doc.rules[] for local rules: an address or domain goes to a split, a label or a folder, and a first-time sender waits in the Screener until you approve or decline them. Splits appear as tabs above the list, switched with Tab / ⇧Tab, with counts. Rules travel in the file, which is the Bento edge. Files: model.ts (additive rule shape and repair), new mail/src/rules.ts, mailview.ts, search.ts (a rule is a query). Rig rows in test-mail-boot-browser.mjs.
- 4. Snooze, Remind me if no reply, and Reply Later / Set Aside. Store these as additive per-message flags with a wall time and zone, read in the viewer's clock (reuse the calendar's zone code). The snooze picker parses natural language ('mon 9am', 'in 3 days'). Due items come back to the top of the inbox with a marker; 'no reply by X' checks threading for a reply from me. Keys h, b and l. Files: model.ts, mailview.ts, new mail/src/snooze.ts, commands.ts.
- 5. Snippets, templates and signatures, using the reserved doc.templates[] and doc.signatures[]. Typing ; in the composer opens snippet search, and variables ({first_name}, {my_name}) fill in from the To address. Signatures are per From address. Templates can also be run from ⌘K (after #1140 lands). Files: mail-compose.ts, new mail/src/snippets.ts, model.ts repair.
- 6. Autosave, recovery and the bento/enc password envelope, closing PLATFORM.md §4 and §10. Mirror spaces/src/main.ts: putRecovery and addVersion from kernel/src/autosave.ts, parseEnvelope and decryptEnvelope from kernel/src/save.ts, and a password gate before parseDoc. On enabling a password, await cache.sealDocument(), as DECISIONS requires. Files: mail/src/main.ts, a new password item in appmenus.ts. Rig: an encrypted-file open row and a recovery row.
- 7. Contact autocomplete and a person pane, a local-only take on Superhuman's sidebar. senderIndex() already exists in mailview.ts. Add To/Cc autocomplete ranked by frequency and recency, and a right-hand pane on the open thread: the person's other threads, shared attachments, the next and last calendar event with them (from doc.calendars), and their List-Unsubscribe link. Files: mail-compose.ts, new mail/src/people.ts, mail-reader.ts, mailview.css.
- 8. Name the trackers and offer one-click unsubscribe. In sanitize.ts, classify blocked remote images (1x1 pixels and known tracker hosts from a small built-in list) and show 'Blocked N trackers from X' in the reader, better than HEY's Spy Tracker because none ever load. Parse List-Unsubscribe and List-Unsubscribe-Post (RFC 8058): the mailto form becomes a draft, and the https POST needs confirmation, is sent with no credentials, and is held while offline. Files: sanitize.ts, mime.ts (header parse), mail-reader.ts. Rig rows in test-mail-sanitize-browser.mjs.
- 9. Calendar quick-add in natural language plus 'Share availability' into the composer (Fantastical, Notion Calendar, Superhuman). Press n in the calendar or type in ⌘K: 'Lunch with Ana fri 1pm 90m @Lisbon tz'. From the composer, an Insert availability action takes free slots from the user's calendars and writes them as text plus an .ics. Files: new mail/src/quickadd.ts, calview.ts, mail-compose.ts. Fast rig over the parser.
- 10. Translated catalogs for the 8 slides locales, and an x-pseudo sweep rig (PLATFORM §8, docs/i18n-packs.md). Add mail/src/i18n/{de,es,fr,it,ja,pt,zh-Hans,zh-Hant}.ts registered in mail/src/i18n.ts, and a new scripts/test-mail-i18n.mjs that loads every view under x-pseudo and fails on any unswept string. Do this after the UI churn of gaps 1 to 5, or the strings get translated twice (the file says so).
- 11. Speed and polish to match Superhuman. Make archive, delete and move optimistic with a row-collapse animation using kernel/src/anim.ts. Add an inbox-zero empty state, prefetch the next thread's parse while you read, and a perf rig asserting keypress-to-paint under 50 ms at 20k messages (extend the 5,000-message bound in test-mail-reader-browser.mjs). Files: mailview.ts, mailview.css.
- 12. Attachments view and saved searches. An 'All files' virtual folder lists every attachment (name, sender, date, size), with preview or save. Saved searches become smart folders in the sidebar, stored in the file as additive doc.views[]. Files: mailview.ts, search.ts, model.ts.
- 13. Accessibility. Give the list listbox / option roles with aria-selected, use a roving tabindex, add live-region announcements for triage ('Archived 3 conversations, Undo'), make the calendar grid navigable by keyboard with arrow keys, add a prefers-reduced-motion path, and add an axe rig (new scripts/test-mail-a11y-browser.mjs). mailview.ts has only 12 aria/role attributes today.
- 14. Size of a real mailbox: compress or offload message raw and attachment bytes, following docs/blob-offload.md and slides compact.ts. Otherwise a mailbox of a year of mail as one HTML file becomes impractical. Make this a design doc plus a DECISIONS entry first, because it touches the format.

## Open PRs in this zone (do not duplicate)

- #1140 (open, branch mail-push-triage): 'bento/mail: a command palette, picking several conversations at once, and Undo on the toast'. It adds ⌘K (new mail/src/palette.ts, a port of slides' palette) with rows per folder and label through Commands.addSource, a final 'Search mail for …' row, and recently used commands first. It adds multiselect (x, ⌘-click, Shift-click range, * for all) with a bulk bar (Archive, Delete, Move, Label, Star, read and unread); every action applies to all picked conversations as one store commit; Esc clears the picks; Shift+I marks read. Undo buttons on the Archive, Delete and Move toasts undo only that change. It touches mail/CHANGELOG.md, commands.ts, ctx.ts, mailview.css, mailview.ts (+142), palette.ts, styles.css, views.ts, and scripts/test-mail-boot-browser.mjs (+10 rows). A new session must not redo the palette, multiselect or toast undo. Build on it once it merges, or branch from it.
- No other open PR touches mail/ or scripts/test-mail-* (checked every open PR's file list over REST).

## Kernel/server needs (serialized zone)

- Gmail and Microsoft Graph accounts: a browser page cannot reach IMAP or SMTP, and Google and Microsoft OAuth need a registered redirect origin. A file:// or emailed copy has no such origin, so it needs a bento.page-hosted OAuth redirect helper or a native-host bridge (server/ or home/ zone). Until then, only JMAP (Fastmail, Stalwart) with a pasted app token works from a file. Note this in DECISIONS.md before promising Gmail.
- An IMAP/SMTP path would need a blind relay or proxy in server/ (WebSocket to TCP), which means a security design and kernel net.ts policy work (the allowHostRelay declaration). This belongs in the serialized zone.
- Shared or team calendars, or delegated triage, through E2EE collab: kernel/src/sync/crdt.ts would need to handle the mail doc shape (event-level CRDT keys, plus messages as immutable blobs through sync/blobs.ts). Collab design changes are kernel-zone.
- A native keystore GrantBackend (grants.ts says 'a native host (later)'), via the bento/home host bridge.
- Release: register mail in scripts/apps.mjs, publish bento.page/releases/mail/manifest.json, and wire the signed-update check in the chrome. Release machinery and server releases are owner and serialized work.
- If the mail body offload (gap 14) needs a shared blob store, that is kernel docstore / blob-offload work.
- Using kernel autosave.ts and the save.ts envelope helpers needs no kernel change; spaces already imports them directly.

## Commands

- cd /home/user/bento/mail && npm ci
- cd /home/user/bento/mail && npm run dev   # vite dev server (no fixed port in vite.config.ts; .claude/launch.json has no mail entry)
- cd /home/user/bento/mail && npm run build   # tsc -b typecheck + vite build
- cd /home/user/bento/mail && npm run build:single   # -> mail/dist-single/Bento_Mail.bento.html (unsigned local build)
- node scripts/shell-gate.mjs mail/dist-single/Bento_Mail.bento.html   # splice contract
- node scripts/test-mail-model.ts && node scripts/test-mail-mime.ts && node scripts/test-mail-thread.ts && node scripts/test-mail-ical.ts && node scripts/test-mail-callayout.ts && node scripts/test-mail-invite.ts && node scripts/test-mail-jmap.ts && node scripts/test-mail-grants.ts   # fast node rigs
- PLAYWRIGHT_MODULE=<path>/playwright/index.mjs node scripts/test-mail-boot-browser.mjs   # fast tier: the one headless load for mail (needs build:single first)
- node scripts/test-mail-reader-browser.mjs; BENTO_BROWSER=webkit node scripts/test-mail-reader-browser.mjs   # full tier
- node scripts/test-mail-calendar-browser.mjs | test-mail-cache-browser.mjs | test-mail-outgoing-browser.mjs | test-mail-invite-browser.mjs | test-mail-sanitize-browser.mjs   # full tier browser rigs (.github/checks/ci-mail.yml)
- node scripts/check.mjs --affected   # the required quick check, every change (--dry-run to see the plan)
- New rigs must be registered in a step (.github/checks/ci-mail.yml) and a tier (scripts/lib/test-tiers.mjs); scripts/test-ci-registered.ts enforces it

## Docs to read

- /home/user/bento/CLAUDE.md
- /home/user/bento/mail/README.md
- /home/user/bento/mail/CHANGELOG.md
- /home/user/bento/docs/PLATFORM.md (esp. §4 save/autosave/encryption, §5 collab, §6 signed update, §8 i18n, §10 new-app checklist)
- /home/user/bento/docs/PARALLEL-WORK.md (zones; kernel and server are serialized)
- /home/user/bento/docs/DECISIONS.md lines ~17994-18060 and ~18186-18205: the three 2026-11-30 bento/mail entries (sealed reader frame with no hrefs, outgoing()/cache/no-outbox, invitation rules)
- /home/user/bento/.github/checks/ci-mail.yml and /home/user/bento/scripts/lib/test-tiers.mjs (mail rows 76-82)
- /home/user/bento/mail/src/model.ts, store.ts, views.ts, commands.ts, mailview.ts, mail-compose.ts, mail-reader.ts, search.ts
- /home/user/bento/mail/src/jmap.ts, cache.ts, grants.ts, outgoing.ts (header comments state the security rules any account/sync/send work must keep)
- /home/user/bento/slides/CLAUDE.md (quality reference) and slides/src/palette.ts, slides/src/i18n/, slides/src/editor/ctxmenu.ts, slides/src/tips.ts
- /home/user/bento/spaces/src/main.ts (reference wiring for kernel autosave + bento/enc envelope + update)
- /home/user/bento/docs/i18n-packs.md, /home/user/bento/docs/blob-offload.md, /home/user/bento/docs/security.md
- PR #1140 diff (gh api repos/nyblnet/bento/pulls/1140/files) before touching mailview.ts, commands.ts, views.ts
