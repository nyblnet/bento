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
- Snooze, Remind me and Reply later. Press `h` and type when ("tomorrow 9am", "mon", "in 3 days", "2h", "dec 24") or pick Later today, Tomorrow, This weekend or Next week: the conversation leaves the inbox for Snoozed and comes back to the top, marked, at that time in your time zone, or sooner if someone replies. Press `b` to have it come back marked "No reply" if no one has answered by then, and `l` to keep it in Reply later (both are also in the reading pane's More menu). Search `is:snoozed` and `is:later`.
- Answer Reply later: press `Shift+L`, or Answer all at the top of the Reply later list, to see every conversation you set aside on one screen, the newest message of each above a reply box. Tab goes from one reply to the next. `⌘↵` keeps the reply in Drafts and takes that conversation off Reply later in one step that `⌘Z` takes back whole, and a line at the top counts how many you have answered. Clear without replying takes one off with no reply. On a conversation (Esc from its box), `e` clears it and `a` switches to Reply all. Esc leaves, and asks first if a reply you wrote is not saved.
