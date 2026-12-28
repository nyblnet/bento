import os
MK='<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#1D3351"/><rect x="5" y="5" width="7" height="22" rx="2.5" fill="#6C86AB"/><rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/><rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/></svg>'
def late(h): return h.replace(' srcset="',' data-srcset="').replace(' src="',' data-src="')
def pic(m,d,alt,extra=''): return f'<picture><source media="(max-width: 860px)" srcset="img/{m}.avif"><img src="img/{d}.avif" alt="{alt}" decoding="async"{extra}></picture>'
HTML=r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>bento: the office suite that fits in a file</title>
<meta name="robots" content="noindex">
<link rel="preload" as="image" href="img/slides-dark.avif" type="image/avif" media="(min-width: 861px)">
<link rel="preload" as="font" type="font/woff2" href="fonts/Fraunces-560.woff2" crossorigin>
<link rel="preload" as="font" type="font/woff2" href="fonts/InstrumentSans.woff2" crossorigin>
<link rel="stylesheet" href="base.css">
<style>
html { background: var(--night); color: #fff }
.bar .btn { background: var(--cream); color: var(--ink) } .bar .btn:hover { background: #fff }
.film { height: 680vh; position: relative }
.stage { position: sticky; top: 0; height: 100vh; height: 100svh; overflow: hidden; background: linear-gradient(180deg, #070D18 0%, #0A1424 38%, #0E1C31 100%); isolation: isolate }
.stage::after { content: ''; position: absolute; inset: 0; background: url(img/grain.png); pointer-events: none; z-index: 1; opacity: .5 }
/* the page stands in the same place as the deck: the picture behind it is the picture on the slide */
.world { position: absolute; inset: 0; animation: dawn 1.6s ease-out both } .world img { position: absolute; inset: -4% 0 0; width: 100%; height: 108%; object-fit: cover; object-position: 50% 100%; transform-origin: 50% 0; will-change: transform }
.world::after { content: ''; position: absolute; inset: 0; background: linear-gradient(180deg, rgba(7, 13, 24, .62) 0%, rgba(9, 17, 31, .34) 34%, rgba(9, 17, 31, .12) 58%, rgba(7, 13, 24, .55) 100%) }
.veil { position: absolute; inset: 0; background: linear-gradient(180deg, #0A1424 0%, #0C1829 55%, #101F36 100%); opacity: 0; will-change: opacity }

.lead { position: absolute; z-index: 2; left: 0; right: 0; top: clamp(98px, 12.4vh, 142px); padding: 0 20px; text-align: center; will-change: transform, opacity }
.lead h1 { font-size: clamp(42px, 5.3vw, 96px) }
.lead p { max-width: 35em; margin: 18px auto 0; font-size: clamp(17px, 1.32vw, 21px); line-height: 1.5; color: #CBD5E3; text-wrap: balance }
.lead .fine { text-wrap: balance; font-size: 15px; margin-top: 15px; color: #C3CEDD } .fine span { display: inline-block }
.acts { display: flex; justify-content: center; gap: 12px; margin-top: 24px }
.prime { background: var(--cream); color: var(--ink) } .prime:hover { background: #fff }
.quiet { background: rgba(20, 32, 52, .55); color: #fff; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .16) } .quiet:hover { background: rgba(255, 255, 255, .14) }

/* a window is the real app at 1440 by 800 (390 by 560 on a phone) and is only ever scaled */
picture { display: contents }
@keyframes rise { from { opacity: 0; transform: translateY(70px) } }
@keyframes dawn { from { opacity: 0 } }
.space3d { animation: rise 1.25s var(--ease) both .08s; position: absolute; inset: 0; z-index: 2; pointer-events: none }
.win { --W: 1440px; --H: 800px; position: absolute; left: 50%; top: 0; width: var(--W); height: var(--H); margin-left: calc(var(--W) / -2); transform-origin: 50% 0; border-radius: 16px; will-change: transform }
.win::before, .win::after { content: ''; position: absolute; inset: 0; border-radius: inherit; transition: opacity .2s }
.win::before { box-shadow: 0 70px 130px rgba(2, 6, 14, .75), 0 18px 40px rgba(2, 6, 14, .5) }
.win::after { z-index: 5; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .12), inset 0 1.5px 0 rgba(255, 216, 202, .6) }
.closing::before, .closing::after { opacity: 0 }
.frame { position: absolute; inset: 0; border-radius: inherit; overflow: hidden; background: #14191F }
.frame img { position: absolute; inset: 0; width: 100%; height: 100% }
.side .frame img { height: auto }
.side .frame::after { content: ''; position: absolute; inset: 0; background: #0A1424; opacity: var(--far, 0) }
.ui { position: absolute; inset: 0; will-change: opacity, transform }
.dim { position: absolute; inset: 0; background: #05090F; opacity: 0; will-change: opacity }
#u3 { box-shadow: 0 -40px 80px rgba(0, 0, 0, .55); border-radius: 14px 14px 0 0; overflow: hidden }
.play .mo { display: none; position: absolute; left: 0; top: calc(100% + 13px); width: 100%; height: 100% } .play .mo + .mo { top: calc(200% + 26px) }
.lay { position: absolute; inset: 0 } .lay img { height: auto !important } .mk { display: none }
.tag { position: absolute; z-index: 3; left: 0; top: 0; font-size: 14px; font-weight: 550; line-height: 20px; color: #fff; white-space: nowrap; display: flex; align-items: center; gap: 9px } .tag i { width: 8px; height: 8px; border-radius: 50%; background: var(--peach) }
#hole { position: absolute; visibility: hidden }
#rim { position: absolute; visibility: hidden; border-radius: 10px; box-shadow: 0 24px 70px rgba(13, 27, 46, .34), 0 0 0 1px rgba(13, 27, 46, .08) }
#n0, #n1 { z-index: 1 }
.art { position: absolute; inset: 0; opacity: 0; will-change: transform, clip-path }
.art img { inset: auto; left: 0; top: 0; width: 1440px; height: 810px; transform-origin: 0 0; will-change: transform }
.play { position: absolute; z-index: 8; left: 0; top: 0; width: 1280px; height: 720px; transform-origin: 0 0; opacity: 0; will-change: transform; overflow: hidden }
.play img { width: 100%; height: 100% }

.cap { position: absolute; z-index: 20; left: 0; right: 0; bottom: 0; height: 134px; pointer-events: none }
.cap > div { position: absolute; left: 50%; width: min(var(--cw, 1080px), 100% - 40px); translate: -50% 0; top: 22px; display: grid; grid-template-columns: 1fr auto; align-items: start; opacity: 0; will-change: opacity, transform }
.cap h2 { font-size: clamp(25px, 2.2vw, 38px); line-height: 1.12; letter-spacing: .002em }
.cap p { color: #B4C1D3; font-size: 16.5px; margin-top: 6px; text-wrap: pretty }
.state { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 500; color: #DCE4EE; padding-top: 10px; white-space: nowrap }
.state i { width: 8px; height: 8px; border-radius: 50%; background: var(--mist) } .state.out i { background: var(--peach); box-shadow: 0 0 0 4px rgba(255, 158, 138, .2) }
@media (min-width: 861px) { .cap #c1 { top: 8px; width: max-content; padding: 15px 26px 16px 18px; grid-template-columns: auto 1fr auto; gap: 0 18px; align-items: center; background: rgba(10, 18, 32, .93); border-radius: 18px; box-shadow: 0 24px 60px rgba(2, 6, 14, .5), inset 0 0 0 1px rgba(255, 255, 255, .12) } #c1 .state { padding: 0 0 0 54px } #c1 .mk { display: block } #c1 .mk svg { display: block; width: 44px; height: 44px } #c1 h2 { font-size: 26px } #c1 p { margin-top: 4px } }

.name { position: absolute; z-index: 9; left: 50%; top: 0; width: var(--fw, 340px); margin-left: calc(var(--fw, 340px) / -2); opacity: 0; will-change: transform, opacity; font-size: 15px; line-height: 1.4 }
.name img { opacity: var(--pic, 1); width: 100%; height: auto; border-radius: 11px; box-shadow: 0 0 0 1px rgba(255, 255, 255, .13), 0 24px 50px rgba(2, 6, 14, .45); margin-bottom: 14px }
.name b, .name div { opacity: var(--say, 1) } .name b { font-size: clamp(11.5px, calc(var(--fw, 340px) / 18.4), 15px); display: block; font-weight: 600; white-space: nowrap; letter-spacing: -.005em } .name div { display: flex; justify-content: space-between; color: #B9C6D8; font-size: 14.5px } .name em, .name i { font-style: normal } .name .t { display: none }
.file .fine { font-size: 15px; margin-top: 18px; color: #C3CEDD }
.file { position: absolute; z-index: 9; left: 0; right: 0; top: calc(50% + 26px); text-align: center; opacity: 0; padding: 0 24px; will-change: opacity, transform }
.file h2 { font-size: clamp(34px, 4.6vw, 78px) } .file p { color: #E1E8F1; font-size: clamp(16.5px, 1.3vw, 20px); margin: 16px auto 0; max-width: 31em; text-wrap: balance }

@media (max-width: 860px) {
  .lead { top: 86px; padding: 0 20px } .lead p { font-size: 16.5px; margin-top: 15px } .lead h1 { font-size: clamp(39px, 11.7vw, 54px) }
  .acts { max-width: 380px; margin: 22px auto 0; gap: 10px } .acts .btn { padding: 0 18px } .acts .prime { flex: 1 } .acts small { display: none }
  .win { --W: 390px; --H: 560px; border-radius: 26px }
  .art img { width: 390px; height: 219.4px } .play { width: 390px; height: 219.4px; overflow: visible } .play img { border-radius: 14px } .play .mo { display: block; opacity: var(--mo, 0) } .play img { transition: filter .35s } .play .dimmed { filter: brightness(.42) saturate(.8) }
  #c1::before { content: ''; position: absolute; z-index: -1; inset: -92px -50vw -60vh; background: linear-gradient(rgba(13, 25, 43, 0), #0D192B 76px) }
  .cap { height: 172px } .cap > div { grid-template-columns: 1fr; top: 8px } .cap .state { order: -1; padding: 0 0 7px; font-size: 14.5px } .cap p { font-size: 15.5px; line-height: 1.42 } .cap h2 { font-size: 25px }
  .name { left: 20px; width: calc(100% - 40px); margin: 0; display: grid; grid-template-columns: var(--fw, 80px) 1fr; column-gap: 16px; align-content: center; font-size: 14px; line-height: 1.4 } .name picture { display: contents } .name img { grid-area: 1 / 1 / 3 / 2; border-radius: 9px; margin: 0 } .name b { font-size: inherit; grid-area: 1 / 2; align-self: end; padding-bottom: 1px } .name div { grid-area: 2 / 2; align-self: start; font-size: 13.5px; gap: 12px; justify-content: flex-start }
  .file { top: calc(50% + 30px) }
}
</style>
<noscript><style>.film { height: auto !important } .stage { position: relative !important; height: auto !important; min-height: 100vh; padding-bottom: 60px } #get, .menu, [data-live], .stage noscript ~ * { display: none !important } .lead { position: relative !important; top: 0 !important; padding-top: 116px !important } .plain { position: relative; z-index: 3; margin-top: 44px } .stage noscript { display: block } .plain { display: block; width: min(1120px, 100% - 40px); height: auto; margin: 46px auto 0 !important; border-radius: 14px; box-shadow: 0 30px 80px rgba(13, 27, 46, .3) }</style></noscript>
</head>
<body>
<main>
<section class="film" id="film" aria-label="One file, opened">
  <div class="stage" id="stage">
<header class="bar" id="bar">
  <a class="brand" href="#">@MK@<span>bento<i>/</i>.</span></a>
  <nav aria-label="Main"><a href="#">Apps</a><a href="#">Security</a><a href="#">Help</a><a href="https://github.com/nyblnet/bento">GitHub</a></nav>
  <div class="end"><a class="btn sm" id="get" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download<span class="lg">bento/slides</span></a><button class="menu" aria-label="Menu"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7.5h16M3 14.5h16"/></svg></button></div>
</header>
    <div class="world"><img id="world" src="img/art.avif" alt="" fetchpriority="high"></div><div class="veil" id="veil"></div>
    <div class="lead" id="lead">
      <h1>An office suite, one file at a time.</h1>
      <p>Presentations today, notes and spreadsheets next. Each document is one file, with its viewer and its editor inside.</p>
      <div class="acts"><button class="btn prime" type="button" data-live>Try bento/slides</button><a class="btn quiet" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download <small>one file, 855 KB</small></a></div>
      <p class="fine"><span>Free and open source.</span> <span>No account, nothing to install.</span></p>
    </div>
    <noscript><img class="plain" src="img/slides-dark.avif" width="1440" height="800" alt="bento/slides with a deck open"></noscript>
    <div class="space3d">
      <div class="win side" id="k2">@BOOK0@</div>
      <div class="win side" id="k1">@SPACE0@</div>
      <div class="win" id="w"><div class="frame" id="fr">
        <div class="ui" id="u1"><div class="lay" id="night">@DECK@</div><div class="lay" id="day">@DAY@</div><i id="hole"></i></div>
        <i id="rim"></i>
        <div class="ui" id="u2">@SPACE@</div>
        <div class="art" id="art"><img src="img/art.avif" alt="" decoding="async"></div>
        <div class="dim" id="dim"></div>
        <div class="ui" id="u3">@BOOK@</div>
      </div></div>
    </div>
    <span class="tag" id="g0"><i class="on"></i>Out now</span><span class="tag" id="g1">Coming next</span><span class="tag" id="g2">Coming next</span>
    <div class="play" id="play"><img data-src="img/slide1.avif" alt="" decoding="sync"><img class="mo" src="img/m-slide2.avif" alt="" decoding="sync" loading="lazy"><img class="mo" src="img/m-slide3.avif" alt="" decoding="sync" loading="lazy"></div>
    <div class="name" id="n0">@T0@<b><span class="f">@F0@</span><span class="t">Winter timetable</span></b><div><span>bento/slides<em>, </em><i>out now</i></span><span>@S0@</span></div></div>
    <div class="name" id="n1">@T1@<b><span class="f">@F1@</span><span class="t">Vesper</span></b><div><span>bento/spaces<em>, </em><i>coming next</i></span><span>@S1@</span></div></div>
    <div class="name" id="n2">@T2@<b><span class="f">@F2@</span><span class="t">Winter bookings</span></b><div><span>bento/dash<em>, </em><i>coming next</i></span><span>@S2@</span></div></div>
    <div class="file" id="file"><h2>Three documents. Three files.</h2><p>Keep them in any folder, copy them, archive them. Each one opens in a browser and brings its own software.</p><div class="acts"><button class="btn prime" type="button" data-live>Try bento/slides</button><a class="btn quiet" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download <small>one file, 855 KB</small></a></div><p class="fine"><span>Open source, MIT licence.</span> <span>Every update is signed.</span></p></div>
    <div class="cap" id="cap">
      <div id="c1"><span class="mk">@MK@</span><div><h2>Press play, and it presents.</h2><p>The viewer is in the file. The person you send it to needs nothing else.</p></div><span class="state out"><i></i>bento/slides, out now</span></div>
      <div id="c2"><div><h2>Stop, and you are back in the editor.</h2><p>The editor is in the file too. Change a word, save, and the file is up to date.</p></div><span class="state out"><i></i>bento/slides, out now</span></div>
      <div id="c3"><div><h2>A notebook works the same way.</h2><p>Pages, tasks, a board and the search over all of them, in one file.</p></div><span class="state"><i></i>bento/spaces, coming next</span></div>
      <div id="c4"><div><h2>So does a workbook.</h2><p>Formulas, pivots and charts, recalculated as you type.</p></div><span class="state"><i></i>bento/dash, coming next</span></div>
    </div>
  </div>
</section>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id), film = $('film'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), io = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
  const at = (p, a, b) => io(clamp((p - a) / (b - a))), lin = (p, a, b) => clamp((p - a) / (b - a)), mix = (a, b, t) => a + (b - a) * t, band = (p, a, b, c, d) => Math.min(lin(p, a, b), 1 - lin(p, c, d))
  const show = (el, o) => { el.style.opacity = o.toFixed(3); el.style.visibility = o < .004 ? 'hidden' : 'visible' }
  const T = (el, x, y, s, rx = 0, ry = 0, z = 0) => { el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,${z}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${s.toFixed(4)})` }
  let vw, vh, M, G, cur = 0, raf = 0
  const measure = () => {
    vw = innerWidth; vh = $('stage').clientHeight; M = vw <= 860
    const W = M ? 390 : 1440, H = M ? 560 : 800, below = $('lead').offsetTop + $('lead').offsetHeight
    const s0 = M ? vw * .84 / 390 : Math.min(1240, vw * .72) / 1440
    const top = M ? 72 : 84, cap = M ? 178 : 146, s1 = M ? Math.min((vh - top - cap) / 560, (vw - 40) / 390) : Math.min((vh - top - cap) / 800, (vw - 80) / 1440)
    const lip = M ? 30 : 38
    G = { W, H, s0, s1, lip, y0: below + (M ? 26 : vh * .034) + 2 * lip, y1: top + Math.max(0, (vh - top - cap - H * s1) / 2),
      slide: M ? [37, 139.6, 316, 177.75] : [284, 187.3, 840, 472.5],                                                          // the slide, where slides shows it
      cover: M ? { box: [0, 57, 390, 168], img: [-86.3, -75, 562.6] } : { box: [244, 47, 1196, 240], img: [244, -292.5, 1196] } } // the same picture, where spaces shows it
    for (const n of [0, 1, 2]) { const e = $('g' + n); e.style.display = M ? 'none' : ''; e.style.transform = `translate(${(vw / 2 + W * s0 / 2 * (1 - n * .055) + 16).toFixed(1)}px,${(G.y0 - n * lip + 6).toFixed(1)}px)` }
    $('cap').style.setProperty('--cw', `${Math.round(W * s1)}px`)
    paint(cur)
  }
  function paint(p) {
    const { W, H: Hx, s0, s1, y0, y1: yx, lip } = G, H = M ? mix(400, Hx, at(p, .505, .6)) : Hx, y1 = yx + (Hx - H) * s1 / 2, a = at(p, 0, .125)
    // the camera comes down level with the window
    for (const n of [0, 1, 2]) show($('g' + n), 1 - lin(p, .004, .03))
    show($('lead'), 1 - lin(p, .008, .046)); show($('get'), lin(p, .03, .07)); $('lead').style.transform = `translateY(${(-at(p, 0, .11) * 80).toFixed(1)}px)`
    // at the end it closes to a file and takes its place beside the other two
    const end = at(p, .895, .97), th = Math.min(116, (vh * .5 - 108) / 3), sc = (M ? th * 390 / 560 : Math.min(372, vw * .252, (vh * .5 - 184) * 1.8)) / W, gap = W * sc + (M ? 10 : Math.min(34, vw * .022)), yc = M ? 76 + 2 * (th + 12) : vh * .5 - H * sc - 100, s = mix(mix(s0, s1, a), sc, end)
    const y = mix(mix(y0, y1, a), yc, end), ex = (M ? 20 + W * sc / 2 - vw / 2 : gap) * end
    T($('w'), ex, y, s); $('w').style.borderRadius = $('fr').style.borderRadius = `${mix(M ? 26 : 16, M ? 44 : 48, end).toFixed(1)}px`
    // the other documents: a stack behind it at the start, a row beside it at the end
    const down = at(p, .01, .115), k = (id, n) => { const el = $(id); T(el, 0, mix(y0 - n * lip, y0 + 30, down), s0 * mix(1 - n * .055, .9, down)); el.style.setProperty('--far', (.12 + .16 * n).toFixed(2)); show(el, 1 - lin(p, .075, .115)) }
    k('k1', 1); k('k2', 2)
    if (M) $('w').style.height = H.toFixed(1) + 'px'
    $('night').style.visibility = p < .3 ? '' : 'hidden'; $('day').style.visibility = p < .3 ? 'hidden' : ''
    // it presents: the slide leaves its place and fills the screen
    const [sx, sy, sw, sh] = G.slide, f = at(p, .15, .25) * (1 - at(p, .345, .44)), full = M ? vw - 40 : Math.max(vw, (vh - 72) * 16 / 9), w = mix(sw * s, full, f);
    $('play').style.transform = `translate(${mix(vw / 2 + (sx - W / 2) * s, M ? 20 : (vw - full) * .14, f).toFixed(2)}px,${mix(y + sy * s, M ? 82 : 72, f).toFixed(2)}px) scale(${(w / (M ? 390 : 1280)).toFixed(4)})`
    { const h = $('hole').style; h.visibility = p > .148 && p < .442 ? 'inherit' : 'hidden'; h.left = sx - 2 + 'px'; h.top = sy - 2 + 'px'; h.width = sw + 4 + 'px'; h.height = sh + 4 + 'px'; h.background = p < .3 ? '#1B1F26' : '#F5F7FA'; $('fr').style.background = p < .3 ? '#14191F' : p < .636 ? '#F5F7FA' : '#fff' }
    $('bar').style.background = M ? '' : `rgba(5, 13, 24, ${lin(f, .8, 1).toFixed(3)})`
    { const on = p < .275 ? 0 : p < .31 ? 1 : 2; $('play').style.setProperty('--mo', lin(f, .6, 1).toFixed(3)); if (M) [...$('play').children].forEach((e, i) => e.classList.toggle('dimmed', f > .97 && i !== on)) } show($('play'), p > .148 && p < .442 ? 1 : 0); if (M) $('w').style.opacity = (1 - f).toFixed(3); else $('w').style.opacity = 1
    // the same picture carries the deck over into the space
    const g = at(p, .515, .635), { box: b, img: i } = G.cover, bx = mix(sx, b[0], g), by = mix(sy, b[1], g), bw = mix(sw, b[2], g), bh = mix(sh, b[3], g)
    show($('art'), lin(p, .49, .512) * (1 - lin(p, .642, .655))); $('art').style.clipPath = `inset(${by.toFixed(2)}px ${(W - bx - bw).toFixed(2)}px ${(H - by - bh).toFixed(2)}px ${bx.toFixed(2)}px)`
    $('art').firstElementChild.style.transform = `translate(${mix(sx, i[0], g).toFixed(2)}px,${mix(sy, i[1], g).toFixed(2)}px) scale(${(mix(sw, i[2], g) / W).toFixed(4)})`
    show($('u1'), p < .636 ? 1 : 0); show($('u2'), p > .512 ? 1 : 0); { const l = sx * (1 - g), t = sy * (1 - g), r = (W - sx - sw) * (1 - g), o = (H - sy - sh) * (1 - g); $('u2').style.clipPath = g === 1 ? 'none' : `inset(${t.toFixed(1)}px ${r.toFixed(1)}px ${o.toFixed(1)}px ${l.toFixed(1)}px round ${(10 * Math.min(1, g * 6) * (1 - g)).toFixed(1)}px)`; const q = $('rim').style; q.visibility = p > .512 && g < 1 ? 'inherit' : 'hidden'; q.opacity = Math.min(1, g * 5); q.left = l + 'px'; q.top = t + 'px'; q.right = r + 'px'; q.bottom = o + 'px' }
    // the workbook comes up from below, the space steps back
    const up = at(p, .745, .845); T($('u3'), 0, (1 - up) * H * 1.06, 1); show($('u3'), up > 0 ? 1 : 0); $('dim').style.opacity = (up * .45).toFixed(3); T($('u2'), 0, (1 - lin(p, .56, .64)) * 18 - up * 26, 1 - up * .045)
    // the place steps back while the work is on the table, and returns at the end
    $('veil').style.opacity = ((M ? .93 : .72) * at(p, .02, .13) * (1 - .62 * end)).toFixed(3); $('world').style.transform = `translateY(${(-a * 14 + end * 14).toFixed(1)}px) scale(${(1 + .15 * at(p, .86, 1)).toFixed(4)})`
    for (const [id, ...r] of [['c1', .22, .255, .335, .36], ['c2', .425, .455, .505, .53], ['c3', .625, .66, .74, .765], ['c4', .83, .86, .9, .915]]) { const o = band(p, ...r); show($(id), o); $(id).style.transform = `translateY(${((1 - o) * 8).toFixed(1)}px)` }
    const fo = at(p, .95, .988), row = at(p, .915, .975), say = lin(p, .945, .972)
    for (const [id, x, o] of [['n0', -gap, 1], ['n1', 0, 1], ['n2', gap, 1]]) { const e = $(id); show(e, row > 0 ? o : 0); e.style.setProperty('--fw', `${(W * sc).toFixed(1)}px`); e.style.setProperty('--say', say.toFixed(3)); if (id === 'n2') e.style.setProperty('--pic', lin(p, .972, .98).toFixed(3)); e.style.transform = `translate(${M ? 0 : mix(ex, x, id === 'n2' ? 1 : row).toFixed(1)}px,${(M ? yc - (2 - id[1]) * (th + 12) * (id === 'n2' ? 0 : row) : yc).toFixed(1)}px)` }
    show($('file'), fo); $('file').style.transform = `translateY(${((1 - fo) * 14).toFixed(1)}px)`
  }
  // who asked for less motion gets the same scenes as stills
  const HOLD = [0, .3, .47, .7, .87, 1]
  const want = () => { const r = film.getBoundingClientRect(), t = clamp(-r.top / (r.height - vh)); return calm ? HOLD.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a) : t }
  const tick = () => { const t = want(); cur += (t - cur) * (calm ? 1 : .13); if (Math.abs(t - cur) < .0002) cur = t; paint(cur); raf = cur === t ? 0 : requestAnimationFrame(tick) }
  window.__at = (p) => { cancelAnimationFrame(raf); raf = 0; cur = p; paint(p) } // for a picture of one moment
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
def size(f):
    n=os.path.getsize(V+f); return f'{n/1e6:.1f} MB' if n>=1e6 else f'{n/1e3:.0f} KB'
FILES=[('Winter_timetable_2027_28.bento.html','deck.html','slides','deck'),('Vesper.bento.html','space.html','space','space'),('Winter_bookings.bento.html','book.html','book','book')]
for n,(f,h,d,m) in enumerate(FILES): HTML=HTML.replace(f'@T{n}@',late(pic('t-m-'+m,'t-'+d,'',' width="760" height="422"'))).replace(f'@F{n}@',f).replace(f'@S{n}@',size(h))
for k,v in {'@MK@':MK,'@SPACE0@':'<div class="frame">'+pic('m-edge-space','edge-space','')+'</div>','@BOOK0@':'<div class="frame">'+pic('m-edge-book','edge-book','')+'</div>',
 '@SPACE@':late(pic('m-space-light','space-light','bento/spaces with the plan for a winter timetable: a list of pages, tasks, dates and a board')),
 '@BOOK@':late(pic('m-book-light','book-light','bento/dash with a forecast of the winter: a table of five lines, live formulas and two charts')),
 '@DAY@':late(pic('m400-deck-light','slides-light','')),'@DECK@':pic('m400-deck-dark','slides-dark','bento/slides with a deck open: seven slides on the left, the title slide “Sleep through Europe.” in the middle',' fetchpriority="high"')}.items(): HTML=HTML.replace(k,v)
open('1-one-file.html','w').write(HTML)
