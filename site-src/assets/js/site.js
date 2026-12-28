/* SPDX-License-Identifier: MIT · bento.page: the bar, the menu, copy buttons, and the three example documents in their real apps.
   Nothing here is sent anywhere. */
(() => {
  const root = document.documentElement, $ = (s, e = document) => e.querySelector(s), $$ = (s, e = document) => [...e.querySelectorAll(s)]
  const bar = $('.bar')
  // the bar takes the light of what it stands over; the film sets it for itself
  const tone = () => { const y = bar.offsetHeight / 2, s = $$('[data-tone]').findLast((e) => e.getBoundingClientRect().top <= y); if (!s || s.dataset.tone === 'film') return; bar.classList.toggle('dark', s.dataset.tone === 'dark'); bar.classList.toggle('solid', s.dataset.tone === 'light' && scrollY > 8) }
  let due = 0; addEventListener('scroll', () => { due ||= requestAnimationFrame(() => { due = 0; tone() }) }, { passive: true }); addEventListener('resize', tone); tone()

  // what only stands far below is fetched once the first view is there
  const late = () => root.classList.add('late'); document.readyState === 'complete' ? late() : addEventListener('load', () => setTimeout(late, 200))

  // the menu on a phone
  const sheet = $('.sheet')
  if (sheet) { $('.menu').onclick = () => sheet.showModal(); $('.x', sheet).onclick = () => sheet.close(); sheet.addEventListener('click', (e) => { if (e.target.closest('a')) sheet.close() }) }

  $$('.copy').forEach((b) => { b.onclick = async () => { const t = $('code, q', b.parentElement).textContent.trim(); try { await navigator.clipboard.writeText(t); b.textContent = 'Copied' } catch { const r = document.createRange(); r.selectNodeContents($('code, q', b.parentElement)); getSelection().removeAllRanges(); getSelection().addRange(r); b.textContent = 'Selected' } setTimeout(() => { b.textContent = 'Copy' }, 1800) } })

  // the change that Ingrid makes arrives on the other screen, once, when both can be seen
  const pair = $('#pair'); if (pair) new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); Promise.all($$('img', pair).map((i) => i.decode().catch(() => {}))).then(() => setTimeout(() => pair.classList.add('done'), 1100)) } }, { threshold: .6 }).observe(pair)

  // the films: one plays when it comes into view, once; the button stops it and plays it again
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  $$('.demo').forEach((d) => {
    const v = $('video', d), b = $('.again', d); if (!v) return
    const say = (t) => { b.firstChild.data = t }, start = () => { v.src ||= v.dataset.film; if (v.ended) v.currentTime = 0; v.play().catch(() => {}) }
    v.onplaying = () => { d.classList.add('on', 'run'); say('Pause') }; v.onpause = () => { d.classList.remove('run'); say(v.ended ? 'Play again' : 'Play') }
    b.onclick = () => { v.paused ? start() : v.pause() }
    if (!calm) new IntersectionObserver((e, o) => { if (e[0].isIntersecting) { o.disconnect(); start() } }, { threshold: .6 }).observe(d)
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
    const html = await new Blob(parts).text(), json = (await doc.text()).trim().replace(/</g, '\\u003c')
    return made[k] = URL.createObjectURL(new Blob([html.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/, () => `<script type="application/bento+json" id="bento-doc">\n${json}\n</scr` + 'ipt>')], { type: 'text/html' }))
  }
  const LOCAL = location.protocol === 'file:' || root.hasAttribute('data-try')
  const show = async (k) => {
    now = k; $$('.tab', dlg).forEach((t) => t.setAttribute('aria-selected', t.dataset.app === k)); $$('iframe', dlg).forEach((f) => f.classList.toggle('on', f.dataset.app === k && f.dataset.up === '1'))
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
      dlg.innerHTML = `<div class="top"><div role="tablist" aria-label="Documents" style="display:flex">${Object.entries(APPS).map(([a, d]) => `<button class="tab" type="button" role="tab" data-app="${a}">${d.short}<span>.bento.html</span></button>`).join('')}</div><button class="btn sm line take" type="button">Take this file with you</button><button class="btn sm x" type="button">Close</button></div><div class="room"><p role="status"></p><i></i></div>`
      document.body.append(dlg); $('.x', dlg).onclick = () => dlg.close(); $$('.tab', dlg).forEach((t) => { t.onclick = () => show(t.dataset.app) }); if (LOCAL) $('.take', dlg).hidden = true
      $('.take', dlg).onclick = async () => { const a = document.createElement('a'); a.href = await file(now); a.download = `${APPS[now].name}.bento.html`; a.click() }
    }
    dlg.showModal(); show(k)
  }
  document.addEventListener('click', (e) => { const b = e.target.closest('[data-live]'); if (!b || !APPS[b.dataset.live] || e.metaKey || e.ctrlKey || e.shiftKey) return; e.preventDefault(); open(b.dataset.live) })
})()
