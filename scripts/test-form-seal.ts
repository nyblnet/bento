#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/form seal rig.  node scripts/test-form-seal.ts
//
// What this pins:
//
//   1. ONLY THE OWNER FILE OPENS A RESPONSE, and only the response that was
//      sealed: another key, another form, another revision, or one altered
//      character anywhere gives null.
//   2. open() AND readEnvelopes() NEVER THROW, whatever they are handed. An
//      envelope arrives by paste or file from a stranger.
//   3. THE CIPHERTEXT DOES NOT TELL THE ANSWER'S LENGTH (bucketed padding).
//   4. THE v1 CONSTRUCTION DOES NOT DRIFT. A fixed envelope sealed once must
//      keep opening: forms already handed out seal with exactly this, and a
//      quiet change to the salt, info, AAD or framing would orphan them.
//   5. "EMAIL MY RESPONSE" (returnmail.ts) offers only a plain address, cannot
//      add a header or recipient through any part of the link, and never
//      hands an email app a link past MAILTO_MAX; and a code that went
//      through a mail client (quoted-printable, quoted, hard-wrapped) still
//      reads back.

import { MAX_RESPONSE_BYTES } from '../form/src/model.ts'
import { CODE_PREFIX, type Envelope, type SealedPayload } from '../form/src/contract.ts'
import { mintCollectKey, seal, open, encodeCode, encodeFile, readEnvelopes, fingerprint } from '../form/src/seal.ts'
import { MAILTO_MAX, MAILTO_MAX_WINDOWS, isReturnAddress, mailtoMax, returnAddress, returnMail, subjectTitle } from '../form/src/returnmail.ts'

