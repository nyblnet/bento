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

- **Activity and All unreads.** Two entries above the channels: *Activity*
  lists, newest first, the messages that mention you, reply to you, or answer
  a thread you wrote in, with an unread count and filters (All, Mentions,
  Replies, Threads); *All unreads* lists each channel with unread messages and
  its first few, with *Mark as read*. Picking an item opens it (a reply in its
  thread). Computed from the talk and your read marks; nothing is written into
  the file. A muted channel shows only what mentions you.
