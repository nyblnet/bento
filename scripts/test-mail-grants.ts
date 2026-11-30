#!/usr/bin/env node
// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// bento/mail sign-in custody rig.  node scripts/test-mail-grants.ts
//
// mail/src/grants.ts keeps the token that lets this device act for an account.
// The rules it exists to keep: a token is never in the document, and where it
// is kept depends on where the page runs. This rig runs the parts that need no
// browser:
//
//   1. assertNoSecrets: the scan for a credential in a document. Every credential-looking
//      key, nested and in arrays; credential-looking values inside accounts[];
//      and no false alarm on ordinary mail that merely says "password".
//   2. memoryBackend and the Grants class: get, put, forget, copies not
//      references, two documents never sharing a grant, fixed error text.
//   3. chooseBackend: file:, a null origin, https, http on loopback, plain
//      http, and https without IndexedDB.
//   4. The wrap itself (AES-GCM over a non-extractable key), as pure functions:
//      round trip, a ciphertext moved to another record does not open, a
//      tampered one does not open, the IV never repeats, the stored record
//      holds no plaintext, the key cannot be exported.
//
// The IndexedDB store around the wrap needs a browser:
// scripts/test-mail-cache-browser.mjs.
//
// Every token here is an obvious fake.

import assert from 'node:assert';
import {
  assertNoSecrets, memoryBackend, chooseBackend, Grants, GrantStoreError,
  newWrapKey, sealGrant, openGrant, isWrapKey, cleanGrant, type Grant,
} from '../mail/src/grants.ts';
import { starterDoc } from '../mail/src/starter.ts';
import { parseDoc } from '../mail/src/model.ts';
import { buildMessage, summarize } from '../mail/src/mime.ts';

let checks = 0, failures = 0;
const ok = (c: boolean, m: string) => { checks++; if (!c) { failures++; console.log(`  FAIL  ${m}`); } else console.log(`  ok    ${m}`); };
const eq = (a: unknown, b: unknown, m: string) => {
  let same = true;
  try { assert.deepStrictEqual(a, b); } catch { same = false; }
  ok(same, same ? m : `${m}\n        got  ${JSON.stringify(a)}\n        want ${JSON.stringify(b)}`);
};
const H = (s: string) => console.log(`\n=== ${s} ===`);
const rejects = async (p: Promise<unknown>): Promise<unknown> => { try { await p; return null; } catch (e) { return e; } };

const TOKEN = 'test-token-1';
const grant = (token = TOKEN): Grant => ({ token, kind: 'bearer', obtained: 1_800_000_000_000 });
const T0 = Date.UTC(2026, 10, 30, 12, 0, 0);

// ─────────────────────────────────────────────────────────── assertNoSecrets
H('assertNoSecrets: a clean document');

const fresh = () => JSON.parse(JSON.stringify(starterDoc(T0, 'Europe/Berlin'))) as Record<string, any>;
eq(assertNoSecrets(fresh()), [], 'the starter document has nothing that looks like a credential');
{
  const d = fresh();
  d.accounts.push({ id: 'acc-jmap', kind: 'jmap', name: 'Work', address: 'me@example.com', session: 'https://mail.example.com/.well-known/jmap', color: '#3366cc' });
  d.accounts.push({ id: '0b0e7a52-6f0f-4c55-9d3b-2f7f1f1c9a10', kind: 'graph', name: 'A long display name that is ordinary prose, not a secret at all' });
  eq(assertNoSecrets(d), [], 'ordinary account descriptors (address, session URL, colour, a uuid id) are clean');
}
{
  const d = fresh();
  const raw = buildMessage({
    from: { name: 'IT', addr: 'it@example.com' }, to: [{ name: '', addr: 'me@example.com' }],
    subject: 'Your password and access token', date: T0,
    text: 'Your password expires soon. Authorization: Bearer abcdefghijklmnopqrstuvwxyz0123456789 was quoted in a log.\n'
      + 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk\n',
  });
  d.folders[0].messages.push({ id: 'm-pw', raw, sum: summarize(raw), flags: {}, labels: [], added: T0 });
  eq(assertNoSecrets(d), [], 'a message whose source says "password" and quotes a bearer header and a JWT is mail, not a credential');
}
eq(assertNoSecrets(null), [], 'null');
eq(assertNoSecrets('token'), [], 'a bare string');
eq(assertNoSecrets({ token: '' , password: null, secret: false, refreshToken: undefined, apiKey: [], auth: {} }), [], 'credential-named keys that hold nothing are not findings');

