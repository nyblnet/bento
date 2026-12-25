# The `bento/slides` document format

*Normative reference for the JSON document model, current as of bento/slides
**v1.0.6** (format version `1`). The authoritative source is
[`slides/src/model.ts`](../slides/src/model.ts) — this document tracks it. If
the two disagree, the code wins; please file that as a docs bug.*

A `.bento.html` file carries one JSON document inside a single plaintext block:

```html
<script type="application/bento+json" id="bento-doc">
{ "format": "bento/slides", "version": 1, ... }
</script>
```

Everything else in the HTML file is the fixed *shell* (the runtime, styles,
license notices). The document block is the only part that changes between
saves. See [architecture.md](architecture.md) for how the file is built and
saves itself; this document specifies the JSON.

This spec is for people writing tools, generators, or agents against the
format. If you want to *author a good-looking deck*, read
[agents.md](agents.md) — it maps content to the right feature. This one is the
dry reference of every field.

---

## Conventions

- **Coordinates** are pixels in the slide space defined by `doc.size` (default
  `1280 × 720`, a 16:9 canvas). `x,y` is an element's top-left corner.
- **Colors** are any CSS color string, including `rgba(...)` for alpha.
- **Angles** are degrees. Rotation is clockwise. Gradient angles follow the CSS
  convention (`0` = bottom→top, `90` = left→right).
- **Ids are identity.** Elements that share an `id` across adjacent slides
  *morph* into each other; slide `stateOf` and element `link` both reference
  slide ids. Generators must emit deterministic, stable ids.
- **Additive & forward-compatible.** Unknown fields are preserved through
  parse → serialize. Old files must open in newer shells. Never repurpose or
  remove a field; add optional ones.
- **Pure data.** Text HTML is sanitized to an inline whitelist; chart options
  are pure JSON (no functions). A document can never carry executable code.
- **Self-contained.** Everything a view needs is in the file. External
  references (image/media URLs) are allowed but break the offline guarantee;
  embedded `data:`/`asset:` sources keep it intact.

When writing the JSON into the file block, **escape every `<` as `\u003c`** so
the string `</script>` can never appear and terminate the block.

---

## Top-level: `BentoDoc`

