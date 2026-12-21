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

- ⌘K / Ctrl+K opens a quick switcher: channels (with unread counts), people
  (to their newest message), messages and commands, ranked as you type; `#`,
  `@` and `>` narrow it. Alt+↑/↓ move between channels, Alt+Shift+↑/↓ between
  channels with something unread. The search box, which ⌘K used to focus, is
  ⌘⇧F (Ctrl+Shift+F) and a row of the switcher. The open switcher follows
  what peers write; in a message being edited, Alt+↑/↓ stay the editor's.