H('assertNoSecrets: credential-looking keys');
for (const key of ['token', 'Token', 'access_token', 'accessToken', 'refresh_token', 'refreshToken', 'refresh', 'id_token',
  'password', 'passwd', 'pwd', 'pass', 'passphrase', 'secret', 'clientSecret', 'client_secret', 'authorization', 'Authorization',
  'auth', 'apiKey', 'api_key', 'api-key', 'bearer', 'credential', 'credentials', 'privateKey', 'cookie', 'accessKey', 'sessionId']) {
  const d = fresh();
  d.accounts[0][key] = 'x';
  eq(assertNoSecrets(d), [`accounts[0].${key}`], `accounts[0].${key}`);
}
{
  const d = fresh();
  d.settings = { sync: { providers: [{ name: 'a' }, { name: 'b', oauth: { refresh_token: 'test-token-2' } }] } };
  eq(assertNoSecrets(d), ['settings.sync.providers[1].oauth.refresh_token'], 'nested, inside an array, outside accounts: found by key, with its path');
}
{
  const d = fresh();
  d.accounts[0].grant = { token: 'test-token-3', kind: 'bearer', obtained: 1 };
  d.folders[0].password = 'hunter2';
  eq(assertNoSecrets(d), ['accounts[0].grant.token', 'folders[0].password'], 'more than one, each with its own path');
}
{
  const d = fresh();
  d.accounts[0].token = 0;
  d.accounts[0].secret = { a: 1 };
  eq(assertNoSecrets(d), ['accounts[0].token', 'accounts[0].secret'], 'a number or an object under a credential key is a finding too');
}
{
  const loop: Record<string, unknown> = { name: 'x' };
  loop.self = loop;
  eq(assertNoSecrets({ accounts: [loop] }), [], 'a cycle terminates');
}

H('assertNoSecrets: credential-looking values inside accounts[]');
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dBjftJeZ4CVPmB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const valueRows: Array<[string, string, boolean]> = [
  ['a JWT', JWT, true],
  ['a bearer header value', 'Bearer test-token-1-test-token-1', true],
  ['a basic header value', 'Basic dXNlcjpwYXNzd29yZA==', true],
  ['a long opaque string', 'fmFAKE0123456789abcdefFAKE0123456789abcdef', true],
  ['a known token prefix', 'ya29.test-token-1', true],
  ['a URL with a password in it', 'https://me:test-token-1@mail.example.com/jmap', true],
  ['a URL with a token in the query', 'https://mail.example.com/jmap?access_token=test-token-1', true],
  ['a URL with a token in the fragment', 'https://mail.example.com/cb#id_token=test-token-1', true],
  ['a URL with an opaque query value', 'https://mail.example.com/jmap?x=FAKE0123456789abcdefFAKE0123456789abcdef', true],
  ['a plain session URL', 'https://mail.example.com/.well-known/jmap?v=2', false],
  ['an address', 'someone.with.a.very.long.name.indeed@example.com', false],
  ['a uuid', '0b0e7a52-6f0f-4c55-9d3b-2f7f1f1c9a10', false],
  ['a sentence', 'Work mail for the 2026 project, shared with the team', false],
  ['a long word of letters only', 'abcdefghijklmnopqrstuvwxyzabcdefghijklmnop', false],
];
for (const [what, value, flagged] of valueRows) {
  const d = fresh();
  d.accounts[0].session = value;
  eq(assertNoSecrets(d), flagged ? ['accounts[0].session'] : [], `${what}: ${flagged ? 'found' : 'clean'}`);
}
{
  const d = fresh();
  d.accounts[0].extra = { nested: [JWT] };
  eq(assertNoSecrets(d), ['accounts[0].extra.nested[0]'], 'a JWT nested inside an account, under an innocent key');
  const e = fresh();
  e.accounts[0].id = 'acc_FAKE0123456789abcdefFAKE0123456789';
  eq(assertNoSecrets(e), [], 'an account id may be a long opaque string');
  e.accounts[0].id = JWT;
  eq(assertNoSecrets(e), ['accounts[0].id'], 'but a JWT as an id is still found');
  const f = fresh();
  f.notes = JWT;
  eq(assertNoSecrets(f), [], 'values are judged only inside accounts[]: the same string elsewhere is not a finding');
}
{
  // The loader and this check agree: what parseDoc keeps of an account is clean.
  const d = fresh();
  d.accounts.push({ id: 'acc-x', kind: 'jmap', name: 'X', token: TOKEN, refresh_token: 'test-token-2', password: 'p' });
  ok(assertNoSecrets(d).length === 3, 'a file carrying credentials on an account has three findings');
  const parsed = parseDoc(JSON.stringify(d));
  ok(parsed.ok && assertNoSecrets(parsed.doc).length === 0 && !JSON.stringify(parsed.doc).includes(TOKEN), 'and after the loader has read it, none, and no token in the document');
}

