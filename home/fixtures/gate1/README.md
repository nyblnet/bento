# home/fixtures/gate1 — gate 1: is this runtime a genuine release?

Every host that offers bento/connect identity must first decide whether a
file's runtime is one of Bento's genuine releases. Several hosts implement that
in their own languages: the extension and the hosted runtime in JavaScript,
iOS in Swift, Android in Kotlin, desktop in Rust. **This corpus holds them
together.** `kernel/src/gate1.ts` is the reference. Every row here declares its
expected verdict, and every host's verifier must reach it.

The verdicts are the RULES (security §13–§18, §36, and the 2026-10-21 grammar
ruling). They aren't derived from the reference: the generator
(`scripts/gen-gate1-corpus.ts`) refuses to write the corpus if the reference
disagrees with any declared verdict.

| host | rig |
|---|---|
| reference (JS, kernel/src/gate1.ts) | `node scripts/test-gate1.ts` |
| `home/ios` (Swift) | `node scripts/test-home-gate1.mjs` (corpus, a differential fuzz against this reference, and a WebKit oracle); `node scripts/test-home-gate1-host.mjs` (in the app, on a simulator) |
| `home/android` (Kotlin) | `./gradlew testDebugUnitTest` in home/android (`Gate1Test`), plus `node scripts/test-home-android-gate1-oracle.mjs` with an emulator (the oracle in Android WebView) |
| `home/desktop` (Rust) | `cargo test` in `home/desktop/gate1` |

## The files

- `history.json`: the signed release history of a synthetic app, `bento-test`,
  in the same envelope as the real one (`{ payload, sig }`, ECDSA P-256 SHA-256,
  IEEE P1363 r‖s, base64). It's signed with a **throwaway test key**, whose
  public half is `test-public-key.json`. Verify it exactly as you verify the
  real history with the release key. The signature is random, so regenerating
  changes it, but no verdict.
- `served/*.html`: files for the **served path** (`verifyServed`).
- `strict/*.html` and `strict-expected.json`: the **file:// fallback**
  (`verifyStrict`).
- `real/slides-1.2.10/`: a **frozen real release**. These are bento.page's slides
  1.2.10 shell, its signed history, and the release public key that
  `kernel/src/update.ts` embeds. They were copied once, are never regenerated,
  and are real bytes, so CI needs no download. The app id is `bento-slides`, not
  the directory's `slides`. The shell's document block is empty: a published
  shell is a fresh shell.
- `expected.json`: the answer key, with six sections: `served`, `ambiguous`,
  `strict`, `history`, `histories` (where each history and its key live) and
  `held`.

### Held histories (`verifyServedHeld`)

A fresh shell, as New writes it and as a release publishes it, has an empty
document block. Nothing in the file says which app it is. So a host judges a
served file against **every** history it holds: exactly one app's history must
match, and the verdict names that app. None, or more than one, is UNKNOWN.

Never choose the history from a name read out of the file, or from a directory
name: the real app id is `bento-slides`, its directory is `slides`, and the
synthetic `bento-test` hid that difference until a real history was measured.
Each `held` row lists the histories (by their key in `histories`) in the order
the host holds them.

The rig also checks that the synthetic history has the real one's exact shape:
the same fields at every level, the same format versions, and the
`bento-<app>` form. So the synthetic rows can't drift from what is actually
published.

The releases in the history:
- **1.0.0 and 1.1.0** share a runtime and differ in their loader;
- **1.2.0** has its own runtime;
- **0.9.0** is from before previews, so it saves no remover.

### The security floor (`floor/`, NOT part of this corpus)

`floor/cases.json` holds the rows for `unsafe` marks in a history (a release
marked as having a known security problem, and the release that fixes it):
the grammar, anti-rollback of marks, and the mark a genuine verdict carries.
They apply to the synthetic history above and are read by
`scripts/test-gate1.ts` only. They are kept out of `expected.json` on purpose:
the native ports don't implement the floor yet, and must port these rows
before they offer identity.

## Encodings, per field (never compare across them)

| field | encoding |
|---|---|
| `pins.blocks.*` (`bento-rt`, `bento-rt-css`, `loader`, `remover`) | sha256 **HEX**, lowercase, of the block's TEXT (UTF-8) |
| `pins.scriptSrc[]` | `'sha256-'` + **BASE64** (standard, padded) of the same text: the CSP form |
| history entry `sha256` | sha256 **HEX** of the release's whole shell FILE (bytes) |
| `remover` | `null` for a release from before previews |

