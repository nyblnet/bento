# Improvement brief: bento/talk (talk/)

_Scouted 2026-12-21 by the cloud coordinator from main @ 2fffc69. A starting point, not gospel: verify against the code._

## What it is today

A messenger where one HTML file is the whole talk: channels, messages, the reader and the composer. It works offline and without accounts, saves into the file, and goes live by opt-in E2EE relay sessions or between two tabs. Unreleased first slice. The feature set is solid for an MVP, but the chrome and power-user workflow are thin next to slides and well behind Slack and Discord.

## Maturity

In development, NOT released. It is not in scripts/apps.mjs, has no bento.page release and an empty CHANGELOG, and the format is bento/talk v1. Size is about 6.6k lines of TS: view.ts 1626, model.ts 817, main.ts 773, plus md/export/files/share/keep/store/viewer/tabfiles/sync facade, and 8 machine-drafted i18n catalogs of about 213 keys each. Working end to end today, backed by rigs: channels (create/rename/topic/delete), a safe markdown subset (md.ts produces a data tree and is never HTML), replies, threads computed from `re`, @mentions stored as claimed author ids, 6 fixed reactions, edit/delete of your own messages, unread marks, a windowed list ('Show earlier messages'), search across the talk with jumpTo, presence and typing, pins (50 per channel), per-reader mute, files (content-hashed asset pool, images sniffed from bytes, bento docs as download-only cards, blob offload when live, a save that refuses to silently drop bytes), Markdown export, a bento/enc password seal, invite / view-only / reading / fresh copies, two-tab sync with no server, a recovery snapshot, light/dark themes, a phone layout, and window.bento scripting. Missing: undo, a command palette or shortcut registry, DMs/private channels, notifications of any kind (the tab title has no unread count), a file-thumbnail preview, version history, verified identity in presence, signed authorship ('who wrote what is a claim'), polls, an emoji picker beyond 6, search filters, and any perf measurement beyond 'thousands of messages'. Rigs: test-talk-model/md/sync/export (node), test-talk-boot-browser (fast tier), test-talk-browser (full tier, includes two people live through server/sync-worker's Room).

## Leader to beat

Slack (with Microsoft Teams as the enterprise incumbent)

## Disruptor to beat

Signal for trust and privacy, which is the axis Bento's E2EE, no-account, file-is-the-record model competes on directly. Discord is the disruptor to match on feel: fast keyboard UX, rich reactions and emoji, forums and polls, always-on voice. Beat Signal on ownership and portability, and borrow Discord's interaction polish.

## Leader's strengths

- Cmd+K quick switcher that jumps to any channel, DM or person instantly; an 'All unreads' view and Activity/mentions inbox; Alt+Shift+Up/Down to the next unread
- Threads with a 'Threads' view listing every thread you are in, with unread replies
- Search modifiers (from:, in:, has:file, before:/after:, during:) with context around the hit
- Reliable notifications on desktop and mobile with per-channel prefs, keywords and do-not-disturb
- DMs, group DMs, private channels, channel sections/starring, and archive instead of delete
- Huddles (one-click voice/screen share) and Teams meetings
- Rich composer: formatting toolbar, emoji picker with :shortcode: autocomplete, custom emoji, scheduled send, remind me, saved items, edit history
- Integrations, workflows, Canvas, and Slack AI recaps/summaries of channels and threads
- Weak spots to exploit: the free plan hides or deletes history after 90 days / 1 year, every workspace needs an account, the vendor holds the data, export is admin-only and lossy, and there is no E2EE

## Disruptor's strengths

- Signal: E2EE by default with no metadata harvesting; safety numbers verify who you are talking to; disappearing messages per chat; no ads; open source; minimal account (phone number)
- Signal: simple and fast, with reliable delivery, read receipts and polls (2025+)
- Discord: always-on voice channels you drop into, roles and permissions, forums and threads, polls, and a huge emoji/reaction culture (any emoji, super-reactions)
- Discord: polished keyboard UX (Ctrl+K switcher, Alt+Up/Down unread navigation, Up to edit, 'jump to present', 'new messages' bar) and per-server notification control
- Weak spots to exploit: Signal history lives only on devices (lost on a new phone without transfer, no export, no browsable archive) and needs a phone number. Discord is not E2EE, owns your data, and offers no archive you can keep.

## Bento's structural edge

- The file IS the archive: unlimited history forever with no 90-day or 1-year paywall (Slack) and no device-bound history (Signal). Import a Slack export / Discord export / WhatsApp or Signal backup into one talk file you own.
- No account, phone number or workspace signup. The invite is a file (AirDrop, email, USB), and view-only and reading copies are capabilities no competitor offers as a portable object.
- Offline-first: read, search, write and export with no network. Two tabs of one file sync with no server at all.
- E2EE live sessions through a relay that cannot read frames, plus a bento/enc password-sealed file at rest. Disappearing messages could also be enforced in the file itself, so a saved copy never holds expired messages.
- A reading copy or Markdown export is a tamper-evident handoff or record (legal, incident postmortem, project archive). Signed authorship via member/bento/id keys would make it verifiable, which neither Slack exports nor Signal can do.
- Signed self-updates mean the messenger code is verifiable and pinned per file, not a server that can change under you.
- Same suite: a bento doc dropped in chat is a card that opens in its own app, so talk becomes the hub for slides/dash/type/draw files without any cloud drive.

## Gaps vs bento/slides

- Top-bar chrome is not slides' (File menu from the wordmark, Save caret, Share menu with link-state dot, Keyboard/Help/Preferences corner). Open PR #1138 covers this, so do not redo it.
- Keyboard reachability of messages and controls is partial. Open PR #1151 covers roving tabindex and Up/Down/Home/End/Esc on messages.
- There is no single commands list feeding keyboard, a Cmd+K palette and tooltips as slides/src/editor/commands.ts does. Today talk's Cmd+K just focuses search.
- No People panel with bento/id 'via <voucher>' identity ✓ and member-key-proven roles. Slides has slides/src/editor/vouch.ts and vouchstate.ts on session.resolvePeer/keyProven, while talk's sidebar list shows only claimed names.
- No presence toasts for joins and leaves (slides/src/editor/presencetoasts.ts).
- No file-manager thumbnail preview: talk never calls kernel registerPreview (slides/src/preview.ts), so every .bento.html talk thumbnails as the boot splash.
- No version history or restore. Talk uses only kernel autosave's single recovery snapshot, while slides keeps a capped versions timeline.
- No undo of any kind (store.ts says so explicitly). Slides has undo deltas. A chat needs at least 'undo delete' and 'undo send' toasts.
- No onboarding tips (kernel/src/tips.ts) and no Help sheet (#1138 adds the shortcuts sheet only).
- Not release-ready: no apps.mjs entry and an empty CHANGELOG. Native-speaker i18n review is pending. Slides also has i18n packs (slides/src/i18n/packs) that talk lacks.
- Slides has present/broadcast/audience-follow modes. Talk has no read-only 'announcement/broadcast' channel or 'follow along' equivalent.
- Polish: only 6 reactions, no emoji picker, no 'who reacted' popover, no message hover-card for people, no skeleton or empty states beyond basics.

## Top gaps, ranked

- 1. Cmd+K quick switcher + command registry. Add talk/src/commands.ts, one list (id, label, keys, run, enabled) modelled on slides/src/editor/commands.ts, feeding a Cmd+K palette that fuzzy-matches channels, people (opens their latest message / mentions), recent messages and commands. Tooltips borrow keys from the same list. Add Alt+Up/Down for previous/next channel and Alt+Shift+Up/Down for the next unread channel. Rows go in test-talk-browser.mjs and strings in all 8 catalogs. Rebase on #1138, which owns the bar and the shortcut sheet.
- 2. Unread and Activity view (Slack's 'All unreads' + Activity, Discord's 'jump to present'). Add a sidebar entry listing mentions of me, replies to my messages, and new replies in threads I posted in, computed from re/mentions plus viewer.ts lastRead (reader-local, nothing in the file). Add a 'New messages' divider with a 'Jump to first unread' pill, Esc to mark the channel read, and Shift+Esc to mark all read. Files: view.ts, viewer.ts, model.ts (pure helper plus a rig row in test-talk-model.ts).
- 3. In-tab attention signals. Show an unread/mention count in document.title ('(3) Design team — bento/talk'), use navigator.setAppBadge where available, and add an opt-in Notification API ping for mentions while the tab is hidden (reader preference in Preferences, kept in localStorage by docId, never in the file). Stay neutral while the talk is sealed. Files: view.ts paintChrome, main.ts, viewer.ts.
- 4. Import your history. Add talk/src/import.ts plus File > Import…, parsing a Slack export ZIP (channels/*.json, users.json, files as names only or pulled from the zip), a Discord DiscordChatExporter JSON, and WhatsApp/Telegram text exports into channels and messages (authors as claimed names, `at` preserved, threads via thread_ts mapped to re). Each import must go through the same md.ts text-as-data rule and size caps, and gets a node rig, test-talk-import.ts, with hostile fixtures. This is the headline 'own your history; no 90-day limit' edge.
- 5. Composer and reactions polish: a full emoji picker (searchable, recent and frequent kept reader-local) and :shortcode: autocomplete reusing the @mention picker code in view.ts (atInput/atKey/atPick). Allow any emoji as a reaction (the model already keys reacts by emoji string, so widen the REACTIONS gate only in the UI and keep validation of a single grapheme in model.ts). Add a 'who reacted' popover and an optional formatting toolbar (B/I/S/code/quote/list) that writes talk's own markdown. Only bundle the emoji data if it fits a byte budget; otherwise derive names from Intl/Unicode at build time and measure the shell size.
- 6. Search filters with context: from:@name, in:#channel, has:file, has:pin, is:thread, before:/after:/on: dates. Group results by channel and day, highlight matches, and show the hit with one message of context on each side. Results come from the pure model.search (extend SearchHit), with test-talk-model.ts rows plus test-talk-browser rows.
- 7. File thumbnail preview. Call registerPreview in main.ts with talk/src/preview.ts, a static, script-free render of the title, the channel list and the last few messages of the open channel (text only, no images), following slides/src/preview.ts rules: inline the CSS, keep a budget, replace and never append. NEVER for a sealed talk. Consider a reader opt-out because a thumbnail exposes message text. Add a shell-gate/preview rig row. Maintainer ruling may be needed on default-on for a messenger.
- 8. Polls as an additive format field: a message with `poll: { q, options[], multi? }` and votes in a doc-level `votes` map keyed 'm… optIdx u…' exactly like reacts, so concurrent votes merge. Add /poll in the composer, live tallies, and Markdown export of results. Needs a DECISIONS.md entry, model/sync rigs (two concurrent votes both survive, with a mutant control), and all catalogs.
- 9. Disappearing messages / retention per channel (Signal's killer feature, enforced in the file). Add an additive `channel.ttl` (off/1d/7d/30d/90d). Messages older than the ttl are dropped, together with their orphaned assets and pins, on load, on every save and in every copy, so a saved file never holds expired text. Show a channel header badge. This is a deliberate deletion semantics change, so write a DECISIONS.md entry first and add sync rig rows (an offline copy merging back cannot resurrect an expired message).
- 10. People panel with verified identity, at slides parity. Replace the sidebar people list with a panel that shows per-peer bento/id ✓ via session.resolvePeer (copy slides' vouch.ts/vouchstate.ts state machine: verified/changed/revoked/unverified/unproven/failed/checking), the member-key role (owner/editor/viewer via keyProven), and presence toasts for join/leave. Messages from a currently-proven author get a subtle ✓ on their live rows. This is UI only on existing kernel API and needs no kernel change, but coordinate with #1154 (bento/id launch).
- 11. Undo toasts: 'Message deleted · Undo' (restore the message, its files and pins from a held copy within about 8s) and 'Undo send' within a few seconds before broadcast. Do not leave assets dangling (sweepFiles). Files: view.ts, store.ts. Add rows to test-talk-browser.mjs and test-talk-sync.ts (a restored message after a peer's concurrent react).
- 12. Saved items and reminders, reader-local: bookmark a message (localStorage by docId plus message id), a 'Saved' sidebar view, and 'Remind me in 20 min / 1 h / tomorrow' that fires while the file is open. Also a 'copy link to message' fragment (#m=<id>) that opens the file scrolled to the message. Files: viewer.ts, view.ts, main.ts.
- 13. Long-history performance rig and fix. Add scripts/test-talk-scale.mjs generating 10k/50k messages over 20 channels, measuring boot, channel switch, search latency, save size/time and the sync diff cost. If paint is the bottleneck, virtualize paintList beyond WINDOW. Report numbers in the README and replace 'not yet measured beyond that'. Tier it full with a reason. Any whole-doc diff cost is a kernel note, not a fix here.
- 14. Sidebar organisation: star/favourite channels, user-defined sections and drag-reorder (reader-local), plus archive channel (additive `archived: true`, read-only, hidden under 'Archived') instead of only delete. Also a channel browser listing name, topic, message count and last activity.
- 15. Release readiness: write talk/CHANGELOG first-release notes, add a native-speaker review checklist, register in scripts/apps.mjs (ops zone, so it is maintainer-coordinated), and run the sweep. Probably last, after the feature PRs above land.

## Open PRs in this zone (do not duplicate)

- #1138 (branch talk-chrome): 'the bar as slides has it — File menu, Save ▾, Share, and the app's corner'. Adds talk/src/icons.ts; makes large edits to view.ts (+251/-79), main.ts and styles.css; touches all 8 catalogs plus packed.ts, README and starter.ts; adds test-talk-browser.mjs §1b. Moves the password into Save ▾ and Appearance/Language into Preferences (Cmd/Ctrl+,), adds a '?' keyboard shortcut sheet and Help, and fixes the phone drawer and menus. Do not duplicate chrome, the shortcuts sheet or Preferences, and expect heavy conflicts in view.ts, main.ts and the catalogs until it merges.
- #1151 (branch talk-a11y): 'a message and its controls are reachable from the keyboard'. A roving tabindex over messages, Up/Down/Home/End, focus-revealed controls, Esc back to the composer, and a visually hidden author name on follow-on rows. view.ts +47, styles.css +3, test-talk-browser.mjs §4 +6 rows, no new strings. Do not redo message keyboard navigation; build palette and unread shortcuts on top of it.
- Not in zone but related: #1154 bento/id launch (home/web, server/directory). A People-panel ✓ in talk depends on that identity path. #532 is the slides Assistant (chat UI that edits a deck), not talk.

## Kernel/server needs (serialized zone)

- Signed authorship. Have each posted message carry an additive `sig` by the writer's member key (or bento/id device key) over (docId, channelId, id, by, at, sha256(text), files), with a verify API, so 'who wrote what is a claim' becomes provable in files, exports and reading copies. Needs kernel/src/sync session to expose sign-with-member-key and verify-against-known-member-pubs (today it exposes only keyProven for live presence). This is a format plus security ruling.
- Private channels and DMs inside one talk need per-channel content keys wrapped to a member subset (kernel crypto/room model and relay); today one talk has one room key and one membership. The alternative without a kernel change is a DM as its own talk file via 'Start a fresh talk', which could be shipped as UX in talk only.
- Incremental sync for long histories: the kernel session compares the whole document on every change (talk README). Talk would need per-node or append-only diffing in kernel/src/sync/crdt.ts and session.ts to scale past ~10k messages.
- Voice/huddles: WebRTC signaling frames carried E2EE through the relay (server/sync-worker plus kernel/src/sync/session.ts) and TURN considerations. This is a server- and kernel-serialized design.
- Notifications while closed would need a push service in server/ plus bento/home host support (out of scope for a file; possible via the bento/home apps).
- Lift slides/src/editor/presencetoasts.ts and the vouch state machine (vouchstate.ts) into kernel/src/ui so talk and the other apps share them instead of copying.
- Read receipts (Signal/Teams style) would need an ephemeral but persisted-per-peer presence field or a doc-level map. They are app-zone if done as a doc map, but a kernel ruling is needed if done through presence.

## Commands

- cd talk && npm ci
- cd talk && npm run dev   # vite dev server
- cd talk && node_modules/.bin/tsc -b   # typecheck
- cd talk && npm run build   # tsc -b && vite build
- cd talk && npm run build:single   # -> talk/dist-single/Bento_Talk.bento.html (unsigned local build)
- node scripts/shell-gate.mjs talk/dist-single/Bento_Talk.bento.html   # splice conformance gate
- node scripts/build-talk-i18n.mjs   # repack catalogs into talk/src/i18n/packed.ts; --check fails on stale/missing/dead keys
- node scripts/test-talk-model.ts
- node scripts/test-talk-md.ts
- node scripts/test-talk-sync.ts
- node scripts/test-talk-export.ts
- node scripts/test-talk-boot-browser.mjs   # fast tier; needs PLAYWRIGHT_MODULE
- node scripts/test-talk-browser.mjs   # full tier; UI + two people live through server/sync-worker Room; needs Playwright
- node scripts/check.mjs --affected   # the quick check every change runs (use --dry-run to see the plan)
- node scripts/check.mjs --red-on-base test-talk-browser.mjs   # prove new rows fail on base
- Step lists: .github/actions/validate-talk/action.yml (validate steps) and .github/checks/ci-talk.yml (talk-boot-browser, talk-browser jobs); tiers in scripts/lib/test-tiers.mjs

## Docs to read

- talk/README.md (format, invariants, what is not yet)
- talk/CHANGELOG.md
- docs/DECISIONS.md, bento/talk entries from line ~17424: first slice; password and serialize(); replies/mentions; translations; files; pins/mute; a missing message is not a deleted one; the Markdown export
- docs/PLATFORM.md (splice contract, docId, format additivity, collab, signed updates, §4 bento/enc)
- docs/PARALLEL-WORK.md (zones: talk/ is the app zone, kernel/ and server/ are serialized; one agent per app zone)
- AGENTS.md
- docs/collab-design.md and docs/blob-offload.md (live sessions, blobs)
- slides/CLAUDE.md (reference architecture: preview.ts, autosave versions, commands, chrome rules)
- slides/src/editor/commands.ts, slides/src/editor/vouch.ts + vouchstate.ts, slides/src/editor/presencetoasts.ts, slides/src/preview.ts (patterns to port)
- kernel/src/sync/session.ts (resolvePeer, keyProven, presence), kernel/src/sync/idproof.ts, kernel/src/identity.ts
- talk/src/view.ts, talk/src/model.ts, talk/src/main.ts, talk/src/store.ts, talk/src/viewer.ts, talk/src/md.ts
- scripts/test-talk-browser.mjs (sections and conventions for new rows), scripts/lib/test-tiers.mjs
- PR #1138 and #1151 diffs (gh api repos/nyblnet/bento/pulls/1138/files, /1151/files) before touching view.ts, main.ts or the catalogs
