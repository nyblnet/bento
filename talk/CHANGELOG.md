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

- **Saved items, reminders and links to a message.** A bookmark in a
  message's controls saves it for later; *Saved items*, above the channels,
  lists what you saved and opens any of them. *⋯ → Remind me* in 20 minutes,
  1 hour, 3 hours or tomorrow at 9:00 shows a banner while the file is open
  (one missed while it was closed shows when it is next opened). *Copy link
  to message* copies `#m=<id>`: the talk file opened with it goes to that
  message. Saved items and reminders are yours, kept in this browser, never in
  the file.