A block's TEXT is everything between its open tag's `>` and the first `</script`
or `</style`, in ANY case, as the HTML tokenizer ends it.

Two parsing rules the reference got wrong once, so state them exactly:
- **Read attributes as a browser does.** Names are separated by whitespace (tab,
  LF, FF, CR, space) OR by `/`. A quoted value ends an attribute even with no
  separator after it. A leading `=` is part of a name. Names fold ASCII-only,
  and the FIRST of duplicate names wins. A `<script>` tag with a duplicate
  attribute or a `/` is refused outright, because Bento writes neither.
- **Walk tags in document order, never search.** One walk, tag by tag, as the
  tokenizer meets them, feeds both the block list and the markup rules. A tag
  name runs to whitespace, `/` or `>`, so `<meta<style>` is ONE tag, and any
  name outside `[a-z][a-z0-9-]*` is refused. `script`, `style`, `textarea` and
  `title` hold text up to their real end tag: `</name` followed by whitespace,
  `/` or `>`. (`</stylex>` inside a `<style>` is text, not its end, and is
  refused anyway as markup: see rule 3.) `<!-->` and `<!--->` are whole comments; any other comment ends at
  `-->` or `--!>`, whichever comes first; `</>` is ignored.
- **Read END tags like start tags.** The tokenizer parses attributes in end tags,
  quoted values included, so `</p a="><b c='">` ends at its second `>`.
  Skipping to the first `>` hides the script after it. An end tag carrying any
  attribute, or an odd name, is refused, because Bento writes neither.