// ───────────────────────────────────────────────────────────── memoryBackend
H('memoryBackend and Grants');
{
  const b = memoryBackend();
  ok(b.name === 'memory' && b.persistent === false, 'memory: named, and not persistent');
  eq(await b.get('k'), null, 'nothing held: null');
  const g = { ...grant(), expires: 1_800_000_360_000, scope: 'mail' };
  await b.put('k', g);
  eq(await b.get('k'), g, 'put then get');
  const got = await b.get('k');
  got!.token = 'changed';
  g.token = 'changed-too';
  eq((await b.get('k'))!.token, TOKEN, 'what is held is a copy: changing the argument or the result changes nothing');
  await b.delete('k');
  eq(await b.get('k'), null, 'delete');
  await b.delete('k');
  ok(true, 'deleting what is not there is not an error');
  eq(await memoryBackend().get('k'), null, 'two memory backends share nothing');
  await b.put('k', { ...grant(), extra: 'x' } as Grant);
  eq(await b.get('k'), grant(), 'a field a grant does not have is not kept');
}
{
  const b = memoryBackend();
  const a = new Grants('doc-a', b), z = new Grants('doc-z', b);
  ok(a.persistent === false, 'Grants.persistent follows the backend');
  await a.put('acc-1', grant('test-token-a'));
  eq(await z.get('acc-1'), null, 'another document with the same account id sees no grant');
  eq((await a.get('acc-1'))?.token, 'test-token-a', 'the document that put it reads it');
  await new Grants('doc', b).put('a","b', grant('test-token-q'));
  eq(await new Grants('doc","a', b).get('b'), null, 'ids that would collide if merely joined do not');
  await z.forget('acc-1');
  eq((await a.get('acc-1'))?.token, 'test-token-a', 'forgetting in one document leaves the other');
  await a.forget('acc-1');
  eq(await a.get('acc-1'), null, 'forget');
  ok(!('token' in a) && Object.keys(a).length === 0 && !JSON.stringify(a).includes('doc-a'), 'a Grants object has no enumerable state');
}
for (const [what, bad] of [
  ['an empty token', { token: '', kind: 'bearer', obtained: 1 }],
  ['a token that is not text', { token: 5, kind: 'bearer', obtained: 1 }],
  ['another kind', { token: 'test-token-9', kind: 'basic', obtained: 1 }],
  ['no obtained time', { token: 'test-token-9', kind: 'bearer' }],
  ['a NaN expiry', { token: 'test-token-9', kind: 'bearer', obtained: 1, expires: NaN }],
  ['a scope that is not text', { token: 'test-token-9', kind: 'bearer', obtained: 1, scope: 7 }],
] as Array<[string, unknown]>) {
  const e = await rejects(new Grants('doc', memoryBackend()).put('acc', bad as Grant)) as Error | null;
  ok(e instanceof TypeError && !e.message.includes('test-token') && cleanGrant(bad) === null, `not a grant (${what}): refused, and the message does not quote it`);
}

