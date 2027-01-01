# Changelog

All notable changes to **bento/spaces**. The app version is baked into every
shell as `APP_VERSION` (from `spaces/package.json`) and shown in the About
dialog; a shipped file updates itself through the signed release channel.

This file is per-app on purpose. The notes ride inside the **signed** update
manifest and are what someone reads while deciding whether to rewrite their
file — so an app must never describe another app's changes.

What was written down while it was being built is in [HISTORY.md](HISTORY.md).

The format (`bento/spaces`, version `1`) is additive and stable — every version
below opens files from every earlier version, and unknown fields are preserved.
Versions follow `0.MINOR.PATCH` while pre-1.0.

## [0.1.0] — date of the release

The first release of bento/spaces: notes, a wiki and a tracker, in one file.

- **A whole space is one HTML file you own.** A tree of pages, the reader and the
  editor in a single file. Open it in a browser and write; mail it and the other
  person can read and edit it. No account, no server, nothing to install.
- **Write without reaching for the mouse.** Markdown becomes formatting as you
  type, `/` adds any kind of block, `[[` links a page, `@` a date or a person.
  Blocks drag by their handle and sit side by side in columns.
- **Links go both ways.** Every page lists the pages that link to it, and the
  places that name it without a link. ⌘K finds any page or line, tags work in
  the text, and a graph shows how it all hangs together.
- **Track work in the same place.** Give pages a status, a date, an owner or your
  own properties, and see them as a board, list, table, gallery, calendar,
  timeline or workload chart. Pages can have types, relations to other pages,
  and formulas.
- **Work together, end-to-end encrypted.** Invite somebody and you both write in
  the same page, live. The relay in between cannot read it. Undo takes back only
  what you did. A space that nobody has shared joins no session.
- **Bring your notes, and take them with you.** Import from Notion, Obsidian,
  Markdown, Word, OpenDocument, Google Docs and web pages. Export to Markdown,
  a web page, Word, slides for bento/slides, a picture of a board, or paper.
- **More to put on a page.** Tables, to-dos, callouts, toggles, code with
  colours, diagrams written in Mermaid, equations, footnotes, pictures, video
  and audio, cards on a canvas, and another page shown inside this one. A large
  photo is made smaller before it goes into the file, and you are told.
- **Six designs, light and dark.** For the space or for one page, with covers and
  icons. The interface follows your own choice of light or dark.
- **A reading copy, and a presentation.** Save a copy that opens as a document
  with no editing tools, or present a page full screen.
- **Comments, daily notes, templates and a Trash** you can restore pages from.
- **Versions travel in the file.** Each save records what changed; look at it and
  restore it. An invite can leave the versions out.
- **A password, if you want one.** The file is then encrypted, and no readable
  copy stays in the browser.
- **Nine languages.** English, Deutsch, Español, Français, Italiano, Português,
  日本語, 中文 (简体 / 繁體). The interface follows the reader, not the document.
- **Made for AI agents too.** The document is readable JSON at the top of the
  file, with a guide at bento.page/spaces/agents.md.
- **Signed updates that you apply.** A space asks once, when it opens, whether
  there is a newer version, and sends nothing about you or the document. You can
  turn that off, or turn on Offline mode, both under the Bento logo.

Good to know before you rely on it:

- **To work with somebody, send a copy from the Share button.** Keep your own file
  for yourself: once a space is shared, it is the owner's file. Save it after
  you share, so that it goes on belonging to the shared space.
- **A copy made before you first share a space is a space of its own.** It does not
  join later; send its reader an invite.
- **After *Reset access…*, go on in the file you save then.** Every copy sent before
  stops working with it, and an older file of your own stays off in this browser.
  Another browser or computer does not know about the reset.
- **Two people in the same place at once.** In the running text of a page both
  people's letters are kept. A table cell, a title, a caption, a property, a
  comment and a footnote are each one value: if two people change the same one
  before they have seen each other's, one version wins. The other person is told
  what they had written and what stands now, and can put theirs back with one click.
- **Written offline.** What you wrote goes in when you are back, also into a table that
  somebody else changed meanwhile. If they deleted the line or the table row you had
  written in, the deletion wins, but you are shown your words and can put them back.
  If they then undo that deletion, what you had typed in the line is in it again;
  what you had only taken out of it is back as well.
  A file remembers which words are yours for a year, up to some thousands of cells
  and values, and for two weeks which lines you wrote in. Beyond that, somebody
  else's change to the same table or a deleted line may take yours along without a
  word.
- **What you deleted can still be sent.** When you go live, or invite somebody,
  the edits made since you opened the file go along, including text you wrote
  and deleted again in that time. Save, close and open the file first if that
  matters. Versions kept in the file hold deleted text as well.
- **Everybody you invite to edit can edit everything.** For somebody who should
  only read there is a reading copy, or a view-only copy that follows live. The
  Trash is in neither file, but whoever follows live is sent the whole space.
- **A lost password cannot be recovered.** Nobody can open the file then. A space
  with a password also keeps no crash-recovery copy, so save often.
- **Saving into the same file needs Chrome or Edge.** Other browsers download a
  new copy each time.
- **The file grows with its pictures and clips.** An empty space is about 660 KB.
  A very large one may be too big for a crash-recovery copy; you are told if so.
- **A damaged file opens without the damaged value.** You are told which one it is,
  and saving asks before it writes over the file.
- **Tested in Chromium.** Firefox, Safari and phones have had much less testing.