- **Offsets for splicing.** Each block carries `tagStart` (its start tag's `<`)
  and `end` (just past its end tag's `>`), from the same walk. A host that
  replaces an element splices `html.slice(tagStart, end)` and never finds a
  boundary itself.
- **Fold case in ASCII only, never with a length-changing fold.** `toLowerCase()`
  turns `İ` into two UTF-16 units. Searching a folded copy while slicing the
  original then drifts: a genuine Turkish document reads as unknown, and a run
  of `İ` before a `<style>` hides a later script.
- **Character references, where a value is judged.** A browser decodes them in
  attribute values before it compares. A `<meta>` whose `http-equiv` carries
  any `&` is refused (`&#114;efresh` IS a refresh; Bento writes no `&` there).
  An `id` is compared with its NUMERIC references decoded: `&#` and decimal
  digits, or `&#x`/`&#X` and hex digits, the `;` optional; zero, a surrogate or
  past U+10FFFF is U+FFFD. Named references stay as written: of the spec's
  2,231, only `&fjlig;` decodes to ASCII letters ("fj"), and no unique id holds
  "fj", so none can make one.

## The served path: the rules

A file is a release's only if ONE history entry matches EVERY block:
1. **Exactly one block per id:** `bento-rt`, `bento-rt-css`, each hash equal to
   its pin. And exactly one ELEMENT of any kind in the whole file carries each
   of those ids, or `bento-doc`, compared decoded as above (`getElementById`
   matches any element by its decoded id).
2. **The grammar.** A `<script>` is inert ONLY if its `type` is exactly one of
   `application/bento+json`, `application/bento+lang`, `bento/deflate-b64`,
   `bento/deflate-b86` or `bento/lzma-b91`. The match is case-sensitive, and the script must have no
   `src`. EVERY other script is executable, and each must be exactly the pinned
   loader or remover by hash. That includes no type, any JavaScript type,
   `module` in any case, an unknown type, and any `src=`.
3. **No foreign markup**, anywhere outside a script or style element's own text:
   - `<iframe>`, `<object>`, `<embed>`, `<base>`;
   - `<xmp>`, `<noembed>`, `<noframes>`, `<noscript>`, `<plaintext>`: a
     browser reads their content as text, so a `<!--` in them starts no
     comment;
   - a `<!` that is neither a comment nor the doctype (`<![CDATA[` ends at
     `]]>` inside `<svg>`, at the first `>` elsewhere);
   - a `<meta http-equiv>` refresh or CSP;
   - any `on*=` attribute;
   - a `<form>`, and any `ping=` attribute;
   - an svg `<use>`, `<image>` or `<feImage>` whose `href` or `xlink:href` is not
     `#…` or a `data:` URL (read as a browser reads a URL attribute: a raw NUL is
     U+FFFD, which is never trimmed; numeric references decoded; C0 controls and
     spaces trimmed; the scheme case-insensitive);
   - a `<link>`, unless its `rel` is `icon` (ASCII whitespace trimmed,
     case-insensitive) and its `href` is a `data:` URL (the favicon slides writes);
     (These four are shapes Bento never writes. Gate 1 is not a beacon ban: `<img>`,
     media, CSS `url()` and the like pass and fetch, under the host's CSP.)
   - a comment holding `<script`;
   - a `<style>`, `<title>` or `<textarea>` holding `<` before an ASCII
     letter, `!`, `/` or `?`, wherever it sits. Inside `<svg>` or `<math>`
     these three hold tags, not text (`<title>` is an HTML integration point,
     `<img>` and `<iframe>` break out of `<style>`), and a token walk can't
     tell which context it is in. A `<` before anything else is text
     everywhere and is allowed;
   - a data block containing `<`. Bento's never do: the JSON is escaped and the
     b64/b86 alphabets exclude it.
   - a raw U+0000 ANYWHERE in the file, blocks included. Bento writes none (its
     JSON escapes control characters as `\u0000`, six ordinary characters), and
     every tag a UTF-16 misreading of a file could hide carries one. A host that
     reads bytes must still require exact UTF-8 first: this rule is defence in
     depth beside that, not instead of it.
4. **No match, a partial match, or two matching entries:** UNKNOWN.

The verdict comes with the CSP to serve the file under (`hostPolicy`):
`script-src` is the two pins plus `blob:`, styles are `'unsafe-inline'`, and
everything else is closed. UNKNOWN never borrows a release's CSP.

The scanner-split rows are the ones scanners have been seen to read
differently:
- uppercase `SCRIPT`;
- `type="Module"`;
- a NUL in an attribute name;
- unquoted and single-quoted attributes;
- `</script >`;
- tabs and newlines inside a tag;
- a script inside a comment, `<textarea>`, `<title>` or `<style>`;
- foreign content: `<svg><title><iframe>`, `<svg><style><img onerror>`,
  `<math><textarea><img>`, and `<!`, `</`, `<?` in those elements;
- glued tags (`<meta<style>`), empty comments, and false end tags (`</stylex>`);
- attributes, quoted `>` included, on an end tag.

Your scanner must agree on every one of them.

## The strict path (file://)

`strict-expected.json` holds a genuine save's SKELETON: the whole file with
three spans collapsed to placeholders, each type-checked first:
- the doc block: its exact opening tag, no `<` in its body;
- the preview: no script, no `on*` and no `javascript:` in its markup, then
  exactly the release's remover;
- the `<title>`.

A file passes only if, collapsed the same way, it equals the skeleton **byte
for byte over the whole string, bound at both ends**. That final compare is
load-bearing: it's what catches security's adversarial rows (trailing or
leading bytes, CRLF, `<\tscript>`, uppercase preview scripts).

Both genuine saves pass, and all 16 tamper rows refuse. A file:// result is
never grounds for identity calls (security §16): only a host that serves the
bytes it verified may expose identity.

## The browser oracle

`scripts/test-gate1-oracle.mjs` asks a browser, the ground truth for "what runs".
A differential fuzz between the reference and a port can't see a bug they share,
and two such bugs were found in the reference: `/` as an attribute separator, and
a case fold that changed the string's length.

The oracle varies genuine files the ways scanners disagree. It loads every
variant gate1 calls GENUINE with no CSP, in BOTH Chromium and WebKit
(`ORACLE_ENGINES`), and fails unless exactly the loader and the remover ran. One
engine isn't enough: a Chromium-only run missed a bypass that a WebKit run found.

Each failure is written to `oracle-failures/` with that release's unsigned
`history.json`. Every file there is expected UNKNOWN against it. A port can run
the folder as is; then promote the case into the generator as a declared row. A
port that lifts the variant generator should take the text between the
`// --- a synthetic release` and `// --- the browsers` markers.

## Changing the rules

Change `kernel/src/gate1.ts` and the declared rows in
`scripts/gen-gate1-corpus.ts`, regenerate, then re-run every host's rig. A host
that can't match the corpus is the one that's wrong.