// ───────────────────────────────────────────────────────────── chooseBackend
H('chooseBackend');
const pick = (origin: string, protocol: string, hasIdb = true) => chooseBackend({ origin, protocol, hasIdb });
const rows: Array<[string, ReturnType<typeof pick>, 'memory' | 'indexeddb']> = [
  ['file:', pick('file://', 'file:'), 'memory'],
  ['file: reporting a null origin', pick('null', 'file:'), 'memory'],
  ['a null origin on https (a sandboxed frame)', pick('null', 'https:'), 'memory'],
  ['an empty origin', pick('', 'https:'), 'memory'],
  ['https', pick('https://mail.example.com', 'https:'), 'indexeddb'],
  ['http on localhost', pick('http://localhost:5173', 'http:'), 'indexeddb'],
  ['http on 127.0.0.1', pick('http://127.0.0.1:8080', 'http:'), 'indexeddb'],
  ['http on [::1]', pick('http://[::1]:8080', 'http:'), 'indexeddb'],
  ['plain http elsewhere', pick('http://mail.example.com', 'http:'), 'memory'],
  ['http on a host that only starts with localhost', pick('http://localhost.example.com', 'http:'), 'memory'],
  ['https without IndexedDB', pick('https://mail.example.com', 'https:', false), 'memory'],
  ['http://localhost without IndexedDB', pick('http://localhost', 'http:', false), 'memory'],
  ['another scheme', pick('blob:https://mail.example.com', 'blob:'), 'memory'],
];
for (const [what, b, want] of rows) ok(b.name === want && b.persistent === (want === 'indexeddb'), `${what} → ${want}`);
ok(chooseBackend().name === 'memory', 'with no page at all (this process): memory');
{
  // https says IndexedDB, but this process has none: the store THROWS a typed
  // error, the chooser's wrapper catches it, and the grant is kept in memory.
  const b = pick('https://mail.example.com', 'https:');
  const g = new Grants('doc', b);
  ok(g.persistent === true, 'chosen for https: persistent until proved otherwise');
  await g.put('acc', grant());
  ok(b.name === 'memory' && g.persistent === false, 'the store could not open: the backend now says memory, not persistent');
  eq((await g.get('acc'))?.token, TOKEN, 'and the grant is held for the session');
  await g.forget('acc');
  eq(await g.get('acc'), null, 'forget works there too');
  const first = pick('https://mail.example.com', 'https:');
  eq(await first.get('k'), null, 'a read is the first call: null, no throw');
  ok(first.name === 'memory', 'and the fall to memory happened on the read');
  const del = pick('https://mail.example.com', 'https:');
  ok(await rejects(del.delete('k')) === null, 'a delete is the first call: a store that cannot open holds nothing, so no throw');
}
{
  const { indexedDbBackend } = await import('../mail/src/grants.ts');
  const b = indexedDbBackend();
  const e = await rejects(b.put('k', grant())) as GrantStoreError | null;
  ok(e instanceof GrantStoreError && e.kind === 'unavailable', 'the IndexedDB backend alone, with no IndexedDB: a typed error, never a quiet plaintext store');
  ok(!!e && !e.message.includes(TOKEN) && !String(e.stack).includes(TOKEN), 'whose message and stack do not hold the token');
  ok((await rejects(b.get('k'))) instanceof GrantStoreError && (await rejects(b.delete('k'))) instanceof GrantStoreError, 'get and delete throw the same typed error');
}

