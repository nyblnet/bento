# Changelog

All notable changes to **bento/form**. The app version is baked into every
shell from `form/package.json`.

This file is per-app on purpose: an app must never describe another app's
changes. The repository root `CHANGELOG.md` is **bento/slides'**; nothing about
bento/form belongs there.

The format (`bento/form`, version `1`) is additive: every version opens files
from every earlier version, and unknown fields are preserved. Versions follow
`0.MINOR.PATCH` while pre-1.0.

## [Unreleased]

bento/form has not been released yet.

- **Signature and file-upload questions, sealed end to end.** Two new
  question types. A **Signature** is drawn in a box with a mouse, finger or
  pen, or signed by typing a name (the keyboard way), with Clear. A **File
  upload** takes one small file (up to 128 KB, or less as the owner sets, of
  the types the owner lists): the respondent sees its name and size and can
  remove it; a wrong type or a file too large is refused before it is read.
  Both travel inside the sealed response, so only the owner file can read
  them, with no account and no cloud drive. The owner's results draw each
  signature (rebuilt from strictly parsed numbers, never from the stored
  text) and offer each file as a Download, saved byte for byte under a safe
  name and never opened inline. The CSV and the bento/dash workbook say
  "signed" and the file's name. Format: additive; a file answer is shaped so
  that an owner file opened by an older build still keeps it. A file's name
  and a typed name never carry direction marks that could disguise them, a
  long or CJK typed name is fitted into the box, and a refused pick on an
  optional file question never blocks Submit. A file that takes a while to
  read says so and can be removed, Next and Submit wait for it, the language
  picker is off meanwhile, and on a collector it is dropped
  when the form is cleared, so it never joins the next person's response. The
  file card's hints read at
  4.5:1 or more in dark mode too.

- **Responses as a bento/dash workbook.** The owner file's menu gains "Copy
  responses for bento/dash" and "Save responses as a bento/dash data file…":
  the counted responses as one dataset with typed columns (numbers, dates,
  yes/no, categories in the question's option order), ready for bento/dash's
  "Replace from JSON…". Whatever a respondent typed arrives as text and never
  as a formula; test responses are left out, as in the CSV.

- **First slice: a form that is a file.** One HTML file builds a form (text,
  paragraph, choice, multiple choice, dropdown, scale, number, date and note
  items over several pages, with show-when conditions and an optional quiz),
  previews it, and collects its responses. "Save form for respondents…" writes
  the copy people fill in, without the private key or the answers. Submitting
  seals the answers so only the owner file can open them, as a
  `.bento-response` file or a pasteable code; the owner file imports them,
  summarises them and exports CSV. No network code: a form never phones home.
- **Password protection for the owner file.** "Set password…" in the menu
  encrypts the file that holds people's answers (`bento/enc`): it then opens
  at a password gate, every save stays encrypted, and the browser keeps no
  plaintext recovery snapshot of it. "Change password…" and "Remove
  password…" follow. The form copy for respondents is never encrypted and
  never carries the password. The first response to arrive suggests setting
  one, once. A lost password cannot be recovered by anyone.
- **More question types.** Yes / No, Rating (numbered 1 to a top of 3 to 10),
  Ranking (move up / move down buttons, no dragging; the starting order is not
  an answer until something moves or "Keep this order" is ticked), Grid (rows
  against columns, one or several answers per row; a real table that becomes
  one group per row on a phone), Time, Email, Web address, Phone and Consent,
  plus an optional "Other" with a text field on multiple choice and
  checkboxes. Each is in the builder, fill mode, the summary and the CSV.
  The email, web address, phone and time checks are format checks only. All
  of it is additive to format version 1: a form that uses none of it is
  unchanged, and so is its revision. A question of a type this build does not
  know no longer blocks Submit when it is marked required.
- **A collector for one shared device.** "Save collector for one shared
  device…" writes a copy for a tablet, a front desk or fieldwork: fill in,
  Submit, "Next person". Every response is sealed at Submit and only the
  sealed envelope is kept, so the device cannot read what it has collected and
  a lost one gives nothing away. No drafts are kept, browser autofill is off,
  and "Clear and start over" blanks a half-filled form. Responses are kept in
  the browser until the file is saved, and in the file after each response
  once Save has picked it (where the browser can rewrite a file). The owner
  file imports the collector file itself, or the responses file it saves.
- **Eight more languages.** The builder, the results and, above all, the form
  people fill in now read in Japanese, Simplified and Traditional Chinese,
  Spanish, French, German, Italian and Portuguese as well as English. The
  language follows the reader and is never written into the file: the owner
  picks it in the ⋯ menu, and a form copy or a collector offers it in its header, where
  changing it keeps the answers typed so far. What the author typed is shown
  as written.
- **Fixed: a collector open in two windows could lose responses.** If one
  window saved over the file another had saved, the other's responses were
  erased from it without being read, while that window still counted as saved,
  and its next save to the file was refused for good. The save after a Submit
  could also leave out what another window had kept in the browser. Now a
  collector reads its file and the browser's copy before writing, keeps
  everything from both sides, and reads the result back before it says
  "Saved". A file that is not this same collector, cannot be read, or leaves
  no room is left untouched, and the next Save asks for another. While a
  response is in the window and nowhere else that can be checked, a warning
  stays on screen with a button to save the responses as their own file, and
  closing the window asks first. A download does not count as saved. The
  language picker is off while a response is being sealed, and that now has
  tests.
- **Fixed: a collector could wait for another window's save without saying
  so.** If one window's save did not finish, every other window's Submit and
  Save waited behind it with no warning, and the stuck window could still say
  "Saved". Now Submit only seals the response and clears the answers. A window
  waits up to 8 seconds for another window's save, then writes nothing and
  says "Not saved yet", with "Try again" and "Save responses…". The next person
  can start once the response is kept, or once somebody has checked the
  downloaded file. A save that takes longer than 8 seconds is never cancelled,
  but a warning shows while it runs, and an old "Saved" is cleared when a new
  save starts. A save that never finishes still holds the other windows up
  until its window is closed. In a browser without Web Locks, use one window.
