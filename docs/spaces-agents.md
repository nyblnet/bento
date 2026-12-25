# bento/spaces — for AI agents

**Guide version `__APP_VERSION__`** · document format `bento/spaces` (v1).

A space (`*.bento.html`) is a self-contained HTML file holding **a tree of
pages**. The document lives in ONE plaintext block near the top:

```html
<script type="application/bento+json" id="bento-doc">
{ "format": "bento/spaces", ... }
</script>
```

Two ways to work with it:

1. **File harness** — edit the JSON inside `#bento-doc` in place. Escape every
   `<` as `\u003c` so the block can never contain a literal `</script>`. Leave
   the rest of the file alone. **Do this only in a file without `collab.sync`**, such as
   a new shell you are filling. Every space that was saved for editing holds it,
   shared or not: it remembers the text letter by letter, and an edit made beside it can
   be undone as soon as another copy is open, in a second tab or live. Use the
   browser calls for those.
2. **In the browser** — `window.bento` (below). Prefer the patch calls over
   `loadDoc`: rewriting the whole document to append a paragraph clobbers
   concurrent edits and flattens undo to one entry.

```bash
curl -fsSL https://bento.page/releases/spaces/Bento_Spaces.bento.html -o "<Name>.bento.html"
```

The downloaded file's `#bento-doc` block is **empty**. Opened in a browser it
mints a starter space; on disk there is nothing to copy from. Write your
document into the empty block.

---

## The shape

```jsonc
{
  "format": "bento/spaces", "version": 1,
  "docId": "…",                    // minted once, NEVER regenerate it
  "title": "Team handbook",
  "home": "p-intro",               // the page a reader lands on
  "theme": { "background": "#FFFFFF", "color": "#1E2A3A", "accent": "#F7A600",
             "fontFamily": "…", "measure": 720 },
  "pages": [                       // FLAT, in pre-order
    {
      "id": "p-intro", "title": "Introduction", "icon": "👋",
      "parent": "p-parent",        // optional — omit for a root page
      "blocks": [                  // FLAT, in pre-order
        { "id": "b1", "type": "p", "html": "Hello <b>world</b>." }
      ]
    }
  ]
}
```

### Designs

`"design": "almanac"` sets how the pages look. Leave it **out** for the default
look — never write `""` or `null`. Built-ins: `ledger`, `almanac`, `studio`,
`broadsheet`, `typescript`, `riso`. The author picks the design; each reader's
light/dark setting picks between the design's two palettes. An unknown name
renders the default look, is kept, and `validate()` reports `unknown-design`.

A space can carry its own design in `"designs"`, as overrides on a built-in:

```jsonc
"design": "harbour",
"designs": { "harbour": {
  "label": "Harbour", "base": "almanac",
  "light": { "accent": "#0f6e63", "paper": "#f3f1ea" },   // #rgb or #rrggbb only
  "dark":  { "accent": "#4fc2b1" },
  "fonts": { "body": "news", "display": "asset:<key>" },   // a name, or an embedded font
  "props": { "callout": "fill", "quote": "bar", "radius": 4 }
} }
```

**Every value is validated, never interpreted.** Colours must be hex; `fonts`
take a name (`system grotesk humanist condensed transitional oldstyle news mono
typewriter rounded`) or `asset:<key>` naming a `data:font/…` asset; `props`
take the words and ranges listed in `spaces/src/designs.ts` `PROPS`. Palette
roles: `paper ink muted rule soft accent accentInk onAccent tile tileInk cell1
cell2 cell3 toneNote toneTip toneImportant toneWarning toneCaution` (the five
callout tones must stay distinct — `design-contrast` if they collapse). A value that fails is dropped to the base design's and reported as
`bad-design-value`; a colour that would put text under 4.5:1 is dropped as
`design-contrast`. There is no free CSS anywhere in a design. A name that is
also a built-in's is never used (`design-shadows-builtin`).

