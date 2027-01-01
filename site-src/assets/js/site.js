/* SPDX-License-Identifier: MIT · bento.page: the bar, the menu, copy buttons, and the three example documents in their real apps.
   Nothing here is sent anywhere. */
(() => {
  const root = document.documentElement, $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)]
  const bar = $('.bar')
  // the bar takes the light of what it stands over, and has a ground of its own as soon as text passes under it
  const tone = () => {
    const y = bar.offsetHeight / 2, s = $$('[data-tone]').findLast((e) => e.getBoundingClientRect().top <= y); if (!s) return
    const r = s.getBoundingClientRect(), film = s.dataset.tone === 'film' && !root.classList.contains('flat'); if (film && r.bottom >= innerHeight - 6) return // film.js sees to it
    if (!film) bar.classList.toggle('dark', /dark|film/.test(s.dataset.tone))
    bar.classList.toggle('sky', film || s.dataset.tone === 'sky'); bar.classList.toggle('ground', film || (r.top < 0 && scrollY > 8))
  }

  // The train is a picture of its own. A page says where its nose is, in pixels of the screen, and it stands on the
  // viaduct there: the viaduct is a shallow arc, painted 2000 by 1125, and lies in its box as object-fit lays it.
  const rail = (box, train, nose) => {
    const w = box.offsetWidth, h = box.offsetHeight, s = Math.max(w / 2000, h / 1125), k = s * 2000 / 2880, x = nose - 524 * k, u = (x - (w - 2000 * s) / 2) / (2000 * s), y = h - 1125 * s + 1125 * s * (.7925 - .018 * Math.sin(Math.PI * u)), a = -Math.atan(.018 * 1125 * Math.PI / 2000 * Math.cos(Math.PI * u))
    train.style.width = `${(1480 * k).toFixed(1)}px`; train.style.transform = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px) rotate(${a.toFixed(5)}rad) translate(${(-542 * k).toFixed(1)}px,${(-42 * k).toFixed(1)}px)`; train.style.visibility = 'visible'
  }
  window.__rail = rail
  // at the end of a page it crosses once more while the reader arrives
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const trains = $$('.last .rail').map((b) => () => { const r = b.getBoundingClientRect(); if (r.top < innerHeight && r.bottom > 0) rail(b, $('.train', b), b.offsetWidth * (calm ? .62 : Math.min(1, Math.max(0, (innerHeight - r.top) / (innerHeight * .4 + r.height))) * 1.32 - .3)) })
  const moved = () => { tone(); trains.forEach((t) => t()) }
  let due = 0; addEventListener('scroll', () => { due ||= requestAnimationFrame(() => { due = 0; moved() }) }, { passive: true }); addEventListener('resize', moved); moved()

  // the two letters that only stand far below are fetched when somebody goes there
  const late = () => root.classList.add('late'); if (scrollY > 0) late(); else for (const t of ['scroll', 'wheel', 'touchstart', 'keydown']) addEventListener(t, late, { once: true, passive: true })

  // the menu on a phone
  const sheet = $('.sheet')
  if (sheet) { $('.menu').onclick = () => sheet.showModal(); $('.x', sheet).onclick = () => sheet.close(); sheet.addEventListener('click', (e) => { if (e.target.closest('a')) sheet.close() }) }

  $$('.copy').forEach((b) => { b.onclick = async () => { const t = $('code, q', b.parentElement).textContent.trim(); try { await navigator.clipboard.writeText(t); b.textContent = 'Copied' } catch { const r = document.createRange(); r.selectNodeContents($('code, q', b.parentElement)); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = 'Selected' } setTimeout(() => { b.textContent = 'Copy' }, 1800) } })

  // Pictures further down are fetched when they are a screen away; each has its size from the start, so nothing moves.
  // (Those of the film are fetched by film.js.) A row that is moved sideways is fetched whole.
  const bring = (i) => { if (!i.dataset.src) return; for (const s of i.parentElement.tagName === 'PICTURE' ? $$('[data-srcset]', i.parentElement) : []) { s.srcset = s.dataset.srcset; delete s.dataset.srcset } i.src = i.dataset.src; delete i.dataset.src }
  const far = $$('img[data-src]').filter((i) => !i.closest('.stage')), near = new IntersectionObserver((seen) => { for (const e of seen) if (e.isIntersecting) { near.unobserve(e.target); (e.target.tagName === 'IMG' ? [e.target] : $$('img', e.target)).forEach(bring) } }, { root: document, rootMargin: '100% 0px' })
  new Set(far.map((i) => i.closest('ul') ?? i)).forEach((e) => near.observe(e)); addEventListener('beforeprint', () => far.forEach(bring))

  // the change that Ingrid makes arrives on the other screen, once, when both can be seen
  const pair = $('#pair'); if (pair) new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); Promise.all($$('img', pair).map((i) => { bring(i); return i.decode().catch(() => {}) })).then(() => setTimeout(() => pair.classList.add('done'), 1100)) } }, { threshold: .6 }).observe(pair)

  // a link to the skill opens the part of the page it is in
  const unfold = () => { const d = location.hash.length > 1 && document.getElementById(location.hash.slice(1)); if (d?.tagName === 'DETAILS') { d.open = true; d.scrollIntoView() } }; addEventListener('hashchange', unfold); unfold()

  // the films: one plays when it comes into view, once; the button stops it and plays it again
  $$('.demo').forEach((d) => {
    const v = $('video', d), b = $('.again', d); if (!v) return
    // Fetched whole and played from memory: Safari plays, and every browser jumps about in, only what a server
    // hands out in pieces, and not every server does. From the disk, where nothing can be fetched, straight.
    let got = null
    const fetched = () => got ??= fetch(v.dataset.film).then((r) => { if (!r.ok) throw 0; return r.blob() }).then((f) => new Promise((yes, no) => { v.onloadeddata = yes; v.onerror = no; v.preload = 'auto'; v.src = URL.createObjectURL(new Blob([f], { type: 'video/mp4' })) })).catch(() => { v.preload = 'auto'; v.src = v.dataset.film })
    const say = (t) => { b.firstChild.data = t }, start = () => fetched().then(() => { if (v.ended) v.currentTime = 0; return v.play() }).catch(() => {})
    v.onplaying = () => { d.classList.add('on', 'run'); say('Pause') }; v.onpause = () => { d.classList.remove('run'); say(v.ended ? 'Play again' : 'Play') }
    b.onclick = () => { v.paused ? start() : v.pause() }
    if (!calm) new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); start() } }, { threshold: .6 }).observe(d)
    // out of sight it stops, and goes on when it is seen again; one that somebody stopped stays as it is
    let left = false; new IntersectionObserver((e) => { const seen = e.at(-1).isIntersecting; if (!seen && !v.paused) { left = true; v.pause() } else if (seen && left) { left = false; start() } }).observe(d)
    // the one with a handle: it goes along while the film plays, and the film goes along when it is pulled
    const r = $('input[type=range]', d); if (!r) return
    const [a, b1, c, e1] = d.dataset.stops.split(' ').map(Number), even = (u, k) => u < .5 ? (2 * u) ** k / 2 : 1 - (2 - 2 * u) ** k / 2, part = (t, x, y) => even(Math.min(1, Math.max(0, (t - x) / (y - x))), 1 / .6)
    // the glide itself starts and ends slowly; under a hand it should answer evenly
    const when = (u) => u < 1 ? a + even(u, .6) * (b1 - a) : u < 2 ? c + even(u - 1, .6) * (e1 - c) : e1 + .1, where = (t) => part(t, a, b1) + part(t, c, e1)
    const tell = () => { const u = +r.value; r.style.setProperty('--u', u / 2); r.setAttribute('aria-valuetext', Math.abs(u - Math.round(u)) < .03 ? `Slide ${Math.round(u) + 1}` : `Between slide ${Math.floor(u) + 1} and slide ${Math.floor(u) + 2}`) }
    let want = null; const seek = () => { if (want === null || v.seeking || v.readyState < 1) return; const t = want; want = null; v.currentTime = t; d.classList.add('on') }
    v.addEventListener('seeked', seek); v.addEventListener('loadedmetadata', seek)
    const pull = () => { fetched(); v.pause(); d.classList.add('mine'); want = when(+r.value); tell(); seek() }
    r.oninput = pull; r.onkeydown = (k) => { const s = { ArrowRight: .1, ArrowUp: .1, ArrowLeft: -.1, ArrowDown: -.1 }[k.key]; if (s) { k.preventDefault(); r.value = Math.round((+r.value + s) * 10) / 10; pull() } }
    const follow = () => { if (v.paused) return; r.value = where(v.currentTime); tell(); requestAnimationFrame(follow) }; v.addEventListener('playing', () => { want = null; follow() }); tell()
  })

  // ---- the documents of the pictures, opened in the released apps
  const APPS = JSON.parse($('#live-apps')?.textContent || '{}'), made = {}
  let dlg = null, now = null
  /** The app's file with the document in it: exactly what somebody would send you. */
  const file = async (k, tell) => {
    if (made[k]) return made[k]
    const a = APPS[k], [shell, doc] = await Promise.all([fetch(a.file), fetch(a.doc)]); if (!shell.ok || !doc.ok) throw new Error('not there')
    const rd = shell.body.getReader(), parts = []; let n = 0
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; tell?.(n / a.bytes) }
    const html = await new Blob(parts).text(), json = (await doc.text()).trim().slice(0, -1).replace(/</g, '\\u003c') + `,"docId":"${crypto.randomUUID()}"}` // a file that is made here gets its number here (docs/PLATFORM.md)
    return made[k] = URL.createObjectURL(new Blob([html.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/, () => `<script type="application/bento+json" id="bento-doc">\n${json}\n</scr` + 'ipt>')], { type: 'text/html' }))
  }
  const LOCAL = location.protocol === 'file:' || root.hasAttribute('data-try')
  const show = async (k) => {
    now = k; $$('.tab', dlg).forEach((t) => t.setAttribute('aria-pressed', t.dataset.app === k)); $$('iframe', dlg).forEach((f) => f.classList.toggle('on', f.dataset.app === k && f.dataset.up === '1'))
    if ($(`iframe[data-app=${k}]`, dlg)) return
    const room = $('.room', dlg), say = $('p', room), line = $('i', room); say.textContent = `Opening bento/${k}`; line.style.transform = 'scaleX(0)'
    try {
      const src = LOCAL ? `try/${k}.html` : await file(k, (t) => { if (now === k) line.style.transform = `scaleX(${Math.min(1, t)})` })
      if ($(`iframe[data-app=${k}]`, dlg)) return
      const f = document.createElement('iframe'); f.dataset.app = k; f.title = `bento/${k}, with ${APPS[k].name} open`; f.allow = 'fullscreen; clipboard-read; clipboard-write'; f.src = src; f.onload = () => { f.dataset.up = '1'; f.classList.toggle('on', now === k) }; room.append(f)
    } catch { if (now === k) { say.innerHTML = `The app could not be fetched. <a href="/${k}/">Open bento/${k}</a> instead.` } }
  }
  const open = (k) => {
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'live'; dlg.setAttribute('aria-label', 'The documents in their real apps')
      dlg.innerHTML = `<div class="top"><div role="group" aria-label="Documents" style="display:flex">${Object.entries(APPS).map(([a, d]) => `<button class="tab" type="button" data-app="${a}">${d.short}<span>.bento.html</span></button>`).join('')}</div><button class="btn sm line take" type="button">Take this file with you</button><button class="btn sm x" type="button">Close</button></div><div class="room"><p role="status"></p><i></i></div>`
      document.body.append(dlg); $('.x', dlg).onclick = () => dlg.close(); $$('.tab', dlg).forEach((t) => { t.onclick = () => show(t.dataset.app) }); if (LOCAL) $('.take', dlg).hidden = true
      $('.take', dlg).onclick = async () => { const a = document.createElement('a'); a.href = await file(now); a.download = `${APPS[now].name}.bento.html`; a.click() }
    }
    dlg.showModal(); show(k)
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-live]'); if (!b || !APPS[b.dataset.live] || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(b.dataset.live) })
})()