let checks = 0, failures = 0
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`) } else console.log(`  ok    ${m}`) }
const H = (s: string) => console.log(`\n=== ${s} ===`)
const J = (v: unknown) => JSON.stringify(v)

/** Resolves to what the call resolved to, or the string 'THREW'. */
const calm = async (fn: () => Promise<unknown>): Promise<unknown> => { try { return await fn() } catch { return 'THREW' } }
const b64uBytes = (s: string): number => Math.floor((s.length * 3) / 4)
/** Change one character to another of the alphabet. */
const flip = (s: string, i: number): string => s.slice(0, i) + (s[i] === 'A' ? 'B' : 'A') + s.slice(i + 1)

const DOC = 'doc-seal-rig'
const key = await mintCollectKey()
const other = await mintCollectKey()
const payload = (text: string): SealedPayload => ({ rid: 'r1', at: 1796040000000, rev: 'rev-A', answers: { q1: text, q2: 4, q3: ['o1', 'o3'] } })
const to = { docId: DOC, pub: key.pub }
const mine = { docId: DOC, priv: key.priv }

H('keys')
{
  ok(/^[A-Za-z0-9_-]{87}$/.test(key.pub), 'pub is a raw P-256 point: 65 bytes, 87 base64url characters')
  ok(/^[A-Za-z0-9_-]+$/.test(key.priv) && key.priv.length > 150, 'priv is PKCS#8, base64url')
  ok(key.pub !== other.pub && key.priv !== other.priv, 'two mints give two keys')
}

H('round trip, and the shape of an envelope')
const env = await seal(payload('Ada'), to)
{
  ok(J(Object.keys(env)) === J(['t', 'v', 'form', 'rev', 'e', 'iv', 'ct']), 'an envelope has exactly t, v, form, rev, e, iv, ct')
  ok(env.t === 'bento-form-response' && env.v === 1 && env.form === DOC && env.rev === 'rev-A', 't, v, form and rev are in the clear')
  ok(env.e.length === 87 && env.iv.length === 16, 'e is a 65-byte point and iv is 12 bytes')
  ok(J(await open(env, mine)) === J(payload('Ada')), 'the owner key opens it to the payload that was sealed')
  // a marker long enough that random base64url cannot spell it by chance
  const marked = await seal(payload('PLAINTEXT-MARKER-ANSWER'), to)
  ok(!J(marked).includes('PLAINTEXT-MARKER') && !encodeCode(marked).includes('PLAINTEXT-MARKER'), 'the answer is not readable in the envelope')
  const again = await seal(payload('Ada'), to)
  ok(again.e !== env.e && again.iv !== env.iv && again.ct !== env.ct, 'sealing the same payload twice shares no key, iv or ciphertext')

  for (const n of [0, 1, 900, 1024, 5000, 70_000]) {
    const p = payload('x'.repeat(n))
    const e = await seal(p, to)
    ok(J(await open(e, mine)) === J(p), `round trip with a ${n}-character answer`)
  }
  const uni = payload('naïve — 日本語 😀 "quoted" \\ \n')
  ok(J(await open(await seal(uni, to), mine)) === J(uni), 'round trip with non-ASCII text')
}

H('the ciphertext length is bucketed')
{
  const size = async (n: number) => b64uBytes((await seal(payload('x'.repeat(n)), to)).ct) - 16
  const a = await seal(payload('no'), to), b = await seal(payload('a rather longer answer than that'), to)
  ok(a.ct.length === b.ct.length, 'two different short payloads give equal ciphertext lengths')
  ok(await size(0) === 1024 && await size(500) === 1024, 'a short response fills the 1024-byte bucket')
  ok(await size(1100) === 2048 && await size(3000) === 4096 && await size(5000) === 8192, 'longer ones fill 2048, 4096, 8192')
  const overhead = new TextEncoder().encode(J(payload(''))).length
  ok(await size(1020 - overhead) === 1024 && await size(1021 - overhead) === 2048, 'the 4-byte length prefix counts toward the bucket (1020 bytes of JSON fit, 1021 do not)')
}

H('only this key, this form, this revision')
{
  ok(await calm(() => open(env, { docId: DOC, priv: other.priv })) === null, 'another private key: null')
  ok(await calm(() => open(env, { docId: 'doc-other', priv: key.priv })) === null, 'the right key under another docId: null')
  ok(await calm(() => open({ ...env, form: 'doc-other' }, { docId: 'doc-other', priv: key.priv })) === null, 'an envelope re-addressed to another form (form is bound as AAD): null')
  ok(await calm(() => open({ ...env, rev: 'rev-B' }, mine)) === null, 'a changed revision (bound as AAD): null')
  ok(await calm(() => open({ ...env, rev: '' }, mine)) === null, 'an emptied revision: null')
  for (const field of ['e', 'iv', 'ct'] as const) {
    for (const at of [0, Math.floor(env[field].length / 2), env[field].length - 2]) {
      ok(await calm(() => open({ ...env, [field]: flip(env[field], at) }, mine)) === null, `${field} altered by one character at ${at}: null`)
    }
  }
  const e2 = await seal(payload('Grace'), to)
  ok(await calm(() => open({ ...env, e: e2.e }, mine)) === null, 'another envelope\'s ephemeral key: null')
  ok(await calm(() => open({ ...env, iv: e2.iv }, mine)) === null, 'another envelope\'s iv: null')
  ok(J(await open(env, mine)) === J(payload('Ada')), 'and the untouched envelope still opens (the rows above are not vacuous)')
}

H('malformed envelopes and keys never throw')
{
  const shapes: [string, unknown][] = [
    ['null', null], ['undefined', undefined], ['a string', 'x'], ['a number', 1], ['an array', [env]], ['an empty object', {}],
    ['a missing field', (({ ct: _c, ...rest }) => rest)(env)],
    ['an extra field', { ...env, extra: 1 }],
    ['v: 2', { ...env, v: 2 }], ['v as text', { ...env, v: '1' }], ['another t', { ...env, t: 'bento-form' }],
    ['form not a string', { ...env, form: 5 }], ['an empty form', { ...env, form: '' }], ['rev not a string', { ...env, rev: null }],
    ['an oversize rev', { ...env, rev: 'r'.repeat(65) }], ['an oversize form', { ...env, form: 'f'.repeat(257) }],
    ['e not a string', { ...env, e: [1] }], ['e too short', { ...env, e: env.e.slice(0, 86) }], ['e too long', { ...env, e: env.e + 'A' }],
    ['e with padding', { ...env, e: env.e.slice(0, 86) + '=' }], ['e in plain base64', { ...env, e: env.e.slice(0, 80) + '+/+/+/+' }],
    ['e not a point (leading byte)', { ...env, e: 'A' + env.e.slice(1) }], ['e off the curve', { ...env, e: 'B' + 'A'.repeat(86) }],
    ['e non-canonical', { ...env, e: env.e.slice(0, 86) + 'Z' }],
    ['iv too short', { ...env, iv: env.iv.slice(0, 15) }], ['iv with a space', { ...env, iv: env.iv.slice(0, 15) + ' ' }],
    ['an empty ct', { ...env, ct: '' }], ['a truncated ct', { ...env, ct: env.ct.slice(0, 200) }], ['ct cut by one block', { ...env, ct: env.ct.slice(0, env.ct.length - 4) }],
    ['ct with a newline', { ...env, ct: env.ct.slice(0, 40) + '\n' + env.ct.slice(41) }],
    ['ct of the wrong bucket', { ...env, ct: env.ct + 'AAAA' }],
    ['an oversize ct', { ...env, ct: 'A'.repeat(MAX_RESPONSE_BYTES * 4) }],
  ]
  for (const [name, v] of shapes) ok(await calm(() => open(v as Envelope, mine)) === null, `open: ${name} -> null`)
  const keys: [string, unknown][] = [
    ['no key', undefined], ['priv missing', { docId: DOC }], ['priv not base64url', { docId: DOC, priv: '***' }],
    ['priv empty', { docId: DOC, priv: '' }], ['priv that is not a key', { docId: DOC, priv: 'AAAA' }],
    ['the public key as priv', { docId: DOC, priv: key.pub }], ['a truncated priv', { docId: DOC, priv: key.priv.slice(0, 60) }],
    ['docId not a string', { docId: 5, priv: key.priv }],
  ]
  for (const [name, k] of keys) ok(await calm(() => open(env, k as { docId: string; priv: string })) === null, `open: ${name} -> null`)
}

H('what was sealed must be a response-shaped frame')
{
  // seal() takes any JSON; open() returns only an object
  const raw = async (v: unknown) => open(await seal(v as SealedPayload, to).catch(() => env), mine)
  ok(await calm(() => seal(null as never, to)) === 'THREW', 'seal refuses a payload with no revision')
  const arr = Object.assign([1, 2], { rev: 'rev-A' })
  ok(await calm(() => raw(arr)) === null, 'a sealed JSON array opens to null, not to an array')
}

H('inside the seal: one frame per payload')
{
  // The rig's OWN sealer, written from the construction's description rather
  // than by calling seal(): it shows open() reads what the spec says (not
  // merely what seal() writes), and it can build frames seal() never would.
  const dec = (s: string) => new Uint8Array(Buffer.from(s, 'base64url'))
  const enc = (b: Uint8Array) => Buffer.from(b).toString('base64url')
  const utf = (s: string) => new TextEncoder().encode(s)
  const sealFrame = async (frame: Uint8Array): Promise<Envelope> => {
    const P = { name: 'ECDH', namedCurve: 'P-256' }
    const toRaw = dec(key.pub)
    const e = await crypto.subtle.generateKey(P, true, ['deriveBits'])
    const eRaw = new Uint8Array(await crypto.subtle.exportKey('raw', e.publicKey))
    const z = await crypto.subtle.deriveBits({ name: 'ECDH', public: await crypto.subtle.importKey('raw', toRaw, P, false, []) }, e.privateKey, 256)
    const k = await crypto.subtle.deriveKey(
      { name: 'HKDF', hash: 'SHA-256', salt: new Uint8Array([...eRaw, ...toRaw]), info: utf('bento/form/seal/v1') },
      await crypto.subtle.importKey('raw', z, 'HKDF', false, ['deriveKey']), { name: 'AES-GCM', length: 256 }, false, ['encrypt'])
    const iv = crypto.getRandomValues(new Uint8Array(12))
    const ct = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: utf(`${DOC}\nrev-A`) }, k, frame))
    return { t: 'bento-form-response', v: 1, form: DOC, rev: 'rev-A', e: enc(eRaw), iv: enc(iv), ct: enc(ct) }
  }
  const frameOf = (body: Uint8Array, size = 1024, len = body.length): Uint8Array => {
    const f = new Uint8Array(size)
    new DataView(f.buffer).setUint32(0, len)
    f.set(body, 4)
    return f
  }
  const body = utf(J(payload('Ada')))
  const opened = (f: Uint8Array) => calm(async () => open(await sealFrame(f), mine))

  ok(J(await opened(frameOf(body))) === J(payload('Ada')), 'an envelope built from the written construction opens (so the rows below fail for their own reason)')
  const dirty = frameOf(body); dirty[1023] = 1
  ok(await opened(dirty) === null, 'padding that is not zero: null')
  const dirty2 = frameOf(body); dirty2[4 + body.length] = 0x20
  ok(await opened(dirty2) === null, 'one stray byte straight after the JSON: null')
  ok(await opened(frameOf(body, 1024, 1021)) === null, 'a length prefix longer than the frame: null')
  ok(await opened(frameOf(body, 1024, 0xffffffff)) === null, 'a length prefix of 4 GB: null')
  ok(await opened(frameOf(body, 1024, body.length - 1)) === null, 'a length prefix one short (cuts the JSON, leaves a stray byte): null')
  ok(await opened(frameOf(body, 2048)) === null, 'a frame in a larger bucket than its length needs: null')
  ok(await opened(frameOf(body, 1000)) === null && await opened(frameOf(body, 1536)) === null, 'a frame that is not a bucket size: null')
  ok(await opened(frameOf(utf('{"rid":'))) === null, 'JSON that does not parse: null')
  ok(await opened(frameOf(utf(''))) === null, 'an empty payload: null')
  for (const [name, text] of [['an array', '[1,2]'], ['a string', '"x"'], ['a number', '7'], ['null', 'null']] as const) {
    ok(await opened(frameOf(utf(text))) === null, `JSON that is ${name}, not an object: null`)
  }
  ok(await opened(frameOf(new Uint8Array([0x7b, 0x22, 0xff, 0xfe, 0x22, 0x3a, 0x31, 0x7d]))) === null, 'bytes that are not UTF-8: null')

  // base64url leaves 2 spare bits at the end of e (65 bytes) and of ct (1040
  // bytes). Setting them gives a DIFFERENT string for the SAME bytes, which a
  // lenient decoder would accept: one envelope, many spellings.
  const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'
  const respell = (s: string) => s.slice(0, -1) + ABC[ABC.indexOf(s[s.length - 1]) | 1]
  for (const field of ['e', 'ct'] as const) {
    const twin = respell(env[field])
    ok(twin !== env[field] && Buffer.from(twin, 'base64url').equals(Buffer.from(env[field], 'base64url')), `a second spelling of ${field} exists (same bytes, different text)`)
    ok(await calm(() => open({ ...env, [field]: twin }, mine)) === null, `and it is refused: ${field} must be canonical base64url`)
  }
}

H('oversize is refused')
{
  const fits = payload('')
  const room = MAX_RESPONSE_BYTES - new TextEncoder().encode(J(fits)).length
  const atCap = payload('x'.repeat(room))
  const big = await calm(() => seal(atCap, to)) as Envelope
  ok(typeof big === 'object' && J(await open(big, mine)) === J(atCap), 'a payload of exactly MAX_RESPONSE_BYTES seals and opens')
  ok(await calm(() => seal(payload('x'.repeat(room + 1)), to)) === 'THREW', 'one byte more is refused by seal')
  ok(await calm(() => seal(payload('x'), { docId: DOC, pub: 'not-a-key' })) === 'THREW', 'seal refuses an unusable collection key rather than seal to nothing')
  ok(await calm(() => seal(payload('x'), { docId: '', pub: key.pub })) === 'THREW', 'seal refuses an empty form id')
}

H('carrying: a code, a file, a paste')
{
  const env2 = await seal(payload('Grace'), to)
  const env3 = await seal({ ...payload('Lin'), rid: 'r3' }, to)
  const code = encodeCode(env)
  ok(code.startsWith(CODE_PREFIX) && /^[A-Za-z0-9_-]+$/.test(code.slice(CODE_PREFIX.length)) && !/\s/.test(code), 'a code is the prefix and one run of base64url, no whitespace')
  ok(J(readEnvelopes(code)) === J([env]), 'a code reads back as its envelope')
  const file = encodeFile(env)
  ok(J(JSON.parse(file)) === J(env) && file.includes('\n'), 'a file is the envelope as indented JSON')
  ok(J(readEnvelopes(file)) === J([env]), 'a file reads back as its envelope')
  ok(J(await open(readEnvelopes(code)[0], mine)) === J(payload('Ada')) && J(await open(readEnvelopes(file)[0], mine)) === J(payload('Ada')), 'and both still open')
  ok(J(readEnvelopes(J([env, env2]))) === J([env, env2]), 'a JSON array of envelopes')
  ok(J(readEnvelopes(J({ envelopes: [env, env2, env3] }))) === J([env, env2, env3]), 'an object with an `envelopes` array')
  ok(J(readEnvelopes(`  \n${file}\n`)) === J([env]), 'surrounding whitespace around a file')

  const pasted = `Hi, here are the answers:\r\n> ${code}\n\nand from Grace (sent 12:04): "${encodeCode(env2)}", plus\t${encodeCode(env3)}.\nThanks! bento-form-response:1:%%% bento-form-response:1:`
  ok(J(readEnvelopes(pasted)) === J([env, env2, env3]), 'several codes in one pasted text, with junk between and around')
  ok(J(readEnvelopes(code + encodeCode(env2))) === J([env, env2]), 'two codes with nothing between them')
  ok(J(readEnvelopes(J({ note: `see ${code}` }))) === J([env]), 'a code inside some other JSON is still found')

  ok(readEnvelopes(J([env, { ...env, extra: 1 }, null, 'x', { ...env, v: 2 }, env2])).length === 2, 'in a list, only exact-shape envelopes are returned')
  const wrong = (v: unknown) => CODE_PREFIX + Buffer.from(J(v)).toString('base64url')
  ok(readEnvelopes(`${wrong({ ...env, extra: 1 })} ${wrong([env])} ${wrong('x')} ${wrong({ ...env, e: 'short' })} ${wrong((({ iv: _i, ...r }) => r)(env))}`).length === 0, 'a code holding anything but an exact-shape envelope is skipped')
  ok(readEnvelopes(JSON.stringify(env).replace('{', '{"__proto__":{"x":1},')).length === 0, 'an envelope with a __proto__ key is not an envelope')
  for (const [name, junk] of [['empty text', ''], ['prose', 'no codes here'], ['broken JSON', '{"t":'], ['a bare prefix', CODE_PREFIX], ['a truncated code', code.slice(0, code.length - 7)], ['a corrupted code', flip(code, CODE_PREFIX.length + 5).replace('A', '!')], ['a number', 5 as never], ['null', null as never]] as const) {
    let out: unknown = 'THREW'
    try { out = readEnvelopes(junk) } catch { /* reported below */ }
    ok(J(out) === '[]', `readEnvelopes: ${name} -> []`)
  }
  const many = readEnvelopes(Array.from({ length: 10_050 }, () => code).join('\n'))
  ok(many.length === 10_000, 'the number returned is capped at 10,000')
}

H('email: a code that went through a mail client')
{
  const code = encodeCode(env)
  const env2 = await seal(payload('Grace'), to)
  const code2 = encodeCode(env2)
  /** Quoted-printable soft line breaks every 76 characters ("=" CRLF). */
  const qp = (s: string): string => s.match(/.{1,75}/g)!.join('=\r\n')
  const hard = (s: string, n: number): string[] => s.match(new RegExp(`.{1,${n}}`, 'g'))!
  const headers = 'From: Ada <ada@example.com>\r\nTo: owner@example.org\r\nSubject: Survey =?UTF-8?Q?=E2=80=94?= response\r\nContent-Type: text/plain; charset=UTF-8\r\nContent-Transfer-Encoding: quoted-printable\r\n\r\n'
  const sentence = 'Here is my sealed response to =E2=80=9CSurvey=E2=80=9D. Only the form=E2=80=99s=\r\n owner can open it.\r\n\r\n'
  ok(J(readEnvelopes(headers + sentence + qp(code) + '\r\n\r\n-- \r\nAda\r\n')) === J([env]),
    'a raw email (headers, quoted-printable, soft line breaks through the code) reads back')
  ok(J(readEnvelopes(qp(code).replace(/\r\n/g, '\n'))) === J([env]), 'soft line breaks with bare LF too')
  const fwd = '---------- Forwarded message ---------\n> Here is my sealed response.\n>\n' + hard(code, 72).map((l) => `> ${l}`).join('\n') + '\n> \n> Thanks\n'
  ok(J(readEnvelopes(fwd)) === J([env]), 'a forwarded quote: every line of a hard-wrapped code behind "> "')
  const nested = hard(code, 60).map((l) => `>> ${l}`).join('\r\n') + '\r\n>> Thanks, Ada\r\n'
  ok(J(readEnvelopes(nested)) === J([env]), 'a quote of a quote ">> ", and a word of prose on the line after the code')
  const flowed = hard(code, 70).map((l) => `> ${l} `).join('\n') + '\n'
  ok(J(readEnvelopes(flowed)) === J([env]), 'format=flowed: a space before each break')
  const qpQuoted = qp(code).split('\r\n').map((l) => `> ${l}`).join('\r\n')
  ok(J(readEnvelopes(qpQuoted)) === J([env]), 'quoted-printable inside a quote')
  ok(J(readEnvelopes(`${qp(code)}\r\n\r\n${qp(code2)}\r\n`)) === J([env, env2]), 'two wrapped codes in one email: both, in order')
  ok(J(readEnvelopes(`${code}\nThanks`)) === J([env]), 'a word glued onto the code by a line break is left off')
  const cut = qp(code.slice(0, -40))
  ok(J(readEnvelopes(cut)) === '[]', 'a code cut short in transit is still not an envelope')
  const altered = qp(flip(code, CODE_PREFIX.length + 300))
  ok(J(readEnvelopes(altered)) !== J([env]), 'an altered wrapped code is not the original envelope (open() then refuses whatever it is)')
  // bounded: a code broken into one-character lines is read with a handful of tries, never a search
  const t0 = Date.now()
  const shredded = Array.from(code.slice(CODE_PREFIX.length)).join('\n> ')
  let shredOut: unknown = 'THREW'
  try { shredOut = readEnvelopes(CODE_PREFIX + shredded) } catch { /* reported below */ }
  ok(J(shredOut) === J([env]) && Date.now() - t0 < 2000, 'a code broken onto one-character lines: read back, quickly')
  let junkOut: unknown = 'THREW'
  try { junkOut = readEnvelopes(`${CODE_PREFIX}=\r\n=\r\n>\n> \n${'A=\r\n'.repeat(5000)}`) } catch { /* reported below */ }
  ok(J(junkOut) === '[]', 'line-break junk after a prefix: [] and no throw')
}

H('returnmail: the mailto link')
{
  const code = encodeCode(env)
  const words = { subject: 'Team survey — response', body: 'Here is my sealed response to “Team survey”.', bodyFile: 'Attach the file.' }
  for (const good of ['owner@example.org', 'first.last+forms@mail.example.co.uk', 'a_b-c@x-y.io']) {
    ok(isReturnAddress(good), `offered: ${good}`)
  }
  const bad: [string, unknown][] = [
    ['a query (?cc=)', 'owner@example.org?cc=evil@example.com'],
    ['an ampersand', 'owner@example.org&bcc=evil@example.com'],
    ['a hash', 'owner@example.org#x'],
    ['a percent-encoded line break', 'owner@example.org%0ABcc:evil@example.com'],
    ['a raw line break', 'owner@example.org\r\nBcc: evil@example.com'],
    ['a comma (second recipient)', 'owner@example.org,evil@example.com'],
    ['a semicolon', 'owner@example.org;evil@example.com'],
    ['two @', 'a@b@example.org'],
    ['a space', 'own er@example.org'],
    ['a quote', '"owner"@example.org'],
    ['angle brackets', '<owner@example.org>'],
    ['an equals sign', 'owner=1@example.org'],
    ['a javascript: scheme', 'javascript:alert(1)//@example.org'],
    ['no domain dot', 'owner@localhost'],
    ['an IP address', 'owner@10.0.0.1'],
    ['a leading dot', '.owner@example.org'],
    ['two dots', 'ow..ner@example.org'],
    ['a label ending in -', 'owner@example-.org'],
    ['non-ASCII', 'ownér@example.org'],
    ['too long', `${'a'.repeat(64)}@${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(63)}.org`],
    ['a 65-character local part', `${'a'.repeat(65)}@example.org`],
    ['empty', ''],
    ['a number', 5],
    ['an object', { toString: () => 'owner@example.org' }],
  ]
  for (const [name, v] of bad) {
    ok(!isReturnAddress(v) && returnAddress({ returnTo: v }) === null && (typeof v !== 'string' || returnMail(v, code, words) === null), `not offered: ${name}`)
  }
  ok(returnAddress(undefined) === null && returnAddress({}) === null, 'no settings, no address')

  const m = returnMail('first.last+forms@example.org', code, words)!
  ok(!!m && m.viaFile === false, 'a 1 KiB-bucket code fits in the link')
  ok(m.href.startsWith('mailto:first.last%2Bforms@example.org?subject='), `the address is encoded part by part, the @ raw (${m.href.slice(0, 48)})`)
  const u = new URL(m.href)
  ok(u.protocol === 'mailto:' && J([...u.searchParams.keys()]) === J(['subject', 'body']), 'exactly two fields: subject and body (no cc, bcc or to)')
  ok(decodeURIComponent(m.href.match(/[?&]subject=([^&]*)/)![1]) === words.subject, 'the subject decodes to the words given')
  const body = decodeURIComponent(m.href.match(/[?&]body=([^&]*)/)![1])
  ok(body === `${words.body}\r\n\r\n${code}\r\n`, 'the body is the sentence, a blank line, the code: CRLF line breaks')
  ok(J(readEnvelopes(body)) === J([env]), 'and the body reads back as the envelope')
  ok(!/[\s"<>]/.test(m.href) && !/[?&#]/.test(m.href.slice(m.href.indexOf('body=') + 5)), 'no raw whitespace, quotes or delimiters in the link')
  const nasty = returnMail('owner@example.org', code, { ...words, subject: 'x&bcc=evil@example.com\r\nBcc: e@x.io', body: '#?&=%' })!
  const nu = new URL(nasty.href)
  ok(J([...nu.searchParams.keys()]) === J(['subject', 'body']) && !nasty.href.includes('\r') && !nasty.href.includes('\n'), 'subject and body text cannot add a field or a header')
  ok(m.href.length <= MAILTO_MAX, `the link is within MAILTO_MAX (${m.href.length} <= ${MAILTO_MAX})`)

  const big = await seal(payload('x'.repeat(5000)), to)
  const bigCode = encodeCode(big)
  const f = returnMail('owner@example.org', bigCode, words)!
  ok(bigCode.length > MAILTO_MAX && f.viaFile === true, `a long code (${bigCode.length} characters) goes the file way`)
  ok(!f.href.includes(CODE_PREFIX.slice(0, 10)) && f.href.length < 1000, 'that link carries no code, and is short')
  ok(decodeURIComponent(f.href.match(/[?&]body=([^&]*)/)![1]) === words.bodyFile, 'its body is the attach-the-file words')
  const edge = returnMail('first.last+forms@example.org', code, words, m.href.length)!
  const over = returnMail('first.last+forms@example.org', code, words, m.href.length - 1)!
  ok(edge.viaFile === false && over.viaFile === true, 'the limit is inclusive: at it, the code; one past it, the file')
  // Windows: Chromium hands no external-protocol URL over 2,048 characters to the system
  const win = [
    { platform: 'Win32' },
    { userAgentData: { platform: 'Windows' } },
    { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36 Edg/131.0' },
  ]
  const notWin = [
    undefined, {},
    { platform: 'MacIntel', userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15' },
    { platform: 'iPhone', userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) Darwin/23.5' },
    { platform: 'Linux armv8l', userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/131.0 Mobile Safari/537.36' },
    { platform: 'Linux x86_64', userAgentData: { platform: 'Linux' } },
  ]
  ok(win.every((n) => mailtoMax(n) === MAILTO_MAX_WINDOWS) && notWin.every((n) => mailtoMax(n) === MAILTO_MAX) && MAILTO_MAX_WINDOWS <= 2048,
    `the limit is ${MAILTO_MAX_WINDOWS} on Windows (platform, client hints or user agent) and ${MAILTO_MAX} elsewhere ("Darwin" is not Windows)`)
  const onWin = returnMail('first.last+forms@example.org', code, words, mailtoMax({ platform: 'Win32' }))!
  ok(code.length > MAILTO_MAX_WINDOWS && onWin.viaFile === true && onWin.href.length <= MAILTO_MAX_WINDOWS && !onWin.href.includes(CODE_PREFIX.slice(0, 10)),
    `on Windows even the smallest code (${code.length} characters) goes the file way, with a link of ${onWin.href.length}`)
  ok(subjectTitle('A\r\nB\u2028C') === 'A B C' && Array.from(subjectTitle('😀'.repeat(200))).length === 120, 'the subject title is one line, cut by characters, never a broken pair')
}

H('fingerprint')
{
  const f = await fingerprint(key.pub)
  ok(/^[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}$/.test(f), `four groups of four hex digits (${f})`)
  ok(await fingerprint(key.pub) === f, 'stable for one key')
  ok(await fingerprint(other.pub) !== f, 'different for another key')
  ok(await calm(() => fingerprint('not a key')) === '' && await calm(() => fingerprint('')) === '', 'empty, not an error, for something that is not a key')
}

H('known answer: the v1 construction is frozen')
{
  // Sealed once with this module. The key is a throwaway made for this row
  // and protects nothing. If this row fails, the construction changed: do not
  // regenerate the vector, find the change.
  const KA_PUB = 'BO2Z2144EodDrYvIQSGX_OIuEcpZ61tfNf-K3LXYReZVeueom95cDx2JBMs2vTtnblfC2AFcAlJdvfTiGatUAWQ'
  const KA_PRIV = 'MIGHAgEAMBMGByqGSM49AgEGCCqGSM49AwEHBG0wawIBAQQgR5MYJFr0ZGpjq-Wuar_ENCLAm8cVKooTJxoa9_i1YQqhRANCAATtmdteOBKHQ62LyEEhl_ziLhHKWetbXzX_ity12EXmVXrnqJveXA8diQTLNr07Z25XwtgBXAJSXb304hmrVAFk'
  const KA_ENV: Envelope = {
    t: 'bento-form-response', v: 1, form: 'doc-known-answer', rev: 'rev-known-answer-0001',
    e: 'BKguzV3bTaTbg47z9-U2aUcQjVSnbG8LJOJO0ItUp-AevLJvU8U6l4lBOwJsShAbPoaUPtFfWLod-n7ExsgAz4Y',
    iv: 'TtH7XjNSUL8Gccip',
    ct: 'eHCMSoSH3GmEq2fG8wst95d6L8NGTUZmCaXYRQ24VRF3FfEPEwNsVWH0kTeEja8yBqmJE7-quMq5kTsP3RYyRKtNLBYGJRERSYadTIur7Q8ymHN3XpYTR2sHukaIBxPdRLfIBBOpgM7e7kvfgJIcBz0tqmYaTd8nyZgyzt6l4f0b84P25_0VgMoCRib94I7WQvQw9UNFgmsG5lpDW2aMEu8TMZpp2YtG3oCuiXaW2xNYyy3uIo2Cmg9a67A75Pnl_GdiPTuLjhtDWrSvz8VthwfoWyzdj0G19rvCEagqWFcOjvFtLmvbtEuQ85bfcpUaX7nD0vLuEXCvH1bMPXkdqzurezt3b8wffqOfZeqbAsD5A6pNoY7wM9_3LEQQdfNimUPbTwMTFv-c2_-UO6ze2krpjMLf_O4T66H2z4W_UY-CQVx34HQvKy2iIC0Sapb9sL_4Q1L5vR1Qnsfd9V2SRZ7chmFC_0Eek5GoNjB0ApIxymyFc3GGbT530oSgjsQKXv5tc9shbB8DPaHYSJCi49910LInXnadma26xpNaNkaXnA8bqRN39hr0rAr5cvpJZlY9jGYC6Mq0yxzfOZjuoXm1PDi3cO9-3AMpQMC3TNzs1wb2zTxw_MVxo7OBMOvsK-iThHyR7BI8mkdbIeSOWJVEEmZke1slw2Z9BtQUz2u0KOD1-SKdD7S2BQJLOBpANtxCN65XIOrKw_TwWm-EjNx2l795QTYHZ6XuUnL98iEEctkVIbpDazu3LnqT-fLdSroOQmb1rdUvruBWoh7ZkigdbsebGoO_G26KkuEdgXodO5NXf7QRmcoTXEbus7CFxsU7yj7YYtGO8pl4CqGBCNXvUbv3RAjFlrCFXUmEn2tGHLjG8Wt50SsDtn0Sr2PzygmsqnnzTS9cTph6uVfXUHCykDSds170m38JP301R7M7q_oSlgw6w8KU3uhICzNbJzdn7jg0L2wtHFeZoiPO7abBk3TfVL2Fj_0_PtnzzlnLjsgm5_ZlRZb2T7g3qTBpw-1MXHyM0BMms03FsUAFNbrxf89XV9k9d2jYgfxFYHdp3b8m34Ce9hJ4f5R03_NPfTap1z48Pk-KMmFzDaDW7u3Gsbp3MalhWwFdfVYg2V4WO877S9HRkezY6_7F5_abEKICPc8thImpGsfEn_nJo4MqCohLLvkos9w2mdd6z_PVxzWRaSbvwINvygsFvuoxc0FMCjMv_tv86SGJxUB4qaVSYNM9R4re34uBtREvEkaLmlL3x1NU1tKjVhgR3BUVWqDy01ChZqdZrUvBPcwRvADQTv34OkBsnMnumlS-MiJF1ajvScXntdetHZs3W3aH_wMVJoByVFtPM2bktXCdGqqUymU8tNEitylD_aeJRV4',
  }
  const KA_PAYLOAD = { rid: 'r-known-answer', at: 1796040000000, rev: 'rev-known-answer-0001', answers: { q1: 'Ada', q2: 4, q3: ['o1', 'o3'] } }
  ok(J(await open(KA_ENV, { docId: 'doc-known-answer', priv: KA_PRIV })) === J(KA_PAYLOAD), 'the fixed envelope opens to the fixed payload')
  ok(await fingerprint(KA_PUB) === 'ed77-3518-a579-e6bb', 'the fixed key has the fixed fingerprint')
  ok(b64uBytes(KA_ENV.ct) === 1024 + 16, 'and its ciphertext is one 1024-byte bucket plus the tag')
}

console.log(`\n${checks - failures} passed${failures ? `, ${failures} FAILED` : ''}`)
process.exit(failures ? 1 : 0)
