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

- **Building fast.** Type "/" in an empty question (or on a page's Add
  question button) for a menu of every type that filters as you type; arrows
  and Enter choose, Esc closes and never takes an IME composition's Esc. Paste
  several lines into an option and each becomes an option, list markers
  stripped. Paste an outline ("1. Question?", "- option", "[ ]" for
  checkboxes, a trailing "*" for required) onto the form or into an empty
  question and it becomes questions, with a note of how many; plain lines
  pasted into an empty question keep the type already chosen for it, and a
  letter is read as a list marker only in a run from "a", so "J. K. Rowling"
  keeps its initial. Pages can be
  duplicated, their inner conditions following the copies. In the outline,
  Ctrl/Cmd-click, Shift-click and Shift+Arrow pick several items for Make
  required / optional, Move to page…, Duplicate and Delete (which asks with the
  count); a right-click, Shift+F10 or the context-menu key on a row or a card
  offers the same. Each action is one undo step. No document format change.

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

- **A builder laid out like bento/slides.** The questions now sit in an
  outline on one side (pages and questions, numbered, with their type, a mark
  for required and conditional ones, and what still needs fixing), the form in
  the middle as respondents will see it, and an inspector on the other side
  with Question, Logic and Form tabs. The selected question edits in place on
  its card; the others show a picture of their control. The bar carries insert
  tools for the common question types, a menu of every type and Add page, with
  names in tooltips; a new question lands right after the selected one.
  Questions reorder by dragging their outline row, by Alt+Up and Alt+Down on
  it, or from the card. Both side panels resize and fold away.