// ─────────────────────────────────────────────────────────────── the wrap
H('the wrap: AES-GCM under a non-extractable key');
{
  const key = await newWrapKey();
  ok(isWrapKey(key) && key.extractable === false && key.algorithm.name === 'AES-GCM' && (key.algorithm as AesKeyAlgorithm).length === 256, 'the key is AES-GCM 256 and not extractable');
  for (const fmt of ['raw', 'jwk'] as const) ok((await rejects(crypto.subtle.exportKey(fmt, key))) !== null, `exportKey('${fmt}') is refused`);
  const loose = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt', 'decrypt']);
  const wrong = await crypto.subtle.generateKey({ name: 'AES-CBC', length: 256 }, false, ['encrypt', 'decrypt']);
  ok(!isWrapKey(loose) && !isWrapKey(wrong) && !isWrapKey({}) && !isWrapKey(null), 'an extractable key, another algorithm, or a non-key is not accepted as the wrap key');

  const K1 = JSON.stringify(['doc-a', 'acc-1']), K2 = JSON.stringify(['doc-a', 'acc-2']);
  const g = { ...grant(), expires: 1_800_000_360_000, scope: 'mail' };
  const sealed = await sealGrant(key, K1, g);
  eq(await openGrant(key, K1, sealed), g, 'seal then open: the same grant');
  ok(sealed.iv.byteLength === 12, 'a 96-bit IV');
  const everyByte = Buffer.concat([Buffer.from(sealed.iv), Buffer.from(sealed.ct)]);
  ok(!everyByte.includes(Buffer.from(TOKEN)) && !everyByte.toString('latin1').includes('bearer'), 'the stored bytes hold neither the token nor any of the grant in the clear');
  ok(Object.keys(sealed).sort().join() === 'ct,iv,v', 'the record is { v, iv, ct } and nothing else');

  eq(await openGrant(key, K2, sealed), null, 'moved onto another account\'s record: does not open');
  eq(await openGrant(key, JSON.stringify(['doc-b', 'acc-1']), sealed), null, 'moved onto another document\'s record: does not open');
  eq(await openGrant(await newWrapKey(), K1, sealed), null, 'another key: does not open');
  for (const at of [0, 5, sealed.ct.byteLength - 1]) {
    const ct = sealed.ct.slice(0);
    new Uint8Array(ct)[at] ^= 1;
    eq(await openGrant(key, K1, { ...sealed, ct }), null, `one bit of the ciphertext flipped (byte ${at}): does not open`);
  }
  {
    const iv = new Uint8Array(sealed.iv); iv[0] ^= 1;
    eq(await openGrant(key, K1, { ...sealed, iv }), null, 'one bit of the IV flipped: does not open');
    eq(await openGrant(key, K1, { ...sealed, ct: sealed.ct.slice(0, sealed.ct.byteLength - 1) }), null, 'truncated: does not open');
  }
  for (const [what, rec] of [
    ['undefined', undefined], ['a string', TOKEN], ['a plaintext grant', g], ['another version', { ...sealed, v: 2 }],
    ['a short IV', { ...sealed, iv: new Uint8Array(8) }], ['an empty ciphertext', { ...sealed, ct: new ArrayBuffer(0) }],
    ['a ciphertext that is a string', { ...sealed, ct: 'x' }],
  ] as Array<[string, unknown]>) eq(await openGrant(key, K1, rec), null, `not a record (${what}): null, no throw`);
  {
    // A valid seal of something that is not a grant still does not come back.
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const aad = new TextEncoder().encode(`bento-mail/grant/v1\n${K1}`);
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, new TextEncoder().encode(JSON.stringify({ token: 'test-token-5', kind: 'cookie', obtained: 1 })));
    eq(await openGrant(key, K1, { v: 1, iv, ct }), null, 'a well-sealed record whose content is not a grant: null');
    const ct2 = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: aad }, key, new TextEncoder().encode(JSON.stringify(g)));
    eq(await openGrant(key, K1, { v: 1, iv, ct: ct2 }), g, '(and the same hand-made seal of a real grant opens: the row above tests the content check)');
  }

  const ivs = new Set<string>();
  const cts = new Set<string>();
  const t0 = performance.now();
  for (let i = 0; i < 1000; i++) {
    const s = await sealGrant(key, K1, g);
    ivs.add(Buffer.from(s.iv).toString('hex'));
    cts.add(Buffer.from(s.ct).toString('hex'));
  }
  ok(ivs.size === 1000 && cts.size === 1000, `1,000 writes of the same grant: 1,000 different IVs and ciphertexts (${(performance.now() - t0).toFixed(0)} ms)`);
  const e = await rejects(sealGrant(key, K1, { token: '', kind: 'bearer', obtained: 1 })) as Error | null;
  ok(e instanceof TypeError, 'sealing something that is not a grant is refused');
}

console.log(`\n${checks - failures}/${checks} checks passed`);
if (failures) process.exit(1);
