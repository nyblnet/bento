// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Short films of the real apps for their pages: somebody works in an example document, and the
// screen is taken picture by picture (the pointer is added, a browser does not draw it). Each
// film ends on a still of the same screen, at twice the size, which is what the page shows to
// whoever wants no motion.
//
//   node films.mjs [name ...]     into working/site-pictures/films/<name>.mp4 and .png
import { createRequire } from 'node:module'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { STORIES } from './stories.mjs'
const { chromium } = createRequire('/')('playwright')
const D = new URL('../../working/site-pictures/', import.meta.url).pathname; fs.mkdirSync(D + 'films', { recursive: true })
const want = process.argv.slice(2), b = await chromium.launch()

/** A hand that takes its time. Every movement and every letter is one picture with a length of its own,
 *  so that a film runs evenly however long the machine needs to draw it. */
const hand = (page, film) => {
  let at = [500, 330]
  const h = {
    p: page,
    /** This moment is the still that stands for the film. */
    async keep() { if (film) { await hide(h.p, true); await h.p.screenshot({ path: film.still }); await hide(h.p, false); film.kept = true } },
    async snap(ms) { if (film) await film(h.p, ms) },
    async wait(ms, real = 160) { await h.p.waitForTimeout(film ? real : ms); await h.snap(ms) },
    async to(x, y, ms = 520) { const [a, c] = at, n = Math.max(4, Math.round(ms / 33)); for (let i = 1; i <= n; i++) { const t = i / n, e = t < .5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2; await h.p.mouse.move(a + (x - a) * e, c + (y - c) * e); await h.snap(33) } at = [x, y] },
    async box(target) { return (typeof target === 'string' ? h.p.locator(target).first() : target).boundingBox() },
    async on(target, dx = .5, dy = .5, ms) { const r = await h.box(target); await h.to(r.x + r.width * dx, r.y + r.height * dy, ms); return r },
    async click(target, dx, dy, ms) { if (target) await h.on(target, dx, dy, ms); await h.snap(120); await h.p.mouse.down(); await h.snap(60); await h.p.mouse.up(); await h.wait(160) },
    async type(text, pace = 70) { for (const c of text) { await h.p.keyboard.type(c); await h.p.waitForTimeout(30); await h.snap(pace * (.6 + .8 * Math.abs(Math.sin(c.charCodeAt(0) * 7)))) } },
    async key(k, ms = 120) { await h.p.keyboard.press(k); await h.p.waitForTimeout(60); await h.snap(ms) },
    /** The show's own clock, driven by hand: sixty pictures a second. */
    async glide(seconds) { for (let i = 0; i < seconds * 60; i++) { await h.p.evaluate(() => window.bento.anim.tick(1 / 60)); await h.snap(1000 / 60) } },
  }
  return h
}
const hide = (p, on) => p.evaluate((on) => { if (window.__pointer) window.__pointer.style.display = on ? 'none' : '' }, on)
const POINTER = () => addEventListener('DOMContentLoaded', () => { const i = document.createElement('div'); i.style.cssText = 'position:fixed;left:0;top:0;z-index:2147483647;pointer-events:none;width:22px;height:26px;transform:translate(-100px,-100px)'; i.innerHTML = '<svg width="22" height="26" viewBox="0 0 22 26"><path d="M3 2v18.5l4.9-4.3 3.1 7.2 3.4-1.5-3.1-7h6.6z" fill="#0D1B2E" stroke="#fff" stroke-width="1.6" stroke-linejoin="round"/></svg>'; document.documentElement.append(i); window.__pointer = i; const f = (e) => { if (!i.isConnected || document.fullscreenElement && !document.fullscreenElement.contains(i)) (document.fullscreenElement || document.documentElement).append(i); i.style.transform = `translate(${e.clientX - 3}px,${e.clientY - 2}px)` }; addEventListener('mousemove', f, true); addEventListener('pointermove', f, true); addEventListener('dragover', f, true) })

for (let i = 0, all = Object.entries(STORIES).filter(([n]) => !want.length || want.includes(n)); i < all.length; i += 2) await Promise.all(all.slice(i, i + 2).map(async ([name, s]) => {
  const [w, h] = s.size ?? [1024, 640], c = await b.newContext({ viewport: { width: w, height: h }, deviceScaleFactor: 2, colorScheme: 'light', locale: 'en-US' })
  await c.route(/^https?:/, (r) => r.abort()); await c.addInitScript(() => localStorage.setItem('bento-theme', 'light')); if (s.act) await c.addInitScript(POINTER)
  let p = await c.newPage(); p.setDefaultTimeout(30_000); p.on('pageerror', (e) => console.log(name, 'page:', e.message)); await p.goto(`file://${D}out/${s.file}.html`); await p.waitForTimeout(1500)
  try {
    p = (await s.before?.(p, hand(p), c)) ?? p
    if (s.act) {
      const dir = `${D}films/${name}/`, list = []; let ms = 0; fs.mkdirSync(dir, { recursive: true }); for (const f of fs.readdirSync(dir)) fs.unlinkSync(dir + f)
      const film = async (page, t) => { const f = `${String(list.length + 1).padStart(4, '0')}.jpg`; await page.screenshot({ path: dir + f, type: 'jpeg', quality: 94 }); list.push(`file '${f}'\nduration ${(t / 1000).toFixed(4)}`); ms += t }
      film.still = `${D}films/${name}.png`
      await s.act(p, hand(p, film)); fs.writeFileSync(dir + 'list.txt', `${list.join('\n')}\nfile '${String(list.length).padStart(4, '0')}.jpg'\n`)
      const W = s.out ?? 1440
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-i', dir + 'list.txt', '-vf', `fps=${s.fps ?? 30},scale=${W}:${Math.round(W * h / w / 2) * 2}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'veryslow', '-crf', String(s.crf ?? 27), ...(s.keys ? ['-g', String(s.keys), '-bf', '0'] : []), '-movflags', '+faststart', '-an', `${D}films/${name}.mp4`])
      console.log(name, list.length, 'pictures', (ms / 1000).toFixed(1), 's', Math.round(fs.statSync(`${D}films/${name}.mp4`).size / 1000), 'KB')
    }
    if (!s.keeps) { await hide(p, true); await p.screenshot({ path: `${D}films/${name}.png` }) }
  } catch (e) { process.exitCode = 1; console.log('✗', name, e.message.slice(0, 300)); await p.screenshot({ path: `${D}films/${name}.png` }).catch(() => {}) }
  await c.close()
}))
await b.close()
