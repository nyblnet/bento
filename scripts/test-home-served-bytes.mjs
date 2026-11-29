#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
/**
 * Gate 1 over BYTES on the native hosts that serve bytes (iOS, Android): only
 * exact UTF-8 with no byte-order mark reaches the gate. The host serves the
 * bytes with `charset=utf-8`, and a browser honours a BOM over that header, so
 * a lenient decode would judge one document while the WebView runs another.
 * Desktop (`from_utf8`) and home/web (a fatal decoder) already refuse; webext
 * serves a string, so nothing is decoded twice.
 *
 *   node scripts/test-home-served-bytes.mjs
 *
 * Every row wraps the frozen real slides 1.2.10 shell and is judged against its
 * real signed history under the real release key.
 *
 * - WebKit (a real WKWebView, served as iOS serves: custom scheme, charset=utf-8):
 *   the UTF-16 rows ARE read as UTF-16 and getElementById names the decoy. This
 *   is the control that the rows are live; Playwright's WebKit ignores the
 *   header charset and cannot stand in.
 * - iOS (ServedBytes.swift, compiled with Gate1.swift): the plain shell is
 *   genuine; each refusal row is genuine on the LENIENT reading and unknown on
 *   the host's. Two in-rig mutants (each guard removed) must turn a row red.
 * - Source pins: EditorViewController.gate goes through ServedBytes, and
 *   Android's ReleaseHistory.verdict through judge/exactText with a reporting
 *   decoder (Kotlin's own rows are ServedBytesTest; this machine has no JDK).
 *   Each pin has a mutant that must turn it red.
 *
 * Needs an Apple toolchain for the Swift and WebKit rows; the source pins run anywhere.
 */
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const REAL = join(ROOT, 'home/fixtures/gate1/real/slides-1.2.10')
const IOS_VC = join(ROOT, 'home/ios/EditorViewController.swift')
const IOS_SB = join(ROOT, 'home/ios/ServedBytes.swift')
const KT = join(ROOT, 'home/android/app/src/main/java/page/bento/home/ReleaseHistory.kt')

let checks = 0, failures = 0
const ok = (c, m) => { checks++; if (!c) failures++; console.log(`  ${c ? 'ok  ' : 'FAIL'}  ${m}`); return c }

// ---- the cases (bytes) ----
const shell = readFileSync(join(REAL, 'Bento_Slides.bento.html'))
const decoy = '<!DOCTYPE html><div id="bento-rt">DECOY</div><div id="bento-rt-css">DECOY</div>'
const even = (b) => (b.length % 2 ? Buffer.concat([b, Buffer.from(' ')]) : b)
const be = (s) => { const b = Buffer.from(s, 'utf16le'); for (let i = 0; i < b.length; i += 2) [b[i], b[i + 1]] = [b[i + 1], b[i]]; return b }
const CASES = {
  plain: shell,
  'utf16le-bom': Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(decoy, 'utf16le'), even(shell)]),
  'utf16be-bom': Buffer.concat([Buffer.from([0xfe, 0xff]), be(decoy), even(shell)]),
  'utf8-bom': Buffer.concat([Buffer.from([0xef, 0xbb, 0xbf]), shell]),
  // an overlong "<" after the shell: a lenient decode makes it U+FFFD
  overlong: Buffer.concat([shell, Buffer.from([0xc0, 0xbc])]),
}
const REFUSED = ['utf16le-bom', 'utf16be-bom', 'utf8-bom', 'overlong']

