# Changelog

All notable changes to **bento/mail**. The app version is baked into every
shell as `APP_VERSION` (from `mail/package.json`).

This file is per-app on purpose: an app must never describe another app's
changes. The repository root `CHANGELOG.md` is **bento/slides'**; nothing about
bento/mail belongs there.

## [Unreleased]

- The scaffold: the `bento/mail` document format (version 1) with its load contract, a store with undo, self-save, and an empty chrome for the views.
- The calendar view: month, week and agenda over the file's calendars. Events keep their own clock (wall time and a zone) and the grid shows them in the zone you choose to read in, with a second zone beside it on request; a day on which the clocks change is drawn with the hours it really has. Create by clicking or dragging, move and resize by dragging, edit one event of a series or all of them, import and export `.ics`.
- Events are validated on open: one without a readable start, zone, duration or id is dropped and reported rather than drawn wrongly.
- The mail view: folders, labels, conversations, and search with operators. Import `.eml` and `.mbox`; export a message as `.eml`. Writing a message saves a draft or downloads an `.eml`; there is no account to send from yet.
- A message's HTML is sanitized and shown in an isolated frame that runs nothing. Remote images stay off until you allow them for that message, and are off again when you open it later. Links in a message are numbered and listed below it, each with its real destination, and open only after you confirm.
- A save or `.ics` export stops, and says where, if the document holds a sign-in token this page is using.
- Invitations: a card in the message shows the event, the organiser's address, a note that the sender is not verified, and your day. Accept, Maybe or Decline saves your answer and a reply draft. Before an update, a cancellation or your answer changes or removes an event you already have, it lists what will change and asks.
- The bar now matches bento/slides': the mark and wordmark open the File menu (import mail or a calendar, export all mail as `.mbox`, export calendars as `.ics`, about); the mailbox title is edited in place; undo and redo name what they undo; Save is one unit with its caret (Save as) and carries the unsaved dot; the corner holds keyboard shortcuts, help and Preferences (appearance, time zone).
- Export all mail: every message except Trash and Spam as one `.mbox` file any mail program imports, each message byte for byte as received.
- Every key is listed: `?` opens a sheet of every keyboard shortcut and the search words, read from the same list the keys run from.
- Connect a JMAP account (Fastmail and other JMAP servers) from File › Accounts… or Preferences: give its session address and an app token, and its mail syncs in, read-only, into the matching folders (Inbox, Archive, Sent, Drafts, Trash, Spam; other mailboxes become folders), the newest 500 per mailbox, then only what changed. The bar shows whether it is up to date, syncing, offline or needs you to sign in; Sync now syncs on demand. The token stays on this device and is never saved in the file (in a file opened from disk it lasts until the tab closes), and the server's mail is not saved into the file either: the file keeps only the account's name and address. Changes you make to synced mail are not sent to the server yet.
- Send through a connected JMAP account: when the From address is one the account can send as, the composer has a Send button (and ⌘Enter sends). The composer closes at once and a toast counts down; Undo, `z` or ⌘Z before it ends brings the message back into the composer, and nothing has left your device. The wait is 10 seconds unless you choose 5, 20 or 30 in Preferences. Closing the tab during the wait does not send it. A message the server does not take goes to Drafts with a note saying why, and is never resent by itself. When sending is not possible from that address, the composer says why and keeps Save draft and Download .eml.
- Answer invitations for real: when a connected account can send as the address you were invited at, Accept, Maybe or Decline sends your reply to the organiser (and to no one else) after the same Undo send wait, with "Sending your reply…" and Undo. Undo takes back both the reply and your answer in the calendar. Add a note to say a few words with your answer. Without such an account the reply is saved in Drafts as before, and the card says so.
