# Changelog

All notable changes to **bento/talk**. The app version is baked into every
shell as `APP_VERSION` (from `talk/package.json`) and checked against the
signed release manifest; a shipped file updates itself through that channel.

This file is per-app on purpose. The notes ride inside the **signed** update
manifest and are what someone reads while deciding whether to rewrite their
file — so an app must never describe another app's changes. The repository
root `CHANGELOG.md` is **bento/slides'**; nothing about bento/talk belongs
there.

The format (`bento/talk`, version `1`) is additive — every version opens files
from every earlier version, and unknown fields are preserved. Versions follow
`0.MINOR.PATCH` while pre-1.0.

## [Unreleased]

bento/talk has not been released yet. Work before the first release is
summarised in that release's entry rather than tracked here — add a block
below once a change is user-visible in a shipped file.

- Search filters, as in Slack: `from:`, `in:#`, `has:file|link|pin|reaction`,
  `is:thread`, `mentions:me` (or `@me`), `before:`/`after:`/`on:` a
  `YYYY-MM-DD` (the reader's local day), and "quoted phrases"; case and
  accents are ignored. Results are grouped by channel and day, the matches are
  highlighted, and each hit shows the message before and after it. Filter
  chips under the search box insert them. A hit shows the names of the files
  it carries (a word may have matched one), results that are open take in new
  messages without moving the keyboard focus, and a Greek final sigma matches
  as sigma. Nothing about the file changes.
