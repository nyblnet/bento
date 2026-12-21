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

- **Disappearing messages per channel.** A channel can delete its messages
  after 1, 7, 30 or 90 days (the channel's topic dialog, or the timer badge in
  its header). The rule is applied to the document itself — on opening, before
  every save, copy and export, after every merge and once a minute — so no
  saved file or copy holds an expired message. Additive channel fields `ttl`
  and `ttlSet` (who set it, to what, and when).
