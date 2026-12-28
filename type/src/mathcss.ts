// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
//
// The typesetting rules for formulas, as a STRING, so print can carry them.
//
// The editor gets these from styles.css (the "Mathematics" section); the print
// document is a separate HTML string with its own <style>, and it had NONE of
// them. So on paper a formula was set with the paragraph's 1.62 line-height
// instead of the line-height:1 the layout engine assumes (math.ts), every line
// holding an inline formula came out ~3px taller than the editor measured it,
// and every line after it printed lower than where pagination put it — the one
// drift print.ts exists to prevent. With enough formulas a line falls onto the
// next sheet.
//
// THIS IS A COPY of that styles.css section, comments stripped, and it must
// stay one: scripts/test-type-print-geometry.ts compares the two rule for rule
// and fails on any difference. Edit styles.css first, then mirror it here.
// (Not imported from the CSS file because print.ts also runs in node rigs,
// which cannot import a stylesheet.)
//
// `.t-paper ` scopes two rules to the editor's paper; print drops the
// prefix (its body IS the paper) — see printMathCss.

export const MATH_CSS = `
.t-math {
  display: inline-block;
  line-height: 1;
  white-space: nowrap;
  hyphens: none; -webkit-hyphens: none;
  text-indent: 0;
  font-family: "STIX Two Math", "Cambria Math", "Latin Modern Math",
               "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  font-style: normal; font-weight: normal;
}
.t-paper .t-math { text-align: start; }
.t-math .t-mi { font-style: italic; }
.t-math .t-mb { font-weight: 700; }
.t-math .t-mbi { font-weight: 700; font-style: italic; }
.t-math .t-msf { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; }
.t-math .t-mtt { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; }
.t-math .t-mop { font-style: normal; }
.t-math .t-mbig { display: inline-block; }
.t-math .t-mtext {
  font-family: "Iowan Old Style", "Palatino Linotype", Palatino, Georgia, serif;
  white-space: pre-wrap;
}
.t-math .t-msp { display: inline-block; }
.t-math .t-mfrac { display: inline-block; text-align: center; }
.t-math .t-mnum, .t-math .t-mden { display: block; }
.t-math .t-mnum { border-bottom: 0 solid currentColor; }
.t-math .t-mss { display: inline-block; text-align: start; }
.t-math .t-mss > .t-msup, .t-math .t-mss > .t-msub { display: block; }
.t-math .t-mside { display: inline-block; }
.t-math .t-mlim { display: inline-block; text-align: center; }
.t-math .t-mlim > span { display: block; }
.t-math .t-msurd {
  display: inline-block; width: .58em; overflow: visible;
  fill: none; stroke: currentColor; stroke-width: .055em;
  stroke-linecap: round; stroke-linejoin: miter;
}
.t-math .t-mrad { display: inline-block; border-top: 0 solid currentColor; }
.t-math .t-mroot { display: inline-block; margin-inline-end: -.32em; }
.t-math .t-mbar { display: inline-block; }
.t-math .t-mbar.t-over { border-top: 0 solid currentColor; }
.t-math .t-mbar.t-under { border-bottom: 0 solid currentColor; }
.t-math .t-macc { position: relative; display: inline-block; }
.t-math .t-maccm {
  position: absolute; inset-inline: 0; text-align: center;
  line-height: 1; pointer-events: none;
}
.t-math .t-mmatrix { display: inline-table; border-collapse: collapse; }
.t-math .t-mrow2 { display: table-row; }
.t-math .t-mcell {
  display: table-cell; padding: var(--t-mpad, .16em) .3em; text-align: center;
}
.t-math .t-mmatrix.t-mleft .t-mcell { text-align: start; padding-inline-end: .7em; }
.t-math .t-mmatrix.t-mleft .t-mcell:last-child { padding-inline-end: .3em; }
.t-math .t-mdelim { display: inline-block; transform-origin: 50% .5em; }
.t-math.t-math-display { display: block; text-align: center; }
.t-paper [data-kind="math"] {
  margin: 16px 0; text-align: center; text-indent: 0;
  hyphens: none; -webkit-hyphens: none; font-size: 1.06em;
}
.t-math .t-merr {
  color: var(--bad); font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
  font-size: .86em; font-style: normal;
}
.t-math-bad { text-decoration: underline dotted var(--bad); text-underline-offset: 4px; }
`;

/** The same rules, scoped for the print document, whose body is the paper. */
export const printMathCss = (): string => MATH_CSS.replaceAll(".t-paper ", "");
