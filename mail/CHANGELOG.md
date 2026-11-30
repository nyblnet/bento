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
- A save or `.ics` export stops, and says where, if the document holds a sign-in token this page is using.
