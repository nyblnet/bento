import os
MK='<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#16273E"/><rect x="5" y="5" width="7" height="22" rx="2.5" fill="#5E7699"/><rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/><rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/></svg>'
def late(h): return h.replace(' srcset="',' data-srcset="').replace(' src="',' data-src="')
def pic(m,d,alt,extra=''): return f'<picture><source media="(max-width: 860px)" srcset="img/{m}.avif"><img src="img/{d}.avif" alt="{alt}" decoding="async"{extra}></picture>'
HTML=r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>bento: presentations, notes and spreadsheets, one file each</title>
<meta name="robots" content="noindex">
<link rel="preload" as="image" href="img/slides-light.avif" type="image/avif" media="(min-width: 861px)">
<link rel="preload" as="font" type="font/woff2" href="fonts/Fraunces-560.woff2" crossorigin>
<link rel="preload" as="font" type="font/woff2" href="fonts/InstrumentSans.woff2" crossorigin>
<link rel="stylesheet" href="base.css">
<style>
html { background: var(--cream); color: var(--ink) }
.bar .brand i { color: #D9604A }
.bar { transition: color .3s } .bar .btn { background: var(--ink); color: #fff; transition: background .3s, color .3s } .bar .btn:hover { background: #1D3351 }
.bar.on { color: #fff } .bar.on .btn { background: var(--cream); color: var(--ink) } .bar.on .btn:hover { background: #fff } .bar.on .brand i { color: var(--peach) } .bar.on .brand rect:first-child { fill: #27425F }
.film { height: 620vh; position: relative }
.stage { position: sticky; top: 0; height: 100vh; height: 100svh; overflow: hidden; isolation: isolate }
.lead { position: absolute; z-index: 1; left: clamp(22px, 2.8vw, 40px); right: clamp(22px, 2.8vw, 40px); top: clamp(96px, 11.4vh, 128px); display: grid; grid-template-columns: minmax(0, 1.72fr) minmax(0, 1fr); gap: 24px 64px; align-items: end; will-change: transform }
.lead h1 { font-size: clamp(42px, 5.55vw, 104px); letter-spacing: -.026em; text-wrap: pretty }
.lead p { font-size: clamp(17px, 1.25vw, 20px); line-height: 1.5; color: #45556B; max-width: 27em; text-wrap: balance }
.acts { display: flex; gap: 10px; margin-top: 22px }
.prime { background: var(--ink); color: #fff } .prime:hover { background: #1D3351 }
.quiet { background: transparent; color: var(--ink); box-shadow: inset 0 0 0 1px rgba(13, 27, 46, .22) } .quiet:hover { background: rgba(13, 27, 46, .06) }

/* the box is the mark. Its two dividing lines are the only things that move. */
.box { position: absolute; inset: 0; z-index: 2; background: radial-gradient(130% 120% at 18% 0%, #20375A 0%, #14243B 46%, #0D1A2D 100%); will-change: clip-path }
.tile { position: absolute; z-index: 3; left: 0; top: 0; overflow: hidden; will-change: transform, width, height; contain: strict }
.tile::after { content: ''; position: absolute; inset: 0; border-radius: inherit; pointer-events: none; box-shadow: inset 0 1px 0 rgba(255, 255, 255, .4), inset 0 0 0 1px rgba(255, 255, 255, .1); z-index: 9 }
.win { z-index: 1 } #s1 { z-index: 2 }
#steel { background: linear-gradient(165deg, #5B7397 0%, #4D6488 42%, #3E5373 100%); color: #fff }
#peach { background: linear-gradient(165deg, #FFC5B2 0%, #FF9E8A 45%, #EE8068 100%) }
#cream { background: linear-gradient(165deg, #FFFDF8 0%, #F1EADC 50%, #DFD6C2 100%) }
@keyframes rise { from { opacity: 0; translate: 0 46px } }
.win { animation: rise 1.1s var(--ease) both .1s; position: absolute; left: 0; top: 0; transform-origin: 0 0; will-change: transform, opacity; border-radius: 14px; overflow: hidden; background: #fff }
picture { display: contents }
.win img { width: 100%; height: auto }
.shade { animation: rise 1.1s var(--ease) both .1s; position: absolute; left: 0; top: 0; transform-origin: 0 0; border-radius: 14px; box-shadow: 0 34px 80px rgba(13, 27, 46, .38), 0 8px 22px rgba(13, 27, 46, .18), 0 0 0 1px rgba(13, 27, 46, .08) }
.txt { position: absolute; left: 0; top: 0; width: max-content; padding: 20px 0 0 var(--px, 26px); transform-origin: 0 0; will-change: transform, opacity }
.txt h2 { font: 650 27px/1.25 'Instrument Sans', system-ui, sans-serif; letter-spacing: -.022em; white-space: nowrap } .txt h2 i { font-style: normal; opacity: .6 }
.say { position: absolute; right: var(--px, 26px); top: 20px; height: 58px; max-width: 25em; display: flex; align-items: flex-end; text-align: right; font-size: 17px; line-height: 1.4; opacity: 0; text-wrap: balance; will-change: opacity }
.state { font-size: 14.5px; line-height: 1.35; font-weight: 600; white-space: nowrap; display: flex; align-items: center; gap: 8px; margin-bottom: 3px } .state i { width: 8px; height: 8px; border-radius: 50%; border: 1.6px solid currentColor } .state.out i { background: currentColor }
.vert { display: none }
.low { position: absolute; left: var(--px, 24px); bottom: 24px; right: 20px; font-size: 16px; line-height: 1.45; text-wrap: pretty; opacity: 0; will-change: opacity }
.mini { position: absolute; z-index: 3; border-radius: 6px; object-fit: cover; object-position: 50% 0; visibility: hidden }

.end { position: relative }
.fin { position: absolute; z-index: 1; left: 0; right: 0; top: var(--ft, 40%); padding: 0 24px; text-align: center; opacity: 0; will-change: opacity, transform }
.fin h2 { font-size: clamp(36px, 4.6vw, 80px) } .fin > p { font-size: clamp(16.5px, 1.3vw, 20px); color: #45556B; max-width: 33em; margin: 14px auto 0; text-wrap: balance } .fin .acts { justify-content: center; margin-top: 34px }
.files { list-style: none; padding: 0; display: flex; justify-content: center; gap: 0; margin: 40px auto 0; width: max-content; max-width: 100%; text-align: left; font-size: 15px; line-height: 1.45 }
.files li { display: flex; align-items: center; gap: 16px; padding: 4px clamp(18px, 2.6vw, 38px) } .files li + li { border-left: 1px solid rgba(13, 27, 46, .14) } .files b { display: block; font-weight: 600 } .files span { color: #45556B; font-size: 14.5px }
.fin .fine { font-size: 15px; margin-top: 18px } .fine span { display: inline-block }
.files i { flex: none; width: 39px; height: 30px; border-radius: 7.5px; box-shadow: inset 0 0 0 1px rgba(13, 27, 46, .1) } .files .st { width: 21px; height: 44px; margin: 0 9px }

@media (max-width: 860px) {
  .lead { left: 20px; right: 20px; top: 84px; grid-template-columns: 1fr; gap: 14px } .lead h1 { font-size: clamp(36px, 10.9vw, 52px); text-wrap: balance } .lead p { font-size: 16.5px }
  .acts { max-width: 380px } .acts .btn { padding: 0 18px } .acts .prime { flex: 1 } .acts small { display: none } .lead .acts { margin-top: 18px }
  .txt { padding: 16px 0 0 var(--px, 16px) } .txt h2 { font-size: 23px; line-height: 1.3 } .state { font-size: 14px } .say { left: var(--px, 16px); right: auto; top: 71px; width: calc((100vw - 24px) * .9 - 37px); max-width: none; height: auto; text-align: left; font-size: 15px; line-height: 1.36 }
  .low, .mini { display: none } .vert { display: grid; place-items: center; position: absolute; inset: 0; writing-mode: vertical-rl; font-size: 13.5px; font-weight: 650; letter-spacing: .01em; opacity: 0 }
  .files { flex-direction: column; width: auto; max-width: 320px; margin-top: 26px; font-size: 13.5px } .files span { font-size: 13.5px } .files li { padding: 11px 0; gap: 16px } .files li + li { border-left: 0; border-top: 1px solid rgba(13, 27, 46, .14) } .files .st { height: 38px; width: 19px; margin: 0 10px } .fin .acts { margin: 24px auto 0 }
}
</style>
<noscript><style>.film { height: auto !important } .stage { position: relative !important; height: auto !important; min-height: 100vh; padding-bottom: 60px } #get, .menu, [data-live], .stage noscript ~ * { display: none !important } #top { position: relative !important } .lead { position: relative !important; inset: 0 !important; margin: 0 40px; padding-top: 112px } .plain { margin-top: 48px } @media (max-width: 860px) { .lead { margin: 0 20px } } .stage noscript { display: block } .plain { display: block; width: min(1120px, 100% - 40px); height: auto; margin: 46px auto 0 !important; border-radius: 14px; box-shadow: 0 30px 80px rgba(13, 27, 46, .3) }</style></noscript>
</head>
<body>
<main>
<section class="film" id="film" aria-label="The box">
  <div class="stage" id="stage">
    <header class="bar" id="bar">
      <a class="brand" href="#">@MK@<span>bento<i>/</i>.</span></a>
      <nav aria-label="Main"><a href="#">Apps</a><a href="#">Security</a><a href="#">Help</a><a href="https://github.com/nyblnet/bento">GitHub</a></nav>
      <div class="end"><a class="btn sm" id="get" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download<span class="lg">bento/slides</span></a><button class="menu" aria-label="Menu"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7.5h16M3 14.5h16"/></svg></button></div>
    </header>
    <div id="top" style="position:absolute;inset:0;z-index:1;will-change:transform">
      <div class="lead" id="lead">
        <h1>Presentations, notes and numbers. One file each.</h1>
        <div><p>An office suite made of files. Presentations today, notes and spreadsheets next. Each document has its viewer and its editor inside. Free, open source, no account.</p>
        <div class="acts"><button class="btn prime" type="button" data-live>Try bento/slides</button><a class="btn quiet" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download <small>one file, 855 KB</small></a></div></div>
      </div>
    </div>
    <noscript><img class="plain" src="img/slides-light.avif" width="1440" height="800" alt="bento/slides with a deck open"></noscript>
    <div class="box" id="box"></div>
    <div class="tile" id="steel">
      <div class="shade" id="sh0" style="background:#fff"></div><div class="win" id="s1">@SPACE@</div><div class="win" id="s0"><img src="img/space-620.avif" alt="" decoding="async"></div>
      <img class="mini" id="m0" data-src="img/t-space-620.avif" alt=""><div class="txt" id="t0"><span class="state"><i></i>Coming next</span><h2>bento<i>/</i>spaces</h2></div><p class="say" id="y0">Notes, a wiki and a tracker, with the search over all of them in the same file.</p><b class="vert" id="v0" aria-hidden="true">spaces, coming next</b><p class="low" id="l0" aria-hidden="true">Notes, a wiki and a tracker, with the search over all of them in the same file.</p>
    </div>
    <div class="tile" id="peach">
      <div class="shade" id="sh1"></div><div class="win" id="p1">@DECK@</div>
      <img class="mini" id="m1" data-src="img/t-slides.avif" alt=""><div class="txt" id="t1"><span class="state out"><i></i>Out now</span><h2>bento<i>/</i>slides</h2></div><p class="say" id="y1">The presenter is in the file. Whoever you send it to can show it, or go on working in it.</p><b class="vert" id="v1" aria-hidden="true">slides, out now</b><p class="low" id="l1" aria-hidden="true">The presenter is in the file. Whoever you send it to can show it, or go on working in it.</p>
    </div>
    <div class="tile" id="cream">
      <div class="shade" id="sh2"></div><div class="win" id="d1">@BOOK@</div>
      <img class="mini" id="m2" data-src="img/t-book.avif" alt=""><div class="txt" id="t2"><span class="state"><i></i>Coming next</span><h2>bento<i>/</i>dash</h2></div><p class="say" id="y2">Formulas, pivots and charts that recalculate as you type, all in the same file.</p><b class="vert" id="v2" aria-hidden="true">dash, coming next</b><p class="low" id="l2" aria-hidden="true">Formulas, pivots and charts that recalculate as you type, all in the same file.</p>
    </div>
    <div class="fin" id="fin"><h2>An office you can keep.</h2><p>Copy a document, archive it, keep it in any folder. It opens in any modern browser, with or without us.</p><ul class="files">@FILES@</ul><div class="acts"><button class="btn prime" type="button" data-live>Try bento/slides</button><a class="btn quiet" href="#">Download <small>one file, 855 KB</small></a></div><p class="fine"><span>Open source, MIT licence.</span> <span>Every update is signed.</span></p></div>
  </div>
</section>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id), film = $('film'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), io = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2, lin = (p, a, b) => clamp((p - a) / (b - a)), at = (p, a, b) => io(lin(p, a, b)), mix = (a, b, t) => a + (b - a) * t
  const show = (el, o) => { el.style.opacity = o.toFixed(3); el.style.visibility = o < .004 ? 'hidden' : '' }
  let vw, vh, M, hero, W, say = 126, cur = 0, raf = 0
  // the two lines, at each stop: V, the upright one, and H, the level one, in parts of the box
  const V = () => M ? [.4, .1, .9, .1] : [.352, Math.max(.19, 228 / vw), 1 - Math.max(.19, 228 / vw), Math.max(.19, 228 / vw)], HH = () => { const k = M ? Math.max(.125, 88 / (vh - 80)) : Math.max(.135, 104 / (vh - 90)); return M ? [.55, 1 - k, .5, k] : [.53, 1 - k, .5, k] }
  const STOP = [[.1, .2], [.36, .46], [.6, .7]] // when the lines travel: mark → slides → spaces → dash
  const measure = () => {
    vw = innerWidth; vh = $('stage').clientHeight; M = vw <= 860
    const m = M ? 14 : clamp(vw * .0167, 16, 28), y = $('lead').offsetTop + $('lead').offsetHeight + (M ? 26 : clamp(vh * .042, 28, 48))
    hero = { x: m, y, w: vw - 2 * m, h: M ? Math.max(430, vh - y - 14) : Math.max(760, vh * .9), r: M ? 34 : 46, pad: M ? 12 : 22, gap: M ? 9 : 16, tr: M ? 17 : 25, nav: 0 }
    W = M ? { w: 390, h: 900 } : { w: 1440, h: 800 }
    for (const id of ['s1', 'p1', 'd1']) { $(id).style.width = W.w + 'px'; $(id).style.height = tall(id) + 'px' }
    $('s0').style.width = '620px'; $('s0').style.height = '900px'
    say = Math.max(...[0, 1, 2].map((n) => $('y' + n).offsetTop + $('y' + n).offsetHeight)) + 16
    paint(cur)
  }
  const tall = (id) => M ? 900 : id === 's1' ? 1140 : id === 's0' ? 900 : 800
  const line = (p, a) => { let v = a[0]; STOP.forEach(([s, e], i) => { v = mix(v, a[i + 1], at(p, s, e)) }); return v }
  const put = (el, sh, x, y, s, w, h, o = 1) => { el.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px) scale(${s.toFixed(4)})`; show(el, o); if (sh) { sh.style.width = w + 'px'; sh.style.height = h + 'px'; sh.style.transform = el.style.transform; show(sh, o) } }
  function paint(p) {
    const open = at(p, 0, .1), shut = at(p, .83, .925), side = M ? 84 : 128
    const full = { x: 0, y: 0, w: vw, h: vh, r: 0, pad: M ? 12 : 18, gap: M ? 9 : 16, tr: M ? 20 : 26, nav: M ? 48 : 52 }, logo = { x: vw / 2 - side / 2, y: Math.max(M ? 76 : 86, vh * (M ? .115 : .21)), w: side, h: side, r: side * 7 / 32, pad: side * 5 / 32, gap: side * 2 / 32, tr: side * 2.5 / 32, nav: 0 }, B = {}
    for (const k of Object.keys(full)) B[k] = mix(mix(hero[k], full[k], open), logo[k], shut)
    $('top').style.transform = `translateY(${(-(hero.y - 0) * open).toFixed(1)}px)`; $('top').style.visibility = open === 1 ? 'hidden' : 'visible'; $('bar').classList.toggle('on', open > .86 && shut < .12)
    $('box').style.clipPath = `inset(${B.y.toFixed(2)}px ${(vw - B.x - B.w).toFixed(2)}px ${(vh - B.y - B.h).toFixed(2)}px ${B.x.toFixed(2)}px round ${B.r.toFixed(2)}px)`
    const v = mix(line(p, V()), 8 / 22, shut), h = mix(line(p, HH()), .5, shut), ix = B.x + B.pad, iy = B.y + B.pad + B.nav, iw = B.w - 2 * B.pad, ih = B.h - 2 * B.pad - B.nav, g = B.gap / 2, X = iw * v, Y = ih * h
    const R = { steel: [ix, iy, X - g, ih], peach: [ix + X + g, iy, iw - X - g, Y - g], cream: [ix + X + g, iy + Y + g, iw - X - g, ih - Y - g] }
    for (const k in R) { const [x, y, w, hh] = R[k], e = $(k); e.style.transform = `translate(${x.toFixed(2)}px,${y.toFixed(2)}px)`; e.style.width = Math.max(0, w).toFixed(2) + 'px'; e.style.height = Math.max(0, hh).toFixed(2) + 'px'; e.style.borderRadius = B.tr.toFixed(2) + 'px' }
    // how much each app holds the page
    const on1 = at(p, .1, .2) * (1 - at(p, .36, .46)), on0 = at(p, .36, .46) * (1 - at(p, .6, .7)), on2 = at(p, .6, .7), gone = 1 - lin(p, .838, .885)
    const inset = M ? 14 : 30, head = M ? 78 : 92, room = 1 - lin(p, .1, .16), px = Math.max(M ? 14 : 24, 0)
    // The windows are never cut and never leave: at rest a compartment holds its document small and whole, and open it holds it large.
    const seat = (id, sh, r, on, W0, H0, vis, lead) => {
      const el = $(id), [, , w, hh] = r, u = 1 - lin(hh, M ? 104 : 130, M ? 144 : 300), flat = lin(u, 0, .55), lift = lin(u, .5, 1), slim = M ? lin(w, 96, 124) : 1, top = mix(M ? mix(78, 58, room) : head, M ? say : head, on)
      const sCol = (w - 2 * px) / W0, sRow = Math.max(.01, (hh - 2 * (M ? 12 : 14)) / (M ? 560 : 800)), sOpen = M || lead === 's1' ? (w - 2 * inset) / W0 : Math.min((w - 2 * inset) / W0, (hh - top - 26) / 800)
      const s0 = mix(sCol, M ? Math.min(sRow, .2) : sRow, flat), s = mix(s0, sOpen, on), x0 = mix((w - W0 * sCol) / 2, w - (M ? 14 : 18) - W0 * s0, flat), y0 = mix(top, M ? 12 : 14, lift)
      const full = Math.min(tall(lead || id) * sOpen, Math.max(60, hh - top - (M ? 14 : 26))), low = id === 's0' && !M ? Math.min((900 + 780 * lin(.53 - s0, 0, .14)) * s0, Math.max(120, hh - top - mix(24, 142, lin(hh, 346, 352)))) : mix(H0, M ? 560 : 800, flat) * s0, snug = lead === 's1' && !M && full > 950 * sOpen && full < 1015 * sOpen ? 936 * sOpen : full, whole = mix(low, snug, on) / s, h = Math.min(tall(id), whole)
      el.style.height = h.toFixed(1) + 'px'; put(el, sh, mix(x0, (w - W0 * sOpen) / 2, on), mix(y0, top, on), s, W0, h, vis * slim * gone)
      // small, the window is a picture made small, so that it stays sharp
      const m = $('m' + (lead ? 0 : id === 'p1' ? 1 : 2)), tiny = !M && gone === 1 && W0 * s < 330 && id !== 's1'; if (!M && id !== 's1') { m.style.visibility = tiny ? 'visible' : 'hidden'; if (tiny) { m.style.left = mix(x0, (w - W0 * sOpen) / 2, on) + 'px'; m.style.top = mix(y0, top, on) + 'px'; m.style.width = W0 * s + 'px'; m.style.height = whole * s + 'px'; sh.style.height = whole + 'px' } }
      el.parentElement.style.setProperty('--px', `${(M ? 16 : mix(px, Math.max(inset, (w - W0 * sOpen) / 2), on)).toFixed(1)}px`)
    }
    seat('p1', $('sh1'), R.peach, on1, W.w, M ? 560 : 800, 1); seat('d1', $('sh2'), R.cream, on2, W.w, M ? 900 : 800, 1)
    if (M) { show($('s0'), 0); seat('s1', $('sh0'), R.steel, on0, 390, 720, 1, 's1') } else { const big = lin(on0, .4, .5); seat('s0', $('sh0'), R.steel, on0, 620, 900, big < 1 ? 1 : 0, 's1'); if (big > 0) seat('s1', big === 1 ? $('sh0') : null, R.steel, on0, 1440, 1140, big, 's1'); else show($('s1'), 0) }
    // the names: small on a phone's first screen, upright where a compartment is only a hand wide
    for (const [n, r, on] of [[0, R.steel, on0], [1, R.peach, on1], [2, R.cream, on2]]) { const t = $('t' + n), k = M ? mix(1, .64, room * (1 - on)) : 1, thin = M ? 1 - lin(r[2], 96, 124) : 0; t.style.transform = `scale(${k.toFixed(3)})`; show(t, gone * (1 - thin)); show($('v' + n), gone * thin * (1 - room)); show($('y' + n), gone * lin(on, .8, 1)); show($('l' + n), gone * (1 - room) * (1 - lin(on, 0, .1)) * lin(r[3], 346, 352) * (1 - lin(r[2], 290, 340))) }
    show($('get'), lin(p, .03, .07));
    $('stage').style.setProperty('--ft', `${(logo.y + side + (M ? 26 : 38)).toFixed(0)}px`)
    const f = at(p, .9, .955); show($('fin'), f); $('fin').style.transform = `translateY(${((1 - f) * 16).toFixed(1)}px)`
  }
  // who asked for less motion gets the same scenes as stills
  const HOLD = [0, .28, .53, .78, 1]
  const want = () => { const r = film.getBoundingClientRect(), t = clamp(-r.top / (r.height - vh)); return calm ? HOLD.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a) : t }
  const tick = () => { const t = want(); cur += (t - cur) * (calm ? 1 : .13); if (Math.abs(t - cur) < .0002) cur = t; paint(cur); raf = cur === t ? 0 : requestAnimationFrame(tick) }
  window.__at = (p) => { cancelAnimationFrame(raf); raf = 0; cur = p; paint(p) }
  // the pictures of later scenes are fetched once the first screen stands, and decoded before their scene
  const bring = () => { for (const e of document.querySelectorAll('[data-srcset], [data-src]')) { if (e.dataset.srcset) e.srcset = e.dataset.srcset; if (e.dataset.src) e.src = e.dataset.src; delete e.dataset.srcset; delete e.dataset.src } for (const i of document.querySelectorAll('.stage img')) i.decode?.().catch(() => {}) }
  if (document.readyState === 'complete') bring(); else { addEventListener('load', () => setTimeout(bring, 60)); addEventListener('scroll', bring, { once: true, passive: true }) }
  addEventListener('resize', measure); measure(); document.fonts?.ready.then(measure)
  addEventListener('scroll', () => { raf ||= requestAnimationFrame(tick) }, { passive: true })
})()
</script>
<script src="live.js"></script>
</body>
</html>
'''
V=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../../working/site-directions/out/')
def size(f): n=os.path.getsize(V+f); return f'{n/1e6:.1f} MB' if n>=1e6 else f'{n/1e3:.0f} KB'
FILES=''.join(f'<li><i class="{c}" style="background:{b}"></i><div><b>{n}</b><span>bento/{a}, {st}</span></div></li>' for n,h,a,st,c,b in (('Vesper.bento.html','space.html','spaces','coming next','st','linear-gradient(165deg,#5B7397,#3E5373)'),('Winter_timetable_2027_28.bento.html','deck.html','slides','out now','','linear-gradient(165deg,#FFC5B2,#FF9E8A 45%,#EE8068)'),('Winter_bookings.bento.html','book.html','dash','coming next','','linear-gradient(165deg,#FFFDF8,#F1EADC 50%,#DFD6C2)')))
for k,v in {'@FILES@':FILES,'@MK@':MK,
 '@SPACE@':late(pic('m900-space-light','space-tall','bento/spaces with the plan for a winter timetable')),
 '@BOOK@':pic('m900-book-light','book-light','bento/dash with a forecast of the winter: a table of five lines, live formulas and two charts'),
 '@DECK@':pic('m900-sorter-light','slides-light','bento/slides with a deck open; the title slide says “Sleep through Europe.”',' fetchpriority="high"')}.items(): HTML=HTML.replace(k,v)
open('2-the-box.html','w').write(HTML)
