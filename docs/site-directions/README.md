# Three directions for the new bento.page

Drafts to choose from, not the site. Each one is the opening screen and the
first long scroll scene, for a laptop and for a phone. Nothing here is
published and nothing else in the repository uses it.

## Look at them

Open one of these files in a browser, straight from the disk:

- `1-one-file.html`
- `2-the-box.html`
- `3-the-slash.html`

Scroll slowly. "Try bento/slides" loads the released app from bento.page and
opens the deck from the pictures in it; that is the only request any of the
pages makes to another place, and it needs a connection. Links in the bar are
placeholders. Still pictures are in `shots/`.

## What they share

Everything inside a window is the real app of this repository, with real
documents in it: a deck, a notebook and a workbook of an invented night train
company, Vesper, with one set of numbers for all three. The deck is in
`deck.js`; it opens in the app without a warning. The landscape is painted by
`source/dawn.html`, so there is no licence to clear.

bento/slides is called "out now", bento/spaces and bento/dash are called
"coming next".

| | idea | first line |
|---|---|---|
| 1 | The film follows one file: it presents, you stop, and you are back in the editor. A notebook and a workbook work the same way. The page stands in the same landscape as the slide, and the lights come on after the show. | An office suite, one file at a time. |
| 2 | The logo is a box with three compartments. Here it is full size and holds the three apps. Only its two dividing lines move; at the end it closes into the logo again. | Presentations, notes and numbers. One file each. |
| 3 | One edge of light. Left of it the app, right of it the same thing as the file stores it. It can be dragged. | An office suite in plain files. |

## Where ours is weaker than the best product sites

- **Linear, Apple:** they redraw their interface for the page, so that every
  word in a picture can be read. Ours shows whole windows at reduced size, and
  the small words in the side panels cannot be read.
- **Apple, Things:** their product is the only thing on stage. In 1 the slide
  of the invented company fills the screen for one scene.
- **Notion, Stripe:** they say who else uses it. We have nobody to name, and no
  name of a maker either: the repository says "The Bento authors".
- **Craft, Framer:** their pages were tuned on real devices. Ours were looked at
  in one browser engine only.
- 1 uses a picture that is well made but of a familiar kind; 2 has the idea
  that belongs to bento alone, but its closed compartments are quieter than a
  tile that was designed for its size; 3 shows code to people who came for an
  office suite.

## What was checked

At sixteen sizes from 360 to 2560 pixels wide in Chromium: no word of the page
is cut or covered, except where a scene runs on below the first screen. Text contrast
of the pages' own words is at least 4.5 to 1. With reduced motion the scenes are
stills; without JavaScript each page is its first screen and one picture.
Nothing shifts while loading.

Not checked: Safari, Firefox, a real phone, a screen reader, the frame rate on
real hardware.

## Rebuild

`sh source/build.sh`, about a minute and a half. It needs the built apps
(`npm run build:single` in `slides`, `dash` and `spaces`), Playwright's
Chromium, and Python with Pillow. Change the pages in `source/page-*.py`; the
three HTML files are written by them.

Fonts: Fraunces, Instrument Sans and Fragment Mono, all under the SIL Open Font
License (`fonts/OFL.txt`).