**A page can name its own design** with the same kind of value:
`{ "id": "p-…", "title": "Q3 figures", "design": "ledger", … }`. Absent means
inherit: a page wears its own design, else its nearest ancestor's, else the
space's `design`, else the default look — so a design on a section restyles
its whole subtree. Leave the key out to inherit (never `""` or `null`). An
unknown name renders the DEFAULT look on that page (it does not fall through
to the parent's), is kept, and `validate()` reports `unknown-design` with that
page's id. Custom designs a page uses live in the space's `"designs"` like any
other. Embedded content — a gallery card, a view's rows, a page card, an
`embed` block showing another page — wears the design of the page it is shown
ON, not the page it points at.

The Markdown export opens with the design as front matter. The whole-space
file says `design: <space's design>` plus a one-line `designs: {…}` JSON
carrying every custom design the space or any page names; a single page's note
("Export page as Markdown…") says `design:` only when that page sets one
itself — an inherited design is not written. Import reads `design:` back onto
EACH note's own page and adds the carried `designs:` entries to the space's
registry (never over a name the space already uses); it does not change the
space's own `design`.

**Both arrays are flat and in pre-order; nesting is a `parent` field.** A child
always follows its parent, which is what lets one forward pass rebuild the
tree. Do not nest arrays inside arrays.

**Every id is unique across the WHOLE document and is never reused.** Links,
backlinks and collaboration key on them. A duplicate is repaired
deterministically at load and reported — but a repaired id is a *new* id, so
anything pointing at the old one is now pointing at the wrong node. Emit
unique ids the first time.

## Block types

| `type` | fields | renders as |
|---|---|---|
| `p` | `html` | `<p>` |
| `h1` `h2` `h3` | `html` | `<h1>`…`<h3>` |
| `bullet` `number` | `html` | `<li>` inside a `<ul>`/`<ol>` — adjacent siblings group automatically |
| `todo` | `html`, `done` | `<li>` with a checkbox |
| `toggle` | `html`, `open` | a fold; blocks whose `parent` is its id are its body |
| `callout` | `html`, `tone`, `icon` | a boxed note; blocks whose `parent` is its id are inside it |
| `quote` | `html` | `<blockquote>` |
| `code` | `html` (plain text), `lang` | `<pre><code>`, syntax-coloured |
| `divider` | — | `<hr>` |
| `diagram` | `html` (the Mermaid source as escaped plain text) | an inline svg flowchart drawn from the source (`graph`/`flowchart`); an older build shows the source as text |
| `math` | `html` (the TeX source as escaped plain text) | an equation drawn as MathML; an older build shows the source as text. Inline maths is TEXT, `$…$` inside any block's `html` (no space just inside the dollars, no digit straight after the closing one, so "$5 and $10" stays prose) |
| `image` | `src` (see below), `alt`, `caption`, `width` (10–100 **%**), `w`/`h` (intrinsic px) | `<figure>` |
| `pagelink` | `page` | a card linking to another page |
| `embed` | `page`, `anchor`, `html` | a live view of another page, or one section of it — see **Embeds** |
| `link` | `url`, `title`, `desc`, `site`, `icon`, `image`, `html` | a card linking OUT of the space — see **Link cards** |
| `prop` | `key`, `value`, `html` | one field value — see **The issue tracker** |
| `view` | `layout`, `span`, `groupBy`, `source`, `filter`, `sort`, `html` | a board, list, table, gallery, calendar, timeline or workload chart of this space's pages — see **The issue tracker** |
| `chart` | `kind` (`burndown`/`burnup`/`cfd`), `period`, `html` | a progress chart over `doc.trail` — see **Progress charts** |
| `columns` | — | a layout of blocks side by side; it holds `column` blocks and nothing else, up to five |
| `column` | `parent` (its `columns` block), `weight` | one column; blocks whose `parent` is its id are inside it. `weight` is relative (2 beside 1 is two thirds); leave it out for equal widths |
| `toc` | `html` | a list of the page's headings, worked out when it is drawn |

`type` is a **string**, not a closed set: an unknown type survives a round trip
and renders its `html` as a fallback. Properties are **flat on the block** —
there is no `props` object.

### Link cards

A `link` block is a card for somewhere on the web. **Every field is stored in
the file and nothing is ever fetched** — there is no server to read a url's
OpenGraph tags with, and opening a space must never contact a third party
(PLATFORM §1). So write the card yourself:

```jsonc
{ "id": "b7", "type": "link",
  "url": "https://example.com/docs",   // https:, http: or mailto: — nothing else is made clickable
  "title": "The guide",                // absent falls back to the url
  "desc": "Everything about the thing",
  "site": "example.com",               // absent is derived from the url's host
  "icon": "📘",                        // one emoji
  "image": "asset:<key>",              // OPTIONAL, and asset:/data: only — a remote one is DROPPED
  "html": "<a href=\"https://example.com/docs\">The guide</a> — Everything about the thing" }
```

Write `html` too: it is what a build that predates this type renders, exactly
as it is for `prop`. A `javascript:` or `data:` url renders as a dead card that
keeps its title rather than as a link — `validate()` reports both that and a
remote `image`. Use `pagelink`, not this, for a page inside the space.

### Embeds

An `embed` block shows another page **live**. It stores a reference and never a
copy: the source page is the truth, and editing it changes every embed of it.

```jsonc
{ "id": "b9", "type": "embed",
  "page": "p-design",                  // the target page id, exactly as pagelink means it
  "anchor": "Rollout",                 // OPTIONAL — one heading on that page, matched by NAME
  "html": "<a href=\"#p/p-design\">Design notes</a>" }
```

Write `html` too, for the reason `link` and `prop` do: it is what a build that
predates this type renders, so an older shell shows a link to the source page
instead of a blank.

`anchor` names an `h1`/`h2`/`h3` on the target, case- and
whitespace-insensitively, and the section runs to the next heading of the same
or higher rank — so an h2 takes its h3s with it. Leave it out for the whole
page; **a name that matches nothing is reported by `validate()`, never quietly
widened back to the whole page.**

Two limits, both deliberate and both visible to the reader rather than silent:
a page cannot embed itself or anything that leads back to it (the loop renders
as a named placeholder), and an embed chain is followed at most **three** pages
deep. `validate()` reports both, plus a target that is not a page.

An embed produces a **backlink** on its target, exactly as a `pagelink` does —
it is the strongest reference in the model, since the page it names is being
shown somewhere else. In Markdown it is Obsidian's `![[Page]]` / `![[Page#Section]]`,
in both directions: a vault's embeds import as embeds and export as themselves.

### Callouts

`tone` is one of `note` `tip` `important` `warning` `caution` — GitHub's alert
names, so a callout exports as `> [!WARNING]` and reads back as the same tone.
Absent means `note`. Like `type`, it is an open string: a tone this build does
not know is kept, styled neutrally and labelled with its own word, so writing
one is lossy in appearance only.

`icon` is optional and is an **override**. Leave it out and the mark is derived
from the tone, which is what keeps every warning in a document looking alike;
set it to an emoji when the callout is not really about severity.

```jsonc
{ "id": "b7", "type": "callout", "tone": "warning",
  "html": "The key is not recoverable." },
{ "id": "b8", "type": "bullet", "parent": "b7", "html": "inside the box" }
```
A `code` block carrying `frontmatter: true` (usually `lang: "yaml"`, inside a
collapsed toggle at the top of a page) is YAML frontmatter from an imported
markdown file, kept verbatim. It is **not** a properties model — spaces has
none yet — so read it if you like, but do not invent fields from it.

## Images: embed them, don't link them

`src` takes three forms, and only two of them display without asking:

| `src` | on open |
|---|---|
| `asset:<key>` — a key in `doc.assets` | displays |
| `data:image/…;base64,…` | displays |
| `https://…`, `//host/…`, or a relative path | **placeholder** until the reader clicks "Load this image" |

A remote url is not fetched when a space is opened. Opening a document must
never tell a third party that it was opened — in a format built to be mailed,
that is a tracking pixel — and PLATFORM §1 requires that no network be needed
to open a file. The reader's consent is per-url, per-session, and never stored
in the document.

So **embed the bytes**. Put a data: URI in `doc.assets` under a key and
reference it as `asset:<key>`:

```jsonc
{
  "assets": { "img1": "data:image/webp;base64,UklGR…" },
  "pages": [{ "id": "p1", "title": "…", "blocks": [
    { "id": "b1", "type": "image", "src": "asset:img1",
      "alt": "Revenue by quarter", "w": 1200, "h": 800 }
  ] }]
}
```

Give `w`/`h` (the intrinsic pixel size) so the page does not reflow while the
image decodes, and always write `alt` — it is what a reader sees if the image
is remote and unloaded.

Keep images to 1600px on the longest edge and use WebP: that is what the
editor's own downscale does, and it is the difference between a space someone
can mail and one they cannot.

## Code blocks

`html` is the source as **plain text**, html-escaped (`&` `<` `>` only) — never
markup. Colour is applied when the page is drawn, so the document is identical
whether or not this build can highlight the language.

`lang` is a free string and is stored **exactly as you write it**. These tags
are highlighted:

`js` `ts` `py` `sh` `json` `yaml` `sql` `html` `css`

plus the aliases you would reach for anyway — `javascript` `jsx` `typescript`
`tsx` `python` `bash` `zsh` `shell` `yml` `postgres` `mysql` `xml` `svg`. Any
other tag (`rust`, `go`, …) renders plain and is preserved: it exports as its
own fence and starts highlighting by itself if a later build learns it. So tag
the block honestly — never re-tag it as something close.

```json
{ "id": "b4", "type": "code", "lang": "sh",
  "html": "curl -fsSL https://bento.page/… -o Notes.bento.html" }
```

## Rich text

`html` is **inline only**: `b i u s em strong code a span mark sub sup br`.
Block structure is `type`, never markup — a `<p>` or `<div>` inside `html` is
always a mistake and is unwrapped at load.

Links are same-document fragments:

```json
{ "id": "b7", "type": "p", "html": "see <a href=\"#p/p-intro\">the intro</a>" }
```

`href` must match `^(https?:|mailto:|#p/)`. Anything else is stripped.

## Footnotes

A footnote reference is the literal text `[^label]` inside a block's `html`,
and the notes live in one document-level table:

```json
{
  "pages": [{ "id": "p1", "title": "Coffee", "blocks": [
    { "id": "b8", "type": "p", "html": "Coffee grows in the tropics.[^1]" }
  ] }],
  "footnotes": { "1": "Between Cancer and Capricorn." }
}
```

The reference is **text, not markup** — no tag, no attribute, nothing for the
sanitizer to allow — so it survives every edit and every sanitize pass exactly
the way the word beside it does, and a build that predates footnotes shows the
sentence with `[^1]` in it and round-trips the `footnotes` key untouched.

A label is `[A-Za-z0-9_-]{1,32}`. It is an **identifier, not a number**: notes
are numbered by order of appearance and the number is derived when the page is
drawn, so inserting a reference earlier on the page renumbers everything after
it and nothing in the file changes. Never write a number into the model and
never expect `[^1]` to render as 1.

Numbering is **per page** — the page is what prints and what a reader reads.
The section at the foot of a page is derived too: it is that page's references,
in order, so there is no block to add and nothing to keep in step. A note's
value is inline `html`, under the same allowlist as a block's.

`[^label]` inside a `code` block is left alone. It is not scanned in one and
never becomes a reference.

Markdown import and export both speak `[^1]` and `[^1]: the note.`, so an
Obsidian or Pandoc vault keeps its footnotes in both directions.
## Markdown in and out

"Download as Markdown" writes every page as one `.md` file, and "Import
Markdown" reads `.md` files, a folder of them or an Obsidian vault. For every
block type except `prop` and `chart`, a block that goes out comes back as the same block,
with the same JSON apart from its id and the same text on the next export
(`scripts/test-spaces-md-strict.ts` holds that bar type by type). You can
write these forms by hand or generate them, and they are what this app reads.

The rule behind every choice: **use a syntax other Markdown tools already
read**, so the file still makes sense on GitHub, in Obsidian and in a plain
editor. Invent syntax only where nothing exists, and then use a fenced block,
which everything else shows as code.

| block | Markdown |
|---|---|
| `p`, `h1`–`h3`, lists, `todo`, `quote`, `code`, `divider` | CommonMark / GFM, as you would write it |
| `diagram` | a `` ```mermaid `` fence holding the source, which GitHub and Obsidian draw too; the importer reads it back as a diagram |
| `math` | `$$` on its own lines around the TeX source; `$…$` inline — what GitHub, Obsidian, Pandoc and KaTeX-based tools read |
| `table` | a GFM pipe table; an empty header row means `header: false` |
| `callout` | a GitHub alert, `> [!WARNING]`, with the body inside the blockquote |
| `toggle` | `<details open>` (or `<details>` when folded), `<summary>text</summary>`, the children, then `</details>` |
| `image` | `![alt](src "caption"){width=60% w=640 h=300}`. The size is a Pandoc attribute list: `width` is the column percentage (10–100), and `w`/`h` are the intrinsic pixels, both or neither |
| `link` | `[title](url) — description <!-- bento:card site="…" icon="…" image="…" -->`. The comment makes the line a card, and every renderer hides it. A lone link without it stays a paragraph |
| `media` | `<video src="…" controls loop muted poster="…" title="alt" width="…" height="…" data-width="…" data-caption="…" data-autoplay><a href="…">alt</a></video>`, or `<audio …>` |
| `pagelink` | `[[Page title]]` alone on its line |
| `view` | a fence `` ```bento-view `` holding ONE JSON line, `{"name":"Issues","layout":"board","groupBy":"status"}`, which may be followed by `//` lines (ignored) |
| `canvas` | a fence `` ```bento-canvas `` holding `{"name":"Map","ratio":1.6,"cards":[[40,60],null]}`, then the cards as the next blocks at the same level, one per `cards` entry |
| `columns`, `column` | Pandoc fenced divs: `::: columns`, then `::: column` (or `::: {.column width="40%"}`), each closed by `:::` |
| `embed` | `![[Page]]`, or `![[Page#Section]]`, alone on its line. `![[picture.png]]` stays an image |
| footnotes | `[^1]` in the text and `[^1]: the note.` below |
| `chart` | `**Its caption**`: Markdown has no chart, so it comes back as a paragraph |
| `prop` | `**Status:** In progress`, which comes back as a paragraph. Fields will move to front matter |

Inline marks: `**bold**`, `*italic*`, `***both***`, `~~strike~~`,
`` `code` ``, `==highlight==`, and `<u>`, `<sub>` and `<sup>` as raw html.
A palette colour is raw `<span class="sp-fg-red">` or
`<mark class="sp-bg-yellow">`, and on import the Pandoc forms
`[words]{color=red}` and `[words]{bg=yellow}` also work. Only the nine
palette names count: gray, brown, orange, yellow, green, blue, purple, pink
and red.

**Block ids.** ` {#id}` at the end of a block's line (for a fence, on its
opening line; for a toggle, on the `<details>` line) gives the block that id.
The exporter writes one only on blocks that something points at: a comment
thread, or a `#p/<page>/<block>` link. On import an id that is already used,
in the note, in the import or in the space, is replaced with a fresh one.
Tables and dividers never carry an id.

**Everything imported is untrusted.** Links, clip sources, posters and card
thumbnails go through the same allowlists as the editor: `https:`, `http:` and
`mailto:` for links; `asset:`, an inline file of the right kind or `http(s)`
for media; and never `javascript:`, svg data or a relative path for a player.
No attribute is copied from html by name. Fences are read with `JSON.parse`,
and a fence cannot set `id`, `type`, `parent`, `html` or `comments`.

## The issue tracker

**An issue is a page.** There is no issue type and no flag: a page carrying a
`status` field is an issue, and a page that loses its status is a document again
with everything else about it intact.

**A field VALUE is a `prop` block** on that page. **The SCHEMA is
document-level** — `doc.fields`, absent means the built-in seven.

```jsonc
{
  "fields": [                                   // document-level, optional
    { "key": "status", "label": "Status", "vt": "select", "def": "todo",
      "options": [
        { "id": "backlog",   "label": "Backlog",     "color": "#8B95A5", "group": "unstarted" },
        { "id": "todo",      "label": "Todo",        "color": "#5B8DEF", "group": "unstarted" },
        { "id": "doing",     "label": "In progress", "color": "#F7A600", "group": "started"   },
        { "id": "review",    "label": "In review",   "color": "#A97BE0", "group": "started"   },
        { "id": "done",      "label": "Done",        "color": "#2FA37C", "group": "done"      },
        { "id": "cancelled", "label": "Cancelled",   "color": "#98A2B3", "group": "cancelled" }
      ] },
    { "key": "priority", "label": "Priority", "vt": "select", "def": "none",
      "options": [ { "id": "urgent", "label": "Urgent" }, { "id": "high", "label": "High" },
                   { "id": "medium", "label": "Medium" }, { "id": "low", "label": "Low" },
                   { "id": "none", "label": "No priority" } ] },   // every option needs a label
    { "key": "assignee", "label": "Assignee", "vt": "person" },
    { "key": "estimate", "label": "Estimate", "vt": "number" },
    { "key": "labels",   "label": "Labels",   "vt": "labels" },
    { "key": "start",    "label": "Start",    "vt": "date"   },
    { "key": "due",      "label": "Due",      "vt": "date"   },
    { "key": "project",  "label": "Project",  "vt": "text"   }
  ],
  "pages": [{ "id": "i-42", "title": "Search drops a keystroke", "blocks": [
    { "id": "b1", "type": "prop", "key": "status",   "value": "doing", "html": "Status: In progress" },
    { "id": "b2", "type": "prop", "key": "assignee", "value": "ana",   "html": "Assignee: ana" },
    { "id": "b3", "type": "p", "html": "Only on iOS, and only when typing fast." }
  ] }]
}
```

**Field types (`vt`)**: `text`, `select`, `number`, `date`, `person`, `labels`,
`checkbox`, `url`, `email`, `phone`, `relation`, `rollup` and `formula`
(computed — below). Six have a value SHAPE:

| `vt` | `value` | `html` |
|---|---|---|
| `checkbox` | `true` or `false`. No block means **unchecked**, not unset | `Done: true` / `Done: false` |
| `url` | an `https:`, `http:` or `mailto:` address | `Website: https://example.com` |
| `email` | the bare address, no `mailto:` | `Email: ana@example.com` |
| `phone` | the number as written (`+49 30 1234 567`) | `Phone: +49 30 1234 567` |
| `relation` | an ARRAY of page ids, in order (`[]` points at nothing) | `Project: [[Website relaunch]], [[Docs]]` |
| `rollup` | **nothing** — never stored on a page; worked out at render | — |

A url, email or phone is a LINK only if it is one: the href is rebuilt from the
value at every render (`mailto:` for an email, `tel:` plus the digits for a
phone), and anything else, `javascript:` included, shows as plain text, as
does an address holding spaces or invisible characters (a right-to-left
override, a zero-width space), which could make it read as another. A build
older than these types shows them as text and saves them back untouched.

**A `formula` field is COMPUTED and never stored on a page.** Its expression
lives once, in the schema:

```jsonc
{ "key": "days-left", "label": "Days left", "vt": "formula",
  "formula": "dateBetween(prop(\"Due\"), today(), \"days\")" }
```

There is **no `prop` block for it anywhere** — do not write one (`setField`
refuses with `computed`; one an older build left behind is ignored, and
`validate()` says so as `formula-has-value`, info). The value is derived every
time a page, a view or an export is drawn, from the page's other properties.
A formula appears on the pages that carry a property it reads (Days left where
there is a Due); one that reads none (`today()`, `title()`) appears on every
page that has properties. One that cannot be computed shows "Error" on the pages
carrying any property it still names, or on every page with properties when it
names none.

The language, which has no `eval` behind it and is bounded (2,000 characters,
64 levels of nesting, 600 parts, 20,000 evaluation steps per page):

- **Properties**: `prop("Due")`, `{Due}`, or a bare one-word name (`Estimate`).
  A name is a property's **label**, case-insensitively, else its key. A select
  reads as its option's label (`prop("Status") == "Done"`), labels as text
  joined with `, `, a checkbox as `true`/`false`, a date as a date.
- **Literals and operators**: numbers, `"text"` or `'text'`, `true`, `false`;
  `+ - * / % ^` (`^` is right-associative; `+` with text on either side joins);
  `== != < <= > >=` (`=` and `<>` also work); `and or not` (or `&& || !`);
  `cond ? a : b`. Method syntax works: `prop("Name").lower()`.
- **Functions**: `if(cond, a, b)` (lazy), `concat(…)`, `length`, `contains`,
  `lower`, `upper`, `round(n, places?)`, `floor`, `ceil`, `abs`, `min(…)`,
  `max(…)`, `now()`, `today()`, `dateAdd(date, n, unit)`,
  `dateSubtract(date, n, unit)`, `dateBetween(a, b, unit)` (a − b, whole units,
  truncated), `formatDate(date, "YYYY-MM-DD")` (YYYY YY MMMM MMM MM M DD D dddd
  ddd HH H hh h mm A, `[literal]`), `empty(x)` (`""`, `0`, `false` and unset
  are empty), `toNumber(x)`, `format(x)`, `title()`. Units: `minutes hours days
  weeks months quarters years` (singular too). `formatDate`'s month and weekday
  NAMES are in the reader's language (`issues()` gives English), so compare
  numbers (`formatDate(d, "M")`), never names.
- **Types** are inferred: number, text, date or checkbox. Both branches of an
  `if` must agree, except that `""` means "nothing" in either branch.
- **Empty in, empty out**: arithmetic over an unset value is empty; division by
  zero is empty (not an error); a comparison with nothing is `false`.
- **Dates** are calendar days (`YYYY-MM-DD`, `THH:MM` when there is a time):
  `today()` and `now()` are the READER's day and minute, one instant per paint.
- A formula may read other formulas; **a cycle is an error** on every formula of
  the loop.

Views read a formula as what it returns: sort it, filter it with that type's
operators (a number formula gets `lt`/`gt`, a date one gets `in`), group a board
by it when it returns text or a checkbox. A table shows a column for it. A
condition on a formula is stored in the filter's **`computed`** list rather than
`where` (see below). `issues()` carries every page's computed values in
`fields`, and the Markdown export writes `**Days left:** 4`.

**Relations and rollups.** A relation field may declare which pages it may
point at, `to` (the same `has` / `under` / `tag` a view's `source` takes; absent
means any page), and `back`, what the pages it points at call the way back:

```json
{ "key": "project", "label": "Project", "vt": "relation",
  "to": { "under": "<the Projects page id>" }, "back": "Tasks" }
```

The way back is **not stored**. A project page shows "Tasks: …" because the
tasks' `project` values name it — read off them at every render — so never
write anything onto the target to "link it back": there is nothing to write, and
the one stored fact is all a collaborator can change. A rollup is a field entry
and nothing else:

```json
{ "key": "progress", "label": "Progress", "vt": "rollup",
  "rollup": { "rel": "project", "back": true, "of": "done", "fn": "percent" } }
```

`rel` is a relation field's key; `back: true` rolls up over the pages that point
HERE through it (the project's tasks) rather than the pages it points at. `fn`
is `count`, `checked`, `percent` (both count a ticked box, or a status whose
phase is `done`), `sum`, `avg`, `min`, `max` (a number `of`), `earliest`,
`latest` (a date `of`) or `unique`. It shows on every page that carries `rel` —
or, with `back`, every page something points at — and the Markdown export
writes its worked-out text (`**Progress:** 50%`). A relation exports as
`**Project:** [[Website relaunch]]`, by the pages' titles at export time; an id
whose page has been deleted is skipped everywhere and reported by `validate()`. A
page that leaves as its own space keeps the relation ids of pages that travel
with it and drops the rest; a space imported into this one renames colliding
ids in relation values exactly as in links (the readable html keeps every
title either way).

**Page types (collections).** A page can be a **Task**, a **Project**, a
**Book**: `doc.types` is a map by type id, and a page names its type in its own
`type` key.

```json
"types": {
  "ty-task": { "name": "Task", "icon": "todo", "color": "#5B8DEF",
               "fields": ["status", "priority", "due"],
               "template": "tpl-…", "parent": "p-tasks", "overview": "p-tasks" }
},
"pages": [{ "id": "p-1", "title": "Write the spec", "type": "ty-task", "blocks": [ … ] }]
```

A type is a **name, a look and an ordered SUBSET of `doc.fields`** — never a
second schema: the Status on a Task and the Status on a Bug are one field with
one set of options. `fields` lists the keys the page shows, in order;
`template` (a `doc.templates` id) is what a new page of the type starts from;
`parent` is where new pages of it go; `overview` is the page holding the table of
all of them. Every key but `name` is optional, and an empty one is ABSENT, never
`""` or `[]`. A typed page shows its type's fields, in the type's order, and
**keeps every other value**, drawn behind "More properties" — a type never
removes a value, and neither does changing or clearing one. A page with no
`type` behaves exactly as before. Use the verbs (`putType`, `setType`,
`newPage(…, { type })`, below) rather than writing the keys by hand: they seed a
value block for each of the type's fields and keep the map well-formed.

In Markdown a page's type is front matter — `type: Task` — in a single page's
export, and a `**Page type:** Task` line under each page in a whole-space
export. Importing a note whose front matter says `type: Task` gives the page
the space's type of that name (any case); a type the space does not have is
kept as the front matter it came as.

**`value` is the option `id`; `html` is the readable form, and you write BOTH.**
`html` is what an older build, a file-manager thumbnail, a `grep` and the
markdown export see, and it is *all* they see — a value written without it is
invisible to every one of them. The form is exactly `<Label>: <shown>`, where
`shown` is the option's **label** for a select, the values joined by `, ` for
`labels`, `true`/`false` for a checkbox, the value as text otherwise, and `—`
when it is unset. Use
`bento.setField()` and this is not something you can get wrong; hand-editing the
file, it is the thing to get right. `bento.validate()` reports a mismatch as
`prop-html-stale`.

**Fields render as a header strip by POSITION**: the `prop` blocks *before* the
first non-prop block are drawn as one row under the title. There is no flag —
put them first.

**Unknown values and unknown keys are kept, never corrected.** A status this
build cannot name is shown verbatim and grouped as `unknown`; a field key that
is in no schema keeps rendering its own `html`. That is how a document written
by a newer build survives an older one, so never "fix" one by blanking it.

A board or list is a `view` block, and it stores a **query, never a membership
list**: `{ "type": "view", "layout": "board", "groupBy": "status",
"html": "Issues by status" }`. Put it on a page of its own — a page carrying a
view is laid out wide.

`layout` is one of `board` (the default, and the ABSENT key — never write
`"board"`), `list`, `table`, `gallery`, `gantt` and `workload`. **A chart is a
layout here, not a block type**, so every shape reads the same four keys and a
build that predates a shape draws a board of the same pages rather than a
fallback line of text.

- **`gantt`** draws one bar per page, from its `start` date to its `due` date,
  with today marked and overdue work outlined. A page with only ONE of the two
  dates gets a **milestone diamond** at the date it has — which is what every
  issue written before `start` existed looks like, so do not add a made-up
  `start` to "fix" one. A page with neither is left out and counted.
- **`workload`** adds up the first `vt:"number"` field in the schema per bucket
  and draws a bar chart. The bucket is `groupBy`; absent, it is the first
  `vt:"person"` field. A negative or non-numeric estimate is excluded and
  reported rather than summed — do not write one expecting it to subtract.

Both honour `source` and `filter`, so "the workload for this project" is
`{ "layout": "workload", "source": { "under": "<page id>" }, "filter": { "open": true } }`
and needs no key of its own.
`layout` is one of `list`, `table`, `gallery`, `calendar` — **or absent, which
means a board.** Never write `"layout": "board"`: absence is what every view
written before layouts existed carries, and a stored `"board"` is a byte
difference that says nothing.

A **calendar** lays the view's pages out by date, and has two shapes: a month
grid (`span` absent) and a chronological agenda, newest first. The agenda is
stored as `span: "timeline"` — write that value; the UI calls it "Agenda", but
the stored name predates the label and does not change. Which date a page sits
on is a **fixed rule, not a setting** — its `journal` date if it has one,
otherwise its `due` date (when the schema declares `due` as a date field),
otherwise the first other `date`-typed field, in schema order, that it carries
a real `YYYY-MM-DD` value for. A page the rule finds no date
for is listed under "No date" rather than dropped, and a value that is
digit-shaped but not a real day (`2026-13-99`) counts as no date rather than
being rolled into some other day. Month names, weekday names and the first day
of the week come from the reader's locale at display time; nothing formatted is
ever stored.
A view's `source` says which pages it holds: `{ "has": "<fieldKey>" }`,
`{ "under": "<pageId>" }`, `{ "tag": "<tagKey>" }`, or `{ "type": "<typeId>" }`
(the pages of a type — a table of them has the type's fields as its columns, in
the type's order, empty ones included). Several keys are ANDed. Absent means
the backlog. A relation field's `to` takes the same keys, so
`"to": { "type": "ty-project" }` limits it to Projects. The tag key is **lower-case** and reaches nested tags, so
`{"tag":"project"}` also holds the pages carrying `#project/bento`.

### Tags

Write `#tag` in a block's `html` — that is the whole storage. **There is no
`tags` field on a page and you must not invent one**: the index is derived from
the prose every time it is asked for, exactly as backlinks are, so a stored
list would be a second copy that goes wrong the first time anything edits
`html` without knowing tags exist. Nothing to maintain, nothing to keep in
step.

What is and is not a tag, since a `#` means several things:

| written | read as |
|---|---|
| `#recipe`, `#work-in-progress`, `#レシピ` | a tag |
| `#project/bento` | ONE nested tag, also counted under `project` |
| `# Title` | a Markdown heading — a tag never has a space after the hash |
| `#42`, `#404` | an issue number, not a tag |
| `#fff`, `#f7a600` | a CSS colour, not a tag |
| `C#`, `a#b` | a `#` inside a word |
| `<code>#include</code>` | code |
| `https://x.example/p#top` | a URL fragment |
| `<a href="#p/abc">…</a>` | a page link — the href is an attribute, never text |

Tags are case-folded for matching and keep the casing you typed for display.
### Mentions of dates and people

Write the mention as text in a block's `html`; there is no element and no field.

| Written | Means |
|---|---|
| `@2026-12-24` | a date, shown as "Tomorrow", "Dec 24" … in the reader's language |
| `@2026-12-24 09:00` | the same with a wall-clock time (24-hour, no zone) |
| `⏰@2026-12-24 09:00` | a reminder. It rings only while the file is open in a browser; without a time, at 09:00 |
| `@Ana Lima` | a person, once the space knows the name (a person field, a comment author) |

The `@` must open a word and the token must end one: `x@2026-12-24` and
`@2026-12-24x` are plain text, as is a date that does not exist. Inside `code`
or a link's words a token is not a mention. To mention a page, use the ordinary
page link.

### Narrowing a view

`filter` is optional and every key inside it is too. **Absent means everything**,
and so does an absent key — a view with no `filter` shows every row, forever.
Write no `filter` key at all rather than an empty object.

```json
{ "type": "view", "layout": "table", "filter": {
    "open": true,
    "is": { "labels": ["ui"] },
    "where": [
      { "key": "due",    "op": "in",       "v": "past" },
      { "key": ":title", "op": "contains", "v": "onboarding" }
    ]
} }
```

- `open` — only rows whose status phase is neither `done` nor `cancelled`.
- `is` — `{ fieldKey: [values] }`, membership; a row passes a key if it holds
  any of the listed values. **An empty list is no constraint**, not "nothing
  passes".
- `where` — a flat list of conditions, ANDed. Set `"any": true` alongside it to
  OR them instead; `any` reaches `where` only, and `open`/`is` always AND.
- Each condition is `{ key, op, v? }`. `key` is a field key, or `":title"` for
  the page title.
- `computed` — conditions on **formula** fields, same shape, read together with
  `where` (and combined by the same `any`). They live apart because a build
  that predates formulas would evaluate one in `where` against a value no page
  stores and hide every row; `computed` is a key it does not know, so it shows
  a superset under its "newer than this build" banner instead. This build
  evaluates a formula condition in `where` too, but write it in `computed`.
  With `any: true` and at least one formula condition, put the **whole** list in
  `computed`, so an older build never shows fewer rows than were asked for.

| `op` | means | `v` |
|---|---|---|
| `eq` / `ne` | exact match on the STORED value; membership for a list-valued field | string or number |
| `gt` `gte` `lt` `lte` | numeric for a `number` field, otherwise text — and a `date` field's `YYYY-MM-DD` sorts chronologically as text | string or number |
| `contains` / `notContains` | case-insensitive substring of the READABLE value (a select's label, a labels list joined) | string |
| `empty` / `notEmpty` | the value is unset — absent, `""` or `[]` | — omit `v` |
| `in` | a date within a window resolved against the READER's today | `"today"` `"week"` `"month"` `"past"` `"future"` |

Two conditions on one number make a range. `"past"` on a due date is "overdue".
Relative windows are stored as the WORD and resolved when the view is drawn, in
the reader's own timezone and week — a stored `{"op":"lt","v":"2026-09-10"}`
would be right on the day you wrote it and wrong every day after.

An operator a build cannot evaluate is **not applied and reported**, so the view
shows a superset with a banner over it rather than the wrong rows. That is the
same trade the format makes everywhere: never silently narrow.

**Not in this format, deliberately**: teams, per-user permissions,
notifications, automation. The file is the team boundary and the capability.

### Progress charts

A `chart` block draws **burndown**, **burnup** or **cumulative flow** from
`doc.trail` — a record the file keeps of itself, one row per local day:

```jsonc
{
  "trail": {                                   // document-level, optional
    "2026-09-08": {
      "n": { "todo": 3, "doing": 2, "done": 1 },   // issues per STATUS OPTION id
      "e": { "todo": 11, "doing": 8, "done": 4 },  // summed estimate, absent if nothing is estimated
      "x": 2                                       // issues counted that carried no estimate
    }
  },
  "periods": {                                 // the windows charts are drawn over
    "pd-1": { "label": "Sprint 12", "from": "2026-09-01", "to": "2026-09-20",
              "base": { "at": "2026-09-01", "n": 6, "e": 23 } }
  }
}
```

Three things to know before you touch either of them.

**Do not write past rows.** The app writes TODAY's key and only today's; a row,
once written, is immutable for the rest of the file's life. Rewriting yesterday
from today's numbers is the one thing the whole design exists to prevent.

**A missing key is a GAP and is drawn as one** — a broken line and a hatched
band labelled "not recorded". Do not fill gaps in, and never carry a value
forward: a carried value looks exactly like data. A row carrying `s` stands for
that many days ending on its own key and draws dashed, so a weekly sample is
never mistaken for a daily reading.

**A row holds counts and nothing else.** No page ids, no assignee breakdown, no
per-issue anything — that is a budget rule and a privacy rule at once, and it
is not an oversight to be helpfully corrected. What a trail discloses is the
team's cadence, so `trail` is version history in the copy rules: the file, a
duplicate and an invite keep it; a view-only copy, the reading copy, Copy
document JSON, a template and a page extract carry none of it. It is never
synced either — each copy records what it saw. `periods` is ordinary content:
it syncs, and every copy keeps it.

Both keys are absent until something is recorded, and a cleared space deletes
the key rather than storing `{}`. A `chart` block whose `period` names nothing
renders "this chart's period is gone" rather than an empty graph.

## What makes a space good rather than merely correct

| When the material is… | Reach for | Why |
|---|---|---|
| more than one topic | **separate pages**, not headings in one long page | the sidebar, ⌘K and backlinks all key on pages |
| a topic that belongs *under* another | `parent` on the page | the tree is the navigation |
| a reference to another page | an inline `#p/` link | it produces a backlink on the target automatically, at no cost |
| a list of sub-pages | one `pagelink` block each | a visible card beats a bare link for a hub page |
| one page's material that belongs on another too | an `embed`, narrowed with `anchor` | the source stays the single copy — a pasted duplicate is what goes stale |
| steps someone will tick off | `todo` | state lives in the document, so it survives sharing |
| an aside, or detail most readers skip | `toggle` with its body as `parent` children | folds away, and always PRINTS expanded |
| a warning the reader must not miss | `callout` with the `tone` that fits | it is boxed, named and legible in print and without colour vision — but three per page and none of them registers |
| anything you would print | remember toggles print open and archived pages are excluded | |

| a topic that recurs across pages | an inline `#tag` in the sentence | the index, ⌘K's `#` mode, a view sourced on it and the graph all derive from it |

**The most-missed feature is backlinks.** They are derived — link to a page and
it lists the linker, with no maintenance. A space where pages only link *down*
the tree wastes the one thing this format does that a folder of files cannot.

**Give a page `aliases` when people call it more than one thing.** `aliases:
["NYC", "the Big Apple"]` on a page titled New York makes all three names reach
it from a `[[wikilink]]`, from ⌘K and from the `[[` picker — and makes prose
that says "NYC" show up as an unlinked mention on that page. It costs one array
and it is the cheapest way to make a space find things for its reader.

## `window.bento`

```js
// read
bento.doc                                  // the live document
bento.pages()                              // [{id, title, parent, archived, blocks, trashed?}] — every page in the file
bento.trash()                              // the Trash: [{id, title, at, by?, subpages, restoresUnder, bytes}]
bento.getPage(id)                          // one page, with its blocks
bento.search(q)                            // [{pageId, title, blockId}]
bento.outline()                            // the whole space as a tree; outline({trashed: true}) adds the Trash
bento.mentions(pageId?)                    // where a page is named but not linked
bento.validate()                           // what is wrong or suspect
bento.stats()                              // pages, blocks, words, bytes, biggest assets
bento.comments(query?)                     // review threads, flat, with a typed anchor

// write — each one is ONE undoable step
bento.fields()                             // the field schema in force
bento.issues(query?)                       // the backlog, as data

// write — each one is ONE undoable step
bento.setField(pageId, key, value)         // → {ok:true, …, warning?} | {ok:false, err}
bento.newIssue({title, ...fields})         // → {ok:true, id, blocks, warnings?}
bento.newPage(title, parent?)              // → new page id, or null
bento.insertBlocks(pageId, afterId, [...]) // → new block ids, or null
bento.updateBlock(id, patch)               // → {ok:true, id, page} | {ok:false, err}
bento.removeBlocks([ids])                  // → {ok:true, removed, missing, added}
bento.moveBlock(id, {pageId?, afterId?, beforeId?, parent?})
bento.updatePage(id, patch)                // → {ok:true, id} | {ok:false, err}
bento.removePage(id, {descendants?})       // → {ok:true, removed, rehomed, links}
bento.trashPage(id, {by?})                 // → {ok:true, id, pages} — the editor's Delete
bento.restorePage(id)                      // → {ok:true, id, parent, pages}
bento.purgePage(id)                        // → {ok:true, removed} — one Trash entry, forever
bento.emptyTrash()                         // → {ok:true, removed}
bento.loadDoc(json)                        // replace the content (one undo step); docId, collab, readonly, template and revisions stay

bento.serialize()                          // the whole .bento.html file
bento.undo() / bento.redo()
bento.readonly                             // true = a locked or frozen file; every write returns err:'readonly'
```

Use the patch verbs, not `loadDoc`. Rewriting the document to add a paragraph
flattens undo to one entry and overwrites anything a person typed while you
were thinking.

**A refused write changes nothing at all — including undo history.** Every verb
validates before it touches the document, so a rejected patch does not leave an
empty step for someone to undo.

### Results are tagged

Most verbs return `{ok: true, …}` or `{ok: false, err, detail}` rather than
`null`. `err` is one of `readonly`, `no-such-block`, `no-such-page`,
`no-such-field`, `bad-patch`, `immutable`, `not-serializable`, `cycle`,
`last-page`, `in-trash`, `not-in-trash`, `bad-value`, `computed`, `bad-name`,
`bad-title`, `name-taken`, `no-status-field`, `no-such-template`,
`no-such-type`.
`insertBlocks` and `newPage` keep their original shapes (ids, or `null`),
because files and scripts already depend on them.

Nothing is ever silently ignored. Sending `id` in a patch is an error, not a
no-op; so is `blocks` in a page patch (block structure goes through the block
verbs, which keep ids, nesting and undo coherent). In a patch, `null` **deletes**
a field.

### `bento.validate()`

```js
const { ok, counts, findings } = bento.validate()
findings.filter(f => f.severity === 'error')
```

Each finding is `{code, severity, message, fix, page?, block?, path?}`. It
reports duplicate and missing ids, a page inside its own subtree (which is the
one way a page becomes unreachable), parents naming nothing, `#p/` links and
`pagelink` cards and `embed` blocks pointing at pages that do not exist
(`broken-embed`), embeds that loop back to their own page (`embed-cycle`) and
embed anchors that name no heading (`no-section`), unknown block types, block
markup inside inline `html` (and markup that is dropped whole), hrefs outside the
allowlist, images with no `alt`, no size, a missing `asset:` or a remote `src`,
a `home` naming nothing, pages with no blocks, and assets nothing references.

On footnotes it adds `dangling-footnote` (**warning**: a `[^label]` with no
note behind it — the reference still renders, numbered, into an empty note),
`orphan-footnote` (**info**: a note in `doc.footnotes` that nothing references,
so it is never numbered and never printed — it is kept, never deleted) and
`unreachable-footnote` (**warning**: a label outside the grammar above, which
no `[^label]` can ever match).

On the tracker it adds: `prop-html-stale` (a value whose readable `html` says
something else — the check worth running after any hand edit; **info** for a
relation, whose html names its pages by the titles they had when it was written,
so a rename makes it stale without making it wrong),
`unknown-field-value`, `unknown-field-key` and `unknown-field-type` (**info**,
because that is how a newer build's data arrives — the value is kept),
`checkbox-not-boolean` (**info** for the text `"true"`/`"false"`, which an older
build's text box can leave behind, a **warning** for anything else),
`field-not-a-link` (**warning**: a `url`, `email` or `phone` value that is not
one, so it shows as text and opens nothing), `relation-dangling` (**warning**:
a relation names a page that no longer exists — it is skipped everywhere),
`relation-not-list` (**info** for text, which an older build's text box writes
back as the ids joined by commas and which still reads as that list, a
**warning** otherwise), `relation-out-of-scope` (**info**: a page its field's
`to` no longer admits), `bad-rollup` (**warning**: a rollup whose `rel` is not a
relation, or that needs an `of` it does not have — it shows nothing),
`rollup-has-value` (**info**: a value stored for a rollup, which is ignored),
`bad-formula` (**warning**: a
formula that cannot be computed — the message says why and where, in the
editor's words — or one with no `formula` string), `formula-cycle`
(**warning**: a formula that reads itself back, reported on each one of the
loop), `formula-has-value` (**info**: a stored value for a formula, which is
ignored), `duplicate-prop` (two values
for one field on one page; a reader takes the last), `prop-no-key`, and
`bad-field-schema` for a `doc.fields` entry with no string `key` and `label`,
which is an **error**: writing a value for that field throws.

`ok` means no **errors**; warnings and info do not make a document invalid.
Severity is meant literally, so that a clean document is silent: **`validate()`
reports nothing at all on the space a fresh file opens with**, and the rig
enforces that. If you get findings, they are about your document.

Page types add `type-dangling` (**warning**: a page names a type `doc.types`
does not declare — it shows as an ordinary page, every value kept),
`type-unknown-field` (**warning**: a type lists a field key the schema lacks;
it is skipped), `type-malformed` (**warning**: an entry with no name, or
`doc.types` that is not a map), and `type-bad-template` / `type-bad-parent`
(**info**: a template, home page or overview that is not there).

It only reads. A finding is advice, never a refusal — `parseDoc` remains the
thing that decides whether a document opens at all.

Unknown *property names* are deliberately not reported: unknown fields are how
this format carries a future version's data, and how you can park your own
metadata on a block.

### `bento.outline()`

The whole space in one call instead of one `getPage` per page:

```js
bento.outline()
// { title, docId, pages, inTrash, blocks, words,
//   tree: [{ id, title, depth, parent?, icon?, archived?, trashed?, home?, type?,
//            blocks, words, headings: [{id, level, text}], links: [pageId] }],
//   types?: [{ id, name, icon?, color?, fields, template?, parent?, overview?, pages }] }
```

The Trash is left out (`pages` and `blocks` count what is outside it, `inTrash`
how many pages are in it). `bento.outline({ trashed: true })` appends each Trash
entry after the tree, newest first, its subpages under it, every one marked
`trashed: true`.

In sidebar order (depth-first). Headings carry their **block id**, so what comes
back can be handed straight to `updateBlock` or `moveBlock`. `links` is what
that page points at, which is the other half of the backlinks a reader sees.

### `bento.mentions()`

```js
bento.mentions('p-abc')   // that page's unlinked mentions
bento.mentions()          // every page's, as { pageId: Mention[] }
// Mention: { pageId, fromPage, fromBlock, matched, htmlStart, htmlEnd, snippet }
```

Where a page's **title or aliases** appear as plain words in some other page
without a link. `matched` is the text as it was actually written, and
`htmlStart`/`htmlEnd` are offsets into `fromBlock`'s `html`, so a link can be
spliced in exactly where the words are rather than found again by string search
— which would hit the wrong occurrence when the name appears twice.

It never reports a name inside a code block, a code span, a link that already
exists, a URL or a mail address; nor in a block that already links to the
target; nor in the page's own text; nor in a property's readable form (a `prop`
block's html is rewritten from its value on every write — a relation's names
its pages as `[[Title]]`); nor as part of a longer word. Names under
three characters (two, for a name written in Han, kana or Hangul) are not
scanned for at all.

**READ ONLY on purpose.** Deciding that a sentence meant *that* page is a
judgement, and an agent that rewrote a hundred blocks on a guess would be
unreviewable. Link the ones you are sure of with `updateBlock`, and leave the
rest to the panel, where a person can see the sentence before deciding.

### `bento.stats()`

```js
bento.stats()
// { pages, archived, blocks, words, characters, blockTypes, todos,
//   assets: {count, bytes, orphans, orphanBytes},
//   bytes: {document, assets, text},
//   biggest: [{key, bytes, mime, used}] }
```

This answers "why is this file 30 MB". It is always the images: prose is free
(2,000 pages of it is about 5 MB). `used` is how many blocks reference that
asset — `0` means it is dead weight, and deleting the key is pure savings. The
app shell adds a fixed ~80 KB on top of `bytes.document`.

### `bento.comments()`

```js
bento.comments({ resolved, pageId })
// [{ id, anchor:'block'|'page', pageId, pageTitle, blockId?, url:'#p/<id>',
//    author, at, text, resolved, replies:[{id, author, at, text}] }]
```

What a person flagged, from every page, in document order. `anchor` says what
the thread is about: a `block` (and `blockId` names it) or the `page` as a
whole. `text` is **plain text** — never html, in or out. Start with
`bento.comments({ resolved: false })`: those are the ones still asking for
something.

It is **read-only, deliberately**. Acting on a remark is your job; marking it
resolved is the commenter's, and an agent that closed the thread it was asked
to address would make the record untrue. Say what you did in a block, and leave
the thread open.

### The patch verbs, exactly

```js
bento.insertBlocks(pageId, afterId, blocks)
```
Mints fresh ids — never yours — and inserts after `afterId` (`null` = the end of
the page). An `afterId` that is not on that page is an **error**; it does not
append somewhere else and report success. Blocks in one batch may nest inside
each other: give them temporary `id`s and use those as `parent`, and the
references are remapped to the minted ids.

```js
bento.updateBlock(id, {html, type, done, open, src, alt, …})
```
Changes fields on one block. `null` deletes a field. `id` is refused. `parent`
must name a block on the same page and may not be inside the block's own
subtree.

```js
bento.removeBlocks([id, …])
```
Takes the nested blocks with it — deleting a toggle deletes its body, because
leaving blocks pointing at an id that no longer exists means they reappear,
un-nested, at the next load. Ids that were not there come back in `missing`. If
this empties a page, one blank paragraph is created and returned in `added` (a
page with no blocks has nothing to put a caret in — nobody can type in it).

```js
bento.moveBlock(id, {pageId, afterId | beforeId, parent})
```
Moves a block and everything nested under it. Neither anchor = the end of the
page. Moving across pages drops a `parent` that does not exist there; pass
`parent` to re-nest deliberately, or `null` to un-nest.

```js
bento.updatePage(id, {title, icon, parent, archived, …})
```
`title` is plain text (it renders as text, so markup would show literally).
`parent` may not be one of the page's own descendants. `archived: false`
removes the key, which is what the editor writes.

```js
bento.removePage(id, {descendants: false})
```
By default the pages inside it move up a level rather than disappearing with it;
`{descendants: true}` takes the subtree. `links` in the result counts the
inbound links that just went dead, relation values naming a removed page
included (their ids are kept, and skipped, see `relation-dangling`). Removing
every page is refused, and so is
leaving only pages in the Trash, and so is removing a Trash entry that has
subpages without `{descendants: true}` (re-homing them would bring deleted
pages back into the space; `purgePage` is the verb for an entry). This is the
direct, PERMANENT delete — what a person's Delete does is `trashPage`.

### The Trash

A deleted page stays in the file: one field on it, `trashed: { at, by? }`, and
it and every page under it are in the Trash. Nothing moves — `parent` and its
place in `doc.pages` are kept — so restoring is deleting the key. It is left out
of the tree, search, `[[…]]` resolution, views, tags, the graph, backlinks,
journal, `outline()`, `issues()`, every export and a reading copy (which carries
no byte of it). A link to it still resolves, and is drawn struck through.

```js
bento.trashPage(id, {by?})   // the page and its subpages; refused for the last page outside the Trash
bento.restorePage(id)        // a Trash ENTRY (the page that was deleted, not a subpage of it):
                             // back under its old parent if that is still in the space, else top level
bento.purgePage(id)          // one entry, forever; a subpage deleted on its own stays its own entry
bento.emptyTrash()           // every entry, forever — one undo step
bento.trash()                // the entries, newest first, with what each weighs
```

Do not write `trashed` through `updatePage` — it is refused, because the verbs
keep the last-page rule and say where a restored page lands. Moving a page
under a page in the Trash (`updatePage` with `parent`, `newIssue`, `newPage`) is
refused too: it would delete it. `validate()` reports each entry (`in-trash`,
info), a `home` in the Trash (`home-in-trash`) and every live link into it
(`link-to-trash`).

### The tracker verbs, exactly

```js
bento.fields()
// [{ key: 'status', label: 'Status', vt: 'select', def: 'todo',
//    options: [{ id: 'todo', label: 'Todo', color: '#5B8DEF', group: 'unstarted' }, …] },
//  { key: 'assignee', label: 'Assignee', vt: 'person' }, …]
```
Call this **first**. A value is set by option **id**, and the ids are not the
labels: `doing`, not `In progress`. The schema is the document's own
(`doc.fields`), so a space may declare fields these defaults never had.

```js
bento.setField(pageId, key, value)
// {ok:true, pageId, key, value, html, blocks:[id], created, removed, warning?}
```
Writes `value` **and** its readable `html` together, which is the only reason
this verb exists: write a `prop` block yourself through `insertBlocks` and you
will eventually get that pairing wrong, and then the file says one thing to this
build and another to every older build, every thumbnailer, every grep and the
markdown export — silently, forever.

The page need not be an issue: **setting `status` is what makes it one.** A
value for a field the page does not carry yet is created in the header strip
(`created: true`). `null` **clears** the field, block and all — clear the status
and the page is an ordinary document again, body intact.

It refuses `no-such-page`, `no-such-field` (the key is in no schema),
`not-serializable`, `bad-value` (a value of the wrong shape for a `checkbox`,
`url`, `email` or `phone`; for a `relation`, an id that is not a page in this
space or one outside its `to`; ANY value for a `rollup`, which is worked out and
never stored; the detail says what the field takes) and
`computed` (a `formula` field: set what it reads instead), and returns
`err: 'readonly'` on a locked file. A value it accepts may be stored
normalised: the text `"false"` as `false`, `example.com` as
`https://example.com`, `mailto:ana@example.com` as `ana@example.com`, one page id
as a list of one (`setField(task, 'project', id)` stores `[id]`, with the html
`Project: [[Its title]]`). The
result's `value` is what was stored. `newIssue` checks its field values the same
way. A value that
is not one of a select's options is **written, not refused** — the format is
permanent and additive, so a status a newer build declared has to survive this
one — but it comes back with `warning: {code:'unknown-option', options:[…]}`.
If you see that warning and you did not mean it, you typed a label where an id
belongs.

```js
bento.issues({ where, group, archived })
// [{ id, title, url:'#p/<id>', archived?, group, fields:{status, priority, …} }]
```
`where` is field equality: a value, an array for any-of, or `null` for **not
set** (which covers both an absent field and an empty one). For a checkbox,
`true` or `false` asks about the box, and `false` includes pages that carry no
box at all. For a relation, a page id asks whether it NAMES that page (an array
asks for any of them) and `null` whether it names no page that exists. `group` is the
status **phase** — `unstarted` `started` `done` `cancelled`, plus `unknown` for a
status no option declares, and **`open`, which means "not finished"** and is the
one you want. Archived issues are excluded unless you ask for them.

```js
bento.newIssue({ title, ...fieldValues })   // → {ok:true, id, blocks, warnings?}
```
One page, one undoable step, every value written through the same path. `title`
and `parent` are the page's; every other key is a **field key**, and one that is
not in the schema is refused rather than parked on the page (an unknown key in
an argument is a typo, not additivity). It does not navigate — make twenty and
the person's cursor stays where it was.
`type` (or `pageType`, which always means the page type — use it when the space
has a FIELD called `type`, which `type` then keeps meaning) makes the issue a
page of that type: by id or name, with the type's fields seeded beside the
issue fields, in the type's home page unless `parent` says otherwise.

### Page types, exactly

```js
bento.types()
// [{ id: 'ty-task', name: 'Task', icon, color, fields: ['status', 'due'], template?, parent?, overview?, pages: 12 }]
bento.putType({ name: 'Book', fields: ['author', 'rating'], icon: 'book', color: '#A97BE0' })
// → {ok:true, id:'ty-book', created:true}   (pass `id` to redefine one — the entry is replaced whole)
bento.setType(pageId, 'Book')        // by name or id → {ok:true, pageId, type:'ty-book', added:[blockIds]}
bento.setType(pageId, null)          // clear it — every value stays
bento.newPage('Dune', parentId?, { type: 'Book' })   // → the new page's id, or null
bento.removeType('Book')             // → {ok:true, id, untyped: n} — its pages become ordinary pages
```
Each is one undoable step. `putType` refuses a field key the schema does not
declare (`no-such-field`), a colour that is not `#rrggbb`, a `parent`,
`overview` or `template` that does not exist, and a name another type already
has, in any case (`name-taken`: one type per name, because `setType`, `newPage`
and a note's `type:` look types up by name); `setType` and `newPage` refuse a
type that does not exist (`no-such-type`, which lists the ones that do).
`setType` adds a value block for each of the type's fields the page lacks and
names them in `added`; it removes nothing. `newPage` with a type follows the
type's template and home page, exactly as the page list's ＋ does.

### Triage, worked

```js
const ids = new Set(bento.fields().find(f => f.key === 'status').options.map(o => o.id))
// → {'backlog','todo','doing','review','done','cancelled'}

// everything open and unassigned, oldest first in page order
const inbox = bento.issues({ group: 'open', where: { assignee: null } })

for (const it of inbox) {
  const body = bento.getPage(it.id).blocks.map(b => b.html).join(' ')
  if (/crash|data loss/i.test(body)) {
    bento.setField(it.id, 'priority', 'urgent')   // an id, never 'Urgent'
    bento.setField(it.id, 'assignee', 'ana')
  }
}

// a new one, complete, in one call
const { id } = bento.newIssue({
  title: 'Search drops the last keystroke on iOS',
  status: 'todo', priority: 'high', estimate: 2,
})
bento.insertBlocks(id, null, [{ type: 'p', html: 'Steps: type fast in ⌘K…' }])

bento.validate().findings.filter(f => f.code.startsWith('prop-') || f.code.includes('field'))
```

Every `setField` and `newIssue` is its own undo step, so a person watching can
take back exactly the one they disagree with. Check the `warning`/`warnings` on
what comes back before you move on: they are how you find out you set something
nothing will ever group.

### What you may write

Everything an agent writes goes through the same sanitizer the editor uses, on
the way IN: an agent cannot put into a file something this build could not have
produced. `html` is reduced to the inline allowlist (a `<script>` does not
survive), a `code` block's html is escaped text rather than markup, and a patch
value JSON cannot carry — a function, a `Date`, a `Map`, a cycle — is refused
rather than vanishing quietly at save time.

## Before you finish — self-audit

- [ ] `bento.validate()` clean of **errors**, and every warning either fixed or
      a deliberate choice you could defend?
- [ ] More than one topic? **Separate pages**, not headings in one long scroll.
- [ ] Does anything link **across** the tree, or does everything only link down?
      Backlinks are the feature a folder of files cannot have.
- [ ] Every image `alt`-texted and embedded as an `asset:`?
- [ ] **Have you opened it?** Click through the pages, fold the toggles, follow
      the links. A space nobody read is not finished.

## Gotchas

- Escape `<` as `<` when writing the file block.
- Don't invent property names — unknown keys are preserved but ignored, so a
  typo means your styling silently does nothing.
- `docId` is the document's identity. Never regenerate it when editing.
- A `parent` naming something that does not exist is dropped at load: the page
  becomes a root page, the block re-homes. Not fatal, but not what you meant.
  `validate()` names every one of them.
- **Never write a page with an empty `blocks` array.** Nothing in it can take a
  caret, so it is a page nobody can type in. Give it `[{ "type": "p", "html":
  "" }]` — `bento.newPage()` does exactly that.
- `doc.revisions` is the space's **version history, kept inside the file**:
  oldest first, each entry `{ id, at, label?, body }` where `body` is the change
  from the entry before it. Leave it alone. Saving appends to it; only **Save ▾
  → Versions in this file… → Clear history** removes it. `bento.loadDoc` keeps
  the open space's history whatever the JSON you pass carries, so a whole-
  document rewrite cannot delete it, and cannot plant one either. If you write
  `#bento-doc` from outside the app, copy the field across unchanged; an entry
  this build cannot read makes the whole list read-only (kept, never extended).
- `readonly: true` marks a READING COPY: the file opens in the reader (no
  editing tools, no comment markers, a Previous/Next pair under each page) and
  `bento.readonly` is true, so every write returns `err: 'readonly'`. (A
  view-only copy that follows a live session — `collab.role: 'reader'` — may
  carry the flag too; it opens locked but stays the live viewer.) A `policy`
  this build does not know opens **frozen** for a different reason — we do not
  understand the file — and is likewise refused. In both cases the document
  round-trips byte-exact.
  `readonly` is INTENT, not a lock: the document block is plaintext, so anyone
  can clear the flag. What a reading copy actually guarantees is what it does
  not contain — no `collab` block (every room credential), no comment thread,
  no in-file version history and no top-level field the writing build did not
  declare.
- A remote image `src` shows a placeholder until the reader asks for it. Embed
  the bytes as an `asset:` instead — see **Images** above.
- Every space saved for editing carries its sync state in `collab.sync`, so that
  a copy can rejoin the others later as a fork, and `collab` holds the owner's
  keys: never print or pass it on. Leave `collab` alone. An edit written into
  `#bento-doc` from outside the app is not in that state, so it is not reliably
  carried to the other copies when the file next joins — edit a saved space
  through `window.bento` in the open file instead.