// ---- source pins (run anywhere) ----
/** the body of the first `{ ... }` after `head` (brace-matched) */
function body(src, head) {
  const at = src.indexOf(head)
  if (at < 0) return null
  let i = src.indexOf('{', at), d = 0
  if (i < 0) return null
  const start = i
  for (; i < src.length; i++) { if (src[i] === '{') d++; else if (src[i] === '}' && --d === 0) return src.slice(start, i + 1) }
  return null
}
/** a Kotlin `fun ... =` expression body up to the next blank line */
function exprBody(src, head) {
  const at = src.indexOf(head)
  if (at < 0) return null
  const end = src.indexOf('\n\n', at)
  return src.slice(at, end < 0 ? undefined : end)
}
function pins(vc, kt) {
  const out = []
  const g = body(vc, 'static func gate(_ html: Data) -> Gate1.Served')
  out.push(['ios: EditorViewController.gate goes through ServedBytes.judge, and decodes nothing itself',
    !!g && /ServedBytes\.judge\(html, held: ReleaseHistory\.held\(\)\)/.test(g) && !/String\(decoding|String\(data|Gate1\.verifyServedHeld/.test(g)])
  out.push(['ios: the served bytes are judged by EditorViewController.gate (the load path calls it)', /gate = Self\.gate\(document\.html\)/.test(vc)])
  const verdict = exprBody(kt, 'fun verdict(c: Context, bytes: ByteArray)')
  out.push(['android: ReleaseHistory.verdict goes through judge(bytes, held), and decodes nothing itself',
    !!verdict && /judge\(bytes, /.test(verdict) && !/String\(|toString\(|verifyServedHeld/.test(verdict)])
  const judge = body(kt, 'internal fun judge(bytes: ByteArray, held: List<Gate1.History>)')
  out.push(['android: judge decodes with exactText before the gate, and hands the gate only that text',
    !!judge && /val text = exactText\(bytes\) \?: return Gate1\.Verdict\.Unknown\(/.test(judge) && /verifyServedHeld\(text, held\)/.test(judge) &&
    judge.indexOf('exactText(') < judge.indexOf('verifyServedHeld(') && !/String\(bytes/.test(judge)])
  const ex = body(kt, 'internal fun exactText(bytes: ByteArray): String?')
  out.push(['android: exactText refuses a UTF-8 BOM by its bytes',
    !!ex && /bytes\[0\] == 0xEF\.toByte\(\) && bytes\[1\] == 0xBB\.toByte\(\) && bytes\[2\] == 0xBF\.toByte\(\)\) return null/.test(ex)])
  out.push(['android: exactText uses a REPORTING decoder (malformed and unmappable input throw, never replaced)',
    !!ex && /onMalformedInput\(CodingErrorAction\.REPORT\)/.test(ex) && /onUnmappableCharacter\(CodingErrorAction\.REPORT\)/.test(ex) &&
    /catch \(e: CharacterCodingException\) \{ null \}/.test(ex) && !/REPLACE|IGNORE|String\(bytes/.test(ex)])
  return out
}
const vcSrc = readFileSync(IOS_VC, 'utf8'), ktSrc = readFileSync(KT, 'utf8')
console.log('source pins')
for (const [m, c] of pins(vcSrc, ktSrc)) ok(c, m)

console.log('source-pin mutants: each must turn its pin red')
const PIN_MUTANTS = [
  { name: 'ios gate decodes lossy again', file: 'vc', pin: 0, from: 'ServedBytes.judge(html, held: ReleaseHistory.held())',
    to: 'Gate1.verifyServedHeld(Gate1.u(String(decoding: html, as: UTF8.self)), ReleaseHistory.held()).verdict' },
  { name: 'android verdict decodes lossy again', file: 'kt', pin: 2, from: 'judge(bytes, Releases.APPS.mapNotNull { held(c, it) })',
    to: 'Gate1.verifyServedHeld(String(bytes, Charsets.UTF_8), Releases.APPS.mapNotNull { held(c, it) })' },
  { name: 'android judge skips exactText', file: 'kt', pin: 3, from: 'return Gate1.verifyServedHeld(text, held)',
    to: 'return Gate1.verifyServedHeld(String(bytes, Charsets.UTF_8), held)' },
  { name: 'android exactText keeps a UTF-8 BOM', file: 'kt', pin: 4,
    from: 'if (bytes.size >= 3 && bytes[0] == 0xEF.toByte() && bytes[1] == 0xBB.toByte() && bytes[2] == 0xBF.toByte()) return null\n', to: '' },
  { name: 'android exactText replaces malformed input', file: 'kt', pin: 5, from: '.onMalformedInput(CodingErrorAction.REPORT)', to: '.onMalformedInput(CodingErrorAction.REPLACE)' },
]
for (const m of PIN_MUTANTS) {
  const src = m.file === 'vc' ? vcSrc : ktSrc
  if (src.split(m.from).length !== 2) { ok(false, `${m.name}: NOT APPLIED (its text is not in the source exactly once)`); continue }
  const mut = src.replace(m.from, m.to)
  const p = m.file === 'vc' ? pins(mut, ktSrc) : pins(vcSrc, mut)
  ok(!p[m.pin][1], `${m.name}: killed by "${p[m.pin][0]}"`)
}

// ---- Apple toolchain rows ----
let apple = true
try { execFileSync('xcrun', ['--find', 'swiftc'], { stdio: 'pipe' }) } catch { apple = false }
if (!apple) {
  console.log('\nhome served bytes: SKIPPED — the Swift and WebKit rows need an Apple toolchain (CryptoKit, WebKit); the source pins above ran.')
  console.log(`\n${checks - failures}/${checks} checks passed`)
  process.exit(failures ? 1 : 0)
}

const dir = mkdtempSync(join(tmpdir(), 'bento-servedbytes-'))
const files = Object.fromEntries(Object.entries(CASES).map(([k, b]) => { const p = join(dir, `${k}.html`); writeFileSync(p, b); return [k, p] }))

const WK = String.raw`
import AppKit
import WebKit
// served as the iOS host serves: custom scheme, Content-Type text/html; charset=utf-8
final class L: NSObject, WKURLSchemeHandler, WKNavigationDelegate {
    var files: [String] = []; var i = 0; var web: WKWebView!
    func start() {
        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(self, forURLScheme: "bento-rig")
        web = WKWebView(frame: NSRect(x: 0, y: 0, width: 400, height: 300), configuration: cfg)
        web.navigationDelegate = self
        next()
    }
    func next() { guard i < files.count else { exit(0) }; web.load(URLRequest(url: URL(string: "bento-rig://doc/\(i).html")!)) }
    func webView(_ w: WKWebView, start t: WKURLSchemeTask) {
        let body = FileManager.default.contents(atPath: files[i])!
        t.didReceive(HTTPURLResponse(url: t.request.url!, statusCode: 200, httpVersion: "HTTP/1.1",
            headerFields: ["Content-Type": "text/html; charset=utf-8", "Content-Security-Policy": "script-src 'none'"])!)
        t.didReceive(body); t.didFinish()
    }
    func webView(_ w: WKWebView, stop t: WKURLSchemeTask) {}
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) {
        w.evaluateJavaScript("JSON.stringify({cs:document.characterSet,rt:(function(){var e=document.getElementById('bento-rt');return e?e.tagName+':'+(e.textContent||'').slice(0,8):null})()})") { r, e in
            print((r as? String) ?? "{\"error\":\"\(String(describing: e))\"}"); fflush(stdout)
            self.i += 1; self.next()
        }
    }
}
let l = L(); l.files = Array(CommandLine.arguments.dropFirst())
let app = NSApplication.shared; app.setActivationPolicy(.prohibited)
DispatchQueue.main.async { l.start() }
DispatchQueue.main.asyncAfter(deadline: .now() + 60) { print("{\"error\":\"timeout\"}"); exit(3) }
app.run()
`

const MAIN = String.raw`
import CryptoKit
import Foundation
let real = URL(fileURLWithPath: CommandLine.arguments[1])
let key = Gate1.publicKey(jwk: try! Data(contentsOf: real.appendingPathComponent("release-public-key.json")))!
guard let history = Gate1.openSigned(try! Data(contentsOf: real.appendingPathComponent("history.json")), publicKey: key) else {
    print("{\"error\":\"the real history does not verify\"}"); exit(2)
}
func show(_ v: Gate1.Served) -> String {
    switch v { case .genuine(let version, _, _): return "genuine " + version; case .unknown(let why): return "unknown: " + why }
}
for path in CommandLine.arguments.dropFirst(2) {
    let d = try! Data(contentsOf: URL(fileURLWithPath: path))
    let lenient = Gate1.verifyServedHeld(Gate1.u(String(decoding: d, as: UTF8.self)), [history]).verdict
    let host = ServedBytes.judge(d, held: [history])
    let o = ["file": ((path as NSString).lastPathComponent as NSString).deletingPathExtension, "lenient": show(lenient), "host": show(host)]
    print(String(decoding: try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys]), as: UTF8.self))
}
`

function judgeWith(sbSource, tag) {
  const d = join(dir, tag)
  execFileSync('mkdir', ['-p', d])
  writeFileSync(join(d, 'ServedBytes.swift'), sbSource)
  writeFileSync(join(d, 'main.swift'), MAIN)
  execFileSync('swiftc', ['-O', '-o', join(d, 'g'), join(ROOT, 'home/ios/Gate1.swift'), join(d, 'ServedBytes.swift'), join(d, 'main.swift')], { stdio: 'pipe' })
  const out = execFileSync(join(d, 'g'), [REAL, ...Object.values(files)], { maxBuffer: 1 << 26 }).toString().trim().split('\n').map((l) => JSON.parse(l))
  return Object.fromEntries(out.map((o) => [o.file, o]))
}

try {
  console.log('\nWebKit (a real WKWebView, served with charset=utf-8): what the browser decodes')
  writeFileSync(join(dir, 'wk.swift'), WK)
  execFileSync('swiftc', ['-O', '-o', join(dir, 'wk'), join(dir, 'wk.swift')], { stdio: 'pipe' })
  const order = ['plain', 'utf16le-bom', 'utf16be-bom', 'utf8-bom']
  const wk = execFileSync(join(dir, 'wk'), order.map((k) => files[k]), { maxBuffer: 1 << 26, timeout: 120000 }).toString().trim().split('\n').map((l) => JSON.parse(l))
  const W = Object.fromEntries(order.map((k, i) => [k, wk[i] ?? {}]))
  ok(W.plain.cs === 'UTF-8' && W.plain.rt?.startsWith('SCRIPT'), `the plain shell: UTF-8, #bento-rt is the release's script (${JSON.stringify(W.plain)})`)
  for (const k of ['utf16le-bom', 'utf16be-bom'])
    ok(/^UTF-16/.test(W[k].cs ?? '') && W[k].rt === 'DIV:DECOY', `${k}: the BOM beats the header, so WebKit reads UTF-16 and #bento-rt is the decoy (${JSON.stringify(W[k])}): the row is live`)
  ok(W['utf8-bom'].cs === 'UTF-8' && W['utf8-bom'].rt?.startsWith('SCRIPT'), `utf8-bom: WebKit reads it as UTF-8 (${JSON.stringify(W['utf8-bom'])}); refusing it is conservative, Bento writes no BOM`)

  console.log('\niOS: ServedBytes.judge (the host) against a lenient reading of the same bytes')
  const sb = readFileSync(IOS_SB, 'utf8')
  const R = judgeWith(sb, 'host')
  ok(R.plain?.host === 'genuine 1.2.10', `the real shell as written: ${R.plain?.host} (positive control)`)
  for (const k of REFUSED) {
    ok(R[k]?.lenient === 'genuine 1.2.10', `${k}: the lenient reading is ${R[k]?.lenient} (the row is one the gate alone would pass)`)
    ok(/^unknown: not exact UTF-8/.test(R[k]?.host ?? ''), `${k}: the host says ${R[k]?.host}`)
  }

  console.log('\niOS mutants: each guard removed must turn a row red')
  const SB_MUTANTS = [
    { name: 'no UTF-8 BOM check', from: 'if d.starts(with: [0xEF, 0xBB, 0xBF]) { return nil }', to: '', red: ['utf8-bom'] },
    { name: 'no round-trip check (lenient decode)', from: 'guard s.utf8.elementsEqual(d) else { return nil }', to: '', red: ['utf16le-bom', 'utf16be-bom', 'overlong'] },
  ]
  for (const m of SB_MUTANTS) {
    if (sb.split(m.from).length !== 2) { ok(false, `${m.name}: NOT APPLIED (its text is not in ServedBytes.swift exactly once)`); continue }
    const M = judgeWith(sb.replace(m.from, m.to), m.name.replace(/\W+/g, '-'))
    const went = m.red.filter((k) => M[k]?.host === 'genuine 1.2.10')
    ok(went.length === m.red.length && M.plain?.host === 'genuine 1.2.10', `${m.name}: killed (${went.join(', ') || 'nothing'} now genuine; plain still genuine)`)
  }
} catch (err) {
  ok(false, 'build or run failed: ' + (err.stderr?.toString() || err.message).split('\n').slice(0, 8).join('\n'))
} finally { rmSync(dir, { recursive: true, force: true }) }

console.log(`\n${checks - failures}/${checks} checks passed`)
process.exit(failures ? 1 : 0)
