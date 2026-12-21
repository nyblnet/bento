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
- Right-click menus, as in bento/slides: on a conversation (Open, Reply, Reply all, Forward, Archive, Mark read or unread, Star, Label ▸, Move to ▸, Export `.eml`, Delete), on a message in the reader (Reply, Forward, View source, Export `.eml`, Copy address of sender), on an event (Edit, Duplicate, Export `.ics`, Delete) and on a folder or label (Mark all as read; Rename and Delete for labels). The menu names what it acts on and acts on exactly that, without moving the cursor or changing what is open; every row shows its key, and a row that cannot run says why. Open one with the menu key or Shift+F10, or a long press on a touch screen; the arrows, Enter, Esc and typing a row's first letters work in it. Toolbar buttons show their name and key on hover and on keyboard focus, and when you use the mouse for something a key does, a small tip names the key (once per action, a few a day; Preferences ▸ Show keyboard tips turns them off).
