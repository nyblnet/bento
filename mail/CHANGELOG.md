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
- Trackers are named and stay blocked: a quiet line under a message says "Blocked 3 trackers from Mailchimp, HubSpot", and Details lists each one's host and why it counts. Tiny and hidden images and images from well-known tracking services are never loaded, even after you load a message's images. List mail gets an Unsubscribe button (or press `U`): after a dialog naming the site, a one-click unsubscribe is sent with no cookies; an email-only list gets a ready draft in Drafts to review; otherwise the list's page opens in a new tab.
- Quick add and shared availability: in the calendar, press `n` and type an event in plain words ("Lunch with Ana fri 1pm 90m", "Standup every weekday 9:15", "Flight to Lisbon dec 28 07:40 Europe/Lisbon", "Offsite jan 5-7"); a preview shows the day, times and zone as you type, Enter adds it (one undo takes it back) and the calendar jumps to it, Shift+Enter opens the full editor instead, and `Shift+N` still opens New event. The Quick add button beside New event (in the ⋯ menu on a phone) opens the same field. In a message, Insert availability writes your free time in the next five working days, from your calendars, as plain lines such as "Mon 29 Dec: 10:00–11:30, 14:00–17:00 (Europe/Berlin)"; one undo in the message takes them back.
- Your work survives a crash, and a mailbox can have a password. Edits are kept in this browser as you work, and reopening the file after the tab closed without saving offers them back (Restore or Discard). File ▸ Set password… saves the mailbox encrypted: it then opens only with its password, a wrong one changes nothing, and nothing readable is left in the browser while it is protected. Remove password saves it plain again.