| Field | Type | Required | Notes |
|---|---|---|---|
| `format` | `"bento/slides"` | yes | Format discriminant. Check it before editing. |
| `version` | `number` | yes | Format version. Current: `1`. |
| `docId` | `string` (uuid) | yes* | Stable per-document identity, minted at creation. **Never regenerate it.** *Minted on load if a pre-`docId` file lacks one. |
| `title` | `string` | yes | Deck title; also synced to the HTML `<title>`. |
| `size` | `{ width, height }` | yes | Slide coordinate space in px. Default `1280 × 720`. |
| `theme` | `Theme` | yes | Deck-wide defaults (see below). |
| `slides` | `Slide[]` | yes | Linear order; state slides sit right after their parent. Must be non-empty. |
| `modified` | `string` (ISO) | yes | Last-modified timestamp. |
| `present?` | `{ slideNumber?, controls?, progress?, autoAdvance?, loop?, typeWriterSeconds?, … }` | no | Present-mode settings. `autoAdvance` (seconds, 0 to 3600; absent or 0 = manual) moves on to the next reveal step or slide by itself; `loop` starts again after the last slide. A shell up to 1.3.2 ignores both and waits for a click. |
| `assets?` | `Record<string,string>` | no | Shared blobs (raw SVG markup or `data:` URIs), referenced by key as `"asset:<key>"`. |
| `fonts?` | `Array<{ family, asset, weight?, style? }>` | no | Embedded `@font-face`s injected at boot; `asset` is a key into `assets` (a woff2 data URI). |
| `layouts?` | `Slide[]` | no | Slide-shaped templates (see [Layouts](#layouts)). Absent = the built-in starter layouts are offered. |
| `collab?` | `Collab` | no | Live-collaboration credentials + CRDT state (see [Collaboration fields](#collaboration-fields)). |
| `template?` | `boolean` | no | Template file: every open mints a fresh `docId` and drops `collab` (see [File modes](#file-modes)). |
| `readonly?` | `boolean` | no | Player file: boots straight into the presentation, no editor. |

### `Theme`

| Field | Type | Notes |
|---|---|---|
| `background` | `string` | Default slide/canvas background. |
| `color` | `string` | Default text color. |
| `accent` | `string` | Single accent color; also seeds derived chart palettes. |
| `fontFamily` | `string` | Default font stack. |
| `codeFontFamily?` | `string` | Font stack for code elements without their own `fontFamily`. Absent = `fontFamily`. New decks set a monospace stack. |
| `chartPalette?` | `string[]` | Ordered series colors for new charts. Absent = derived from `accent`. |
| `morphPathColor?` | `string` | Colour of the drawn morph paths (`morph.animatePath`). A plain CSS colour; anything else is ignored. Absent = blueprint blue (`#1D6FA5` on a light slide, `#38BDF8` on a dark one). |
| `morphExitColor?` | `string` | Colour of removed symbols and their frames in a drawn morph. Same rule. Absent = `#C2572D` light, `#FB923C` dark. |
| `table?` | `Partial<TableStyle>` | Defaults for newly inserted tables. Omitted properties use the standard table style; existing tables retain their own `style`. |
| `tokens?` | `DesignTokens` | Design tokens: `{ modes?: string[], mode?: string, set: { [name]: { type, values: { [mode]: value } } } }`, `type` one of `color`, `number` (any dimension), `fontSize`, `opacity` (0..1, shown as %), `fontFamily` (a CSS font stack), `shadow` (`{ x?, y?, blur, color }`). Values are keyed by mode (`'default'` when `modes` is absent); `mode` is the active one. An element binds a property to a token with `themeRefs[path] = '$name'` — the literal stays on the element, exactly as with palette slots, and editing a token or switching `mode` rewrites every bound literal. A literal changed by hand (in any shell) loses its binding and keeps its value. Names match `[A-Za-z][\w.-]*`, at most 64 characters. |

---

## `Slide`

| Field | Type | Required | Notes |
|---|---|---|---|
| `id` | `string` | yes | Stable slide id. Link + morph targets reference it. |
| `background` | `string` | yes | Slide background (CSS color). |
| `transition` | `TransitionKind` | yes | `none \| fade \| slide \| zoom \| morph`. `morph` tweens matched element ids from the previous slide. |
| `elements` | `SlideElement[]` | yes | **Array order = paint order (z).** First element is at the back. |
| `notes` | `string` | yes | Speaker notes (travel in the file; shown in speaker view). |
| `name?` | `string` | no | Friendly label for link pickers / state badges. |
| `stateOf?` | `string` | no | Marks this slide a hidden *state* variant of the slide with this id (see [Interactive states](#interactive-states)). |
| `autoAdvance?` | `number` | no | Seconds this slide (and each of its reveal steps) stays in an auto-advancing show, in place of `present.autoAdvance`; `0` = wait for a click. A state or a hidden slide takes no time from the deck, only one of its own. |
| `hover?` | `{ type, dim?, default? }` | no | Present-mode hover behaviour: `type: 'focus-group'` (dim elements outside the hovered group) or `'reveal'` (`showOnHover` set swap; `default` names the resting set). |
| `comments?` | `Comment[]` | no | Review threads. Editor-only — never rendered in present/print, but saved in the file. |

### `Comment`

`{ id, author, text, at (ISO) }` plus an optional anchor and thread:

- Anchor: `elementId?` (thread pinned to an element), or `x?`/`y?` (a point in
  slide coordinates), or neither/dangling (the whole slide).
- `resolved?: boolean`; `replies?: Array<{ id, author, text, at }>`.

`window.bento.comments()` returns the flat, typed-anchor list — the entry point
for tooling that processes flagged issues in a deck.

---

## Elements

Every element carries the common `ElementBase` fields, plus type-specific ones.

### `ElementBase` (shared by all)

| Field | Type | Notes |
|---|---|---|
| `id` | `string` | Identity. Shared ids across adjacent slides morph. |
| `x, y, w, h` | `number` | Frame in slide px (top-left origin). |
| `rotation` | `number` | Degrees, clockwise. |
| `opacity` | `number` | `0..1`. |
| `shadow?` | `ShadowSpec \| ShadowSpec[]` | Drop shadow(s): `{ x?, y?, blur, color }`. An array stacks (e.g. elevation + glow). Follows the element's alpha shape. |
| `fx?` | `Fx` | Presentation behaviour — runs in present mode only (see [`fx`](#fx-presentation-effects)). |
| `link?` | `string` | While presenting, clicking jumps to this slide id. |
| `group?` | `string` | Semantic group tag — hover focus + multi-element present behaviours target it. |
| `groupId?` | `string` | *Editor* grouping (select/move as one). Distinct from `group`. |
| `groupName?` | `string` | The group's name in the editor's layer list, carried by every member (a group is no object of its own). Display only; ungrouping or regrouping drops it. |
| `parentId?` | `string` | The auto-layout frame this element sits in (see [Frames](#frames-auto-layout)). Its `x/y/w/h` are still written in full. |
| `sizing?` | `{w?, h?: 'fixed'\|'fill', minW?, minH?}` | Inside a frame: `fill` takes the frame's free space on that axis. Absent = fixed. In a wrapping row or column a fill child counts as `minW`/`minH` (absent = 0) when the line breaks, then shares that line's free space with the line's other fill children. |
| `name?` | `string` | The author's name for the element in the editor's layer list. Display only — never a key; unset, the list names it by kind or by its text. |
| `keepAspectRatio?` | `boolean` | The padlock between W and H: a resize keeps the proportions, and typing W or H carries the other side. Any element: `true` = locked, absent = free. An image reads absent as locked (its long-standing default). Shift inverts it for one drag. An older shell ignores it on non-images (Shift still keeps the ratio there). |
| `alt?` | `string` | What a screen reader says for a non-text element: rendered as `role="img"` with this `aria-label`. Absent = decorative, as before. Text is read as its text. |
| `locked?` | `true` | *Editor only.* The canvas will not pick, drag or nudge it — a click passes through to what lies beneath, a marquee leaves it out. Still listed, and selectable, in Layers. Absent = unlocked. |
| `hidden?` | `true` | Not drawn anywhere: canvas, thumbnails, the show, print, the file preview. Listed (dimmed) in Layers so it can be shown again. **A shell that predates this key draws a hidden element** — it ignores the key; that is the price of keeping the format additive. |
| `fillHidden?` / `strokeHidden?` / `shadowHidden?` / `blurHidden?` | `true` | The inspector's eye on a single paint (Figma's): that fill, stroke, shadow or blur is not drawn, but its values stay on the element so a click brings it back. Paint stacks hide per layer (`fills[i].hidden`). An older shell draws the paint — nothing is lost, only shown. |
| `flipX?` / `flipY?` | `true` | The content is drawn mirrored across the box's vertical (`flipX`) or horizontal (`flipY`) centre line; the box itself is unchanged. **A shell that predates these keys draws the element unmirrored.** |
| `showOnHover?` | `string` | In-slide hover reveal: visible only while an element whose `group` equals this value is hovered (with `slide.hover.type='reveal'`). |
| `role?` | `string` | Layout role (`title`/`subtitle`/`body`/`kicker` by convention) — drives cross-layout content moves. Free-form. |
| `themeRefs?` | `Record<string, string>` | Where a literal came from, by property path (`fill`, `shadow.color`, `radius`): a palette slot (`accent1`, `accent1 -20%`) or a design token (`$name`, see `theme.tokens`). The literal always stays in place; the ref only lets the source re-derive it. A palette-linked colour keeps its own opacity when the slot changes; where that opacity differs from the slot's, the ref carries a trailing ` /a` (`tx2 +70% /a`), written by the editor itself. Shells before 1.3.0 cannot parse that form and so leave the translucent literal alone instead of re-deriving it opaque. |
| `component?` | `{ id, key, main?, over?, off?, sig? }` | Component membership (Penpot's main/copy model, no element type of its own). Elements sharing `id` form one component; the set with `main: true` is the main, every other set (one per `groupId`) is a copy. `key` pairs a copy element with its counterpart in the main. A copy re-derives every property from the main except identity (`id`, `groupId`, `name`, `groupName`, `morphId`), its position offset, and the keys listed in `over` — the properties edited on that copy by hand. `off` (`[dx, dy]`) is a copy's offset from its main, kept so a reopened file places it as the session that saved it did. `sig` is a short hash of the main a copy last followed: a main that no longer matches it has moved since (the copy follows), and a copy that differs from an unmoved main was edited by hand (an override) — read from the file, so every replica and every later session agree. A copy's `parentId` and `sizing` are its own (a copy's children sit in the copy's frame). A copy pasted into a deck without its main is detached (`component` dropped); a main pasted or duplicated into a deck that already has its main becomes a copy. An older shell sees ordinary grouped elements. |

The element `type` discriminant is one of: `text`, `shape`, `image`, `svg`,
`chart`, `table`, `media`.

### `text`

`type: "text"` — `html` (sanitized subset: inline `b/i/u/s/code/br/span` plus
blocks `p/div/h1/h2/ul/ol/li`; every tag is attribute-free, and a shell that
predates a tag unwraps it and keeps the words),
`fontSize`, `fontFamily`, `fontWeight`, `color`, `align` (`left|center|right`),
`valign` (`top|middle|bottom`), `lineHeight`. Optional `letterSpacing` (px) and
`placeholder` (a dimmed prompt shown while `html` is empty; hidden in
present/print).

A text element may draw its own box: `boxFill?` and `boxStroke?` (CSS colours),
`boxStrokeWidth?` (px, 0 to 1000), `boxRadius?` (px) and `boxPadding?` (px, 0 to
1000). Each is absent by default, and an absent one draws nothing. The border
needs both `boxStroke` and a width above 0. Border and padding lie inside
`w` × `h`, so the text wraps in what is left and the element's frame does not
move. All five take a `themeRefs` entry. A shell that predates them draws the
plain text at the edge of its frame and keeps the fields when it saves.

`morph?` (text holding a formula, and `code`): `{ duration?, animatePath?,
infinite? }`, how this element's symbols morph when the slide's transition is
`morph`. `duration` is seconds, 0.1 to 30 (absent = the deck's
`present.morphSeconds`; with that absent too, 0.65, or 1.6 with
`animatePath`); `animatePath` draws each moving symbol's path and frames what
was removed while presenting; `infinite` replays the morph while the slide
stays on screen. The input gate drops values out of range or of the wrong type, and a shell clamps `duration` on read. A shell
that predates `morph` plays an ordinary morph.

Text also resolves dynamic-field tokens at render time — `{{page}}`,
`{{pages}}`, `{{title}}`, `{{date}}`, `{{time}}` — with an optional zero-pad
width on page/pages (`{{page:2}}` → `06`). The model stores the raw token;
only the rendered output is resolved, so numbering re-flows when slides move.

### `shape`

`type: "shape"` — `shape: rect | ellipse | triangle | arrow | line | path`,
plus `fill`, `stroke`, `strokeWidth`, `radius` (rect corner). Options:

- `fillGradient?`: `{ angle, stops: [{ at: 0..1, color }] }` — linear gradient;
  when set it wins over `fill` (kept as the solid fallback). With
  `kind: 'radial'` (and optional `cx`, `cy`, `r`, fractions of the box,
  default 0.5) the stops run from the centre outward — an ellipse in a
  non-square box. A shell that predates `kind` draws the same stops linearly
  along `angle`. Text's `colorGradient` takes the same keys.
- `strokeStyle?`: `solid | dashed | dotted` (wins over legacy `strokeDash?`).
- `strokeDashes?`: `[dash, gap]` px — a custom pattern; wins over `strokeStyle`
  (which an older shell draws instead).
- `strokeAlign?`: `inside | center | outside` — where the stroke sits on the
  outline. Absent = as always: inside on `rect`, `ellipse` and `triangle`,
  centred on `arrow` and `path`. Open paths (lines) are always centred. An
  older shell draws the absent way.
- `radii?`: `[topLeft, topRight, bottomRight, bottomLeft]` — rect only, a radius
  per corner; wins over `radius`, which the editor keeps at the largest corner
  for older shells.
- `strokeGradient?`: a gradient along the stroke (same keys as `fillGradient`;
  on a **line**, along its one colour). Wins over `stroke` (a line's `fill`),
  which stays the solid an older shell draws. Painted across the shape's box,
  so a flat line shows it too.
- `fills?`: `[{ color, gradient?, hidden?, blend? }, …]` and `strokes?`:
  `[{ color, width, align?, dashes?, hidden?, gradient?, blend? }, …]` — fill
  and stroke STACKS, bottom first. Closed shapes and open paths take both; a
  **line** takes strokes only (its layers' colours mirror into `fill`, its
  colour). When set, the layers are what is drawn; fills paint under strokes,
  and a fill covers the shape's own outline whatever the strokes' positions
  (Figma's rule). An open path's or a line's tips ride the top visible stroke.
  `blend` is a CSS mix-blend-mode word (`multiply`, `screen`, `overlay`, …;
  absent = normal); the gate keeps only words from that closed list.
  `fill`/`fillGradient` and `stroke`/`strokeWidth`/`strokeAlign`/
  `strokeDashes`/`strokeGradient` stay in the element and MIRROR the top
  visible layer (`stacks.ts` derives them on every change), so an older shell
  draws the paint that matters most (an older shell knows no `blend` on a
  layer and draws one paint). A stack exists only with two or more layers; one
  layer folds back into the plain keys. Colour refs live per layer
  (`fills.1.color`, `fills.0.gradient.stops.2.color`, `strokes.0.color`,
  `strokes.1.gradient.stops.0.color`).
- **line** shapes take their color from `fill`, draw horizontally across the
  box (rotate for vertical), and accept tips `lineStart?`/`lineEnd?` =
  `none | arrow | dot | bar`.
- **path** shapes carry `d?` (SVG path data) authored in the `pathBox?`
  viewBox `[x, y, w, h]`.
- `bool?`: `{ op: union | subtract | intersect | exclude, shapes: ShapeElement[] }`
  — a **vector boolean**. The element is an ordinary `path` whose `d`/`pathBox`
  ARE the computed outline (contours wound by nesting depth, so the default
  nonzero fill draws the holes), and every reader draws that. `shapes` are the
  operands, bottom first, in slide coordinates as they stood when combined —
  kept only so an editor can change the operation or release them. A reader
  that ignores `bool` loses nothing but re-editing.

### `image`

`type: "image"` — `src` (a `data:` URI or `"asset:<key>"`), `fit`
(`contain|cover|fill`), `radius`. Embed images as `data:` URIs in `doc.assets`
and reference them to keep the file self-contained.

### `svg`

`type: "svg"` — `asset?` (key into `doc.assets` holding raw SVG markup;
preferred, dedupes) or `markup?` (inline SVG). `css?` is injected inside the
svg and scoped to it at render (hover/focus/animation styles stay contained).
Prefer composing native `shape`/`text`/`path` elements when they can morph;
use `svg` for static artwork/geography.

### `chart`

`type: "chart"` — `option` is a **pure-JSON, ECharts-*shaped*** option object
(the format is ECharts-compatible; the renderer is the in-house `charts-lite`
engine, not ECharts). Static SVG snapshots on the editor canvas / thumbnails /
print; a live interactive instance (tooltips, wheel-zoom, drag-pan) while
presenting.

- `preset?`: `bar | line | pie | scatter` — the panel's re-seed key.
- `source?`: `{ tableId }` — live binding; the chart's labels + series values
  track that table element (data only; styling/axes preserved).

**Chart rules that bite:**

- Bar/line series `data` must be **plain numbers**. `{value, itemStyle}` item
  objects coerce to `0`; only **pie** takes `{name, value}`.
- Color **by series**, not per bar — per-item bar colors are unsupported.
- Formatters are **template strings only** (`{b}`, `{c}`, `{d}`) — never
  functions (they can't serialize).
- **Dual y-axis**: `yAxis` may be an array of two `{type:"value"}` axes; a
  series selects one via `yAxisIndex: 0|1`. Give the second axis
  `axisLabel:{formatter:"{value}%"}` for a percentage scale.
- Unknown option keys degrade gracefully (ignored, never fatal).

### `table`

`type: "table"` — a real HTML `<table>` (table-layout fixed), rendered
identically on canvas/thumbnails/present/print.

- `columns`: `Array<{ w }>` — fractional column weights, normalised at render.
- `rows`: `Array<{ cells: TableCell[] }>` where `TableCell` = `{ html, align?,
  color?, bg?, bold? }` (`html` is the same sanitized inline subset as text).
- `header`: `boolean` — treat row 0 as a styled header.
- `style`: `TableStyle` = `{ headerBg, headerColor, zebra?, borderColor,
  borderWidth, cellPadX, cellPadY, fontSize, fontFamily?, color, radius }`.

Cohesion lives in `style`; cells carry only overrides. Morphs as a box —
cell *content* does not morph. Under live collaboration `rows` is a whole-value
LWW register (concurrent different-cell edits are last-writer-wins).

### `media`

`type: "media"` — `kind: video | audio`, `src` (a `data:` URI = embedded, an
external URL / relative path = referenced, or `"asset:<key>"`). Video also
takes `poster?` (`data:`/`asset:`/URL), `fit?` (`contain|cover|fill`),
`radius?`. Playback flags: `controls?`, `autoplay?`, `loop?`, `muted?`.

- **Autoplay fires only in present mode** (never on the canvas or in
  thumbnails), and browsers require `muted: true` for a video to autoplay — so
  `defaultMedia` mutes video by default.
- Embed only **short** clips. The editor warns above `MEDIA_EMBED_BUDGET`
  (8 MB) and offers a URL instead — a big data URI makes the file slow to open
  and save.

---

## `fx` (presentation effects)

All `fx` behaviour runs in **present mode only**.

| Field | Type | Meaning |
|---|---|---|
| `enter?` | `'fade-up' \| 'fade' \| 'fade-down' \| 'slide-left' \| 'slide-right' \| 'slide-up' \| 'slide-down'` | Entrance animation. `fade-*` nudge ~16px; `slide-*` sweep ~120px from an edge. Only runs on non-morph arrivals. |
| `order?` | `number` | Stagger step in the entrance sequence; **equal values enter together**. |
| `countUp?` | `boolean` | Animate numeric parts of the text from 0 to their final value. Not together with `typeWriter`. |
| `typeWriter?` | `boolean` | Text and code: the content types in a character at a time. On a morph, a text that starts the same keeps that part and types the rest. Where both are set, `typeWriter` runs and `countUp` does not. A shell up to 1.3.2 types code only. |
| `ambient?` | `'kenburns'` | Continuous ambient motion for full-bleed photos. |
| `ken?` | `{ dir?, scale?, duration? }` | Ken-burns tuning. `dir: 'drift'` (default) is an endless slow yoyo zoom; `'out'`/`'in'` play once per slide entry (`'out'` starts zoomed by `scale` and settles). `duration` in seconds. |
| `loop?` | dash-march or motion-path | Continuous loop (below). |

`loop` is one of:

- `{ type: 'dash-march', distance?, duration? }` — marching dashed strokes.
- `{ type: 'motion-path', path, duration, delay?, ease?, speeds? }` — the
  element travels an SVG path **relative to its rest position** (the first
  anchor is `0,0`). `ease` sets per-lap tempo; `speeds[]` gives per-anchor speed
  multipliers (`1` = normal, `<1` dwells, `>1` rushes; length matches the
  anchor count). Never combine a motion-path loop with an entrance tween.

---

## Interactive states

A slide with `stateOf: "<parent-id>"` is a hidden variant of its parent:

- Skipped by linear navigation. Reached only by element `link`s.
- While on a state, `ArrowLeft` returns to the parent, `ArrowRight` continues
  *past* it.
- If it shares element ids with its parent (or a sibling state) and the
  transition is `morph`, the matched elements glide between the two.

State slides live adjacent to their parent in `slides[]` and render nested in
the editor sidebar. A clickable trigger should be a padded transparent hit
rect, not the label text itself.

---

## Frames (auto layout)

A **frame** is an ordinary `rect` shape carrying `layout`; the elements whose
`parentId` names it are laid out inside it — Figma's auto layout, Penpot's
flex/grid.

| `layout` field | Type | Notes |
|---|---|---|
| `dir` | `'row'\|'col'\|'grid'` | Main axis, or a grid of equal cells. |
| `gap` | `number` | Between children (px). |
| `pad` | `[top, right, bottom, left]` | Padding inside the frame (px). |
| `justify?` | `'start'\|'center'\|'end'\|'space-between'` | Main axis. Default `start`. |
| `align?` | `'start'\|'center'\|'end'\|'stretch'` | Cross axis. Default `start`. |
| `cols?` | `number` | Grid columns. Default 2. |
| `clip?` | `boolean` | Children are clipped to the frame. |
| `hug?` | `boolean` | The frame sizes itself to its children. With `wrap`, it keeps its main-axis size and hugs across its lines. |
| `wrap?` | `boolean` | Row/column only: a child that would pass the frame's edge starts a new line, `gap` apart. Order reads line by line. |

**The layout is derived and written back.** `slides/src/layout.ts` computes
each child's `x/y/w/h` (and the frame's size when it hugs) and writes them into
the model, the way connectors are routed: never an undo step, and every replica
derives the same boxes. So a renderer, the morph, an export or a shell that
predates frames reads plain positioned elements and draws the same picture —
it only misses `clip`, and keeps the frame's last laid-out geometry when a
child is moved. Order along the main axis is the children's current position,
so dragging a child past a sibling reorders it. A `parentId` that names no frame
is dropped. `gap`, `cols` and each `pad` side can follow a number token
(`themeRefs['layout.gap'] = '$space.md'`, `layout.pad.0` …).

---

## Layouts

`doc.layouts` holds `Slide`-shaped templates (plus the built-ins in `model.ts`).
Instantiating a layout **keeps element ids** — slides born from the same layout
share ids, so their common chrome morphs across transitions and stays traceable
for a re-apply merge.

Applying a layout to an existing slide matches donors first by id, then by
`role` (same element type required); the layout supplies frame + typography
while content (text `html`, `link`) rides along. Layout-owned leftovers are
dropped unless they are text someone actually wrote; user extras survive on top.

---

## Collaboration fields

`doc.collab` is optional and additive; a file with no `collab` opens as a
standalone document forever. Full design and threat model:
[collab-design.md](collab-design.md).

| Field | Type | Notes |
|---|---|---|
| `room` | `string` | Relay WebSocket URL. Room id is **random** — never derived from `docId`. Signed-scheme rooms start `w`; legacy rooms start `r`. |
| `key` | `string` | base64url AES-GCM room key — the **read** capability. Travels in every copy. |
| `on?` | `boolean` | Gates auto-join. `false` in a new document until someone shares it. Absent = `true` (v0.8.0 files only carried `collab` while actively shared). Files from before 2026-12 carry `true` whether or not anyone shared them. |
| `shared?` | `false` | Present, and `false`, from creation until someone shares the document; then removed. With `on: false` it means *never shared*. `on: false` without it means sharing was stopped. |
| `sync?` | `SyncStateJSON` | CRDT state (registers / liveness / text) stamped at save, on documents that are shared or were never shared (not on one whose sharing was stopped; bento/talk only on shared ones). Lets an offline-edited copy rejoin as a true fork and merge two-way. Never transmitted as ops. |
| `writerPub?` | `string` | ECDSA P-256 public key (raw SPKI, base64url) — the **write** capability's public half. Travels in every copy; the relay verifies authorship against it. |
| `writerPriv?` | `string` | ECDSA private key (PKCS#8, base64url). Travels **only** in writer copies. A read-only copy is a writer copy with this stripped. |
| `role?` | `'writer' \| 'reader'` | `'reader'` = a live viewer: receives updates, never sends. |

Possession of a copy is the capability; **"Rotate keys" re-mints them to cut
old copies off** (and upgrades a legacy `r`-room to an enforced `w`-room).

---

## File modes

| Mode | Set by | Behaviour |
|---|---|---|
| **Editable deck** | (default) | Boots the editor; saves rewrite the file in place. |
| **Template** | `template: true` | Every open mints a fresh `docId` and drops `collab` (`parseDoc` strips the flag) — each opener gets an independent deck. The template file itself never changes. |
| **Player / presentation package** | `readonly: true` | Boots straight into the presentation; never shows the editor. Collab is stripped from the saved copy. |
| **Read-only live viewer** | `collab.role: 'reader'` (`writerPriv` stripped) | Boots the editor locked; receives live updates but the relay drops any write. |

Encryption is orthogonal: the `#bento-doc` block may hold a `bento/enc`
envelope (PBKDF2-SHA-256 + AES-GCM over the doc JSON) instead of plaintext
document JSON — boot shows a password gate. The envelope is still plaintext
JSON in the block, so the splice contract holds.

---

## Format invariants (do not break)

1. `format: "bento/slides"` plus **additive, optional** fields — old files open
   in newer shells; unknown fields survive parse → serialize.
2. Element **ids are identity** — morph, states, and links all key off them.
   Generators must emit deterministic ids.
3. The data-block JSON stays `<`-escaped; text HTML and chart options stay pure
   data (no functions, sanitized HTML) — a document can never smuggle code.
4. Asset references are `asset:` keys into `doc.assets`; a self-contained file
   fetches nothing external at view time.
5. Motion paths are stored **relative** to the element's rest position; the
   first path anchor is that position by definition.
6. Every document carries a stable `docId` — never derive it from content,
   never regenerate it on save.

## Minimal valid document

```json
{
  "format": "bento/slides",
  "version": 1,
  "title": "My deck",
  "size": { "width": 1280, "height": 720 },
  "theme": {
    "background": "#101418", "color": "#F2F0EA",
    "accent": "#FF9E8A", "fontFamily": "system-ui, sans-serif"
  },
  "slides": [
    {
      "id": "s1", "background": "#101418", "transition": "none",
      "notes": "speaker notes here",
      "elements": [
        {
          "id": "t1", "type": "text",
          "x": 96, "y": 260, "w": 1088, "h": 160,
          "rotation": 0, "opacity": 1,
          "html": "Hello from a tool.",
          "fontSize": 88, "fontFamily": "system-ui, sans-serif",
          "fontWeight": 800, "color": "#F2F0EA",
          "align": "left", "valign": "top", "lineHeight": 1.1
        }
      ]
    }
  ],
  "modified": "2026-07-19T00:00:00.000Z"
}
```

`docId` is omitted above for brevity — `parseDoc` mints one on load. When a
tool *creates* a document from scratch, generate a fresh uuid for `docId`.
