/* SPDX-License-Identifier: MIT · the film: p runs from 0 to 1 as the page scrolls through it, and paint(p) sets every part of the picture. */
(() => {
  const $ = (id) => document.getElementById(id), film = $('film'), bar = document.querySelector('.bar'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), io = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2
  const at = (p, a, b) => io(clamp((p - a) / (b - a))), lin = (p, a, b) => clamp((p - a) / (b - a)), mix = (a, b, t) => a + (b - a) * t, band = (p, a, b, c, d) => Math.min(lin(p, a, b), 1 - lin(p, c, d))
  const show = (el, o) => { el.style.opacity = o.toFixed(3); el.style.visibility = o < .004 ? 'hidden' : 'visible' }
  const T = (el, x, y, s, rx = 0, ry = 0, z = 0) => { el.style.transform = `translate3d(${x.toFixed(2)}px,${y.toFixed(2)}px,${z}px) rotateX(${rx.toFixed(2)}deg) rotateY(${ry.toFixed(2)}deg) scale(${s.toFixed(4)})` }
  // where a scene starts, and the pictures it needs
  const REELS = [[.145, '#play'], [.298, '#day'], [.489, '#art, #u2'], [.744, '#u3'], [.858, '#morning, .name']]; let reach = REELS[0][0]
  let vw, vh, M, G, cur = 0, raf = 0, over = true, came = calm ? 1 : 0, flat = false, pinned = true
  const measure = () => {
    // a window too low for the film (a phone on its side, a page zoomed to 200 %) gets the page without it
    flat = innerHeight < 480 || (innerHeight < 560 && innerWidth > 600); document.documentElement.classList.toggle('flat', flat)
    if (flat) { const n = film.querySelector('noscript'); if (n) n.outerHTML = n.textContent; bar.style.background = ''; bar.classList.add('dark'); bar.classList.remove('sky'); show($('get'), 1); return }
    vw = innerWidth; vh = $('stage').clientHeight; M = vw <= 600
    const W = M ? 390 : 1440, H = M ? 560 : 800, below = $('lead').offsetTop + $('lead').offsetHeight
    const s0 = M ? vw * .84 / 390 : Math.min(1240, vw * (vw < 900 ? .86 : .72)) / 1440
    const top = M ? 72 : 84, cap = M ? 178 : 146, s1 = M ? Math.min((vh - top - cap) / 560, (vw - 40) / 390) : Math.min((vh - top - cap) / 800, (vw - 80) / 1440)
    const lip = M ? 30 : 38
    G = { W, H, s0, s1, lip, y0: below + (M ? 26 : vh * .034) + 2 * lip, y1: top + Math.max(0, (vh - top - cap - H * s1) / 2),
      slide: M ? [37, 139.6, 316, 177.75] : [284, 187.3, 840, 472.5],                                                          // the slide, where slides shows it
      cover: M ? { box: [0, 57, 390, 168], img: [-86.3, -75, 562.6] } : { box: [244, 47, 1196, 240], img: [244, -292.5, 1196] } } // the same picture, where spaces shows it
    for (const n of [0, 1, 2]) { const e = $('g' + n); if (!e) continue; e.style.display = M ? 'none' : ''; e.style.transform = `translate(${(vw / 2 + W * s0 / 2 * (1 - n * .055) + 16).toFixed(1)}px,${(G.y0 - n * lip + 6).toFixed(1)}px)` }
    if (M && reels) load('#play')
    $('cap').style.setProperty('--cw', `${Math.round(W * s1)}px`)
    paint(cur)
  }
  function paint(p) {
    if (flat) return
    const { W, H: Hx, s0, s1, y0, y1: yx, lip } = G, H = M ? mix(400, Hx, at(p, .505, .6)) : Hx, y1 = yx + (Hx - H) * s1 / 2, a = at(p, 0, .125)
    // the camera comes down level with the window
    for (const n of [0, 1, 2]) if ($('g' + n)) show($('g' + n), 1 - lin(p, .004, .03))
    show($('lead'), 1 - lin(p, .008, .046)); show($('get'), lin(p, .03, .07)); $('lead').style.transform = `translateY(${(-at(p, 0, .11) * 80).toFixed(1)}px)`
    // at the end it is morning: the window closes to a file and takes its place beside the other two
    const end = at(p, .895, .97), th = Math.min(116, (vh * .5 - 108) / 3), sc = (M ? th * 390 / 560 : Math.min(372, Math.max(vw * .252, Math.min(vw * .29, 236)), (vh * .5 - 184) * 1.8)) / W, gap = W * sc + (M ? 10 : Math.min(34, vw * .022)), yc = M ? 76 + 2 * (th + 12) : vh * .5 - H * sc - 100, s = mix(mix(s0, s1, a), sc, end)
    const y = mix(mix(y0, y1, a), yc, end), ex = (M ? 20 + W * sc / 2 - vw / 2 : gap) * end
    T($('w'), ex, y, s); $('w').style.borderRadius = $('fr').style.borderRadius = `${mix(M ? 26 : 16, M ? 44 : 48, end).toFixed(1)}px`
    $('w').style.setProperty('--sh', (1 - lin(p, .925, .972)).toFixed(3))
    // the other documents: a stack behind it at the start, a row beside it at the end
    const down = at(p, .01, .115), k = (id, n) => { const el = $(id); T(el, 0, mix(y0 - n * lip, y0 + 30, down), s0 * mix(1 - n * .055, .9, down)); el.style.setProperty('--far', (.12 + .16 * n).toFixed(2)); show(el, 1 - lin(p, .018, .05)) }
    k('k1', 1); k('k2', 2)
    if (M) $('w').style.height = H.toFixed(1) + 'px'
    $('night').style.visibility = p < .3 ? '' : 'hidden'; $('day').style.visibility = p < .3 ? 'hidden' : ''
    // it presents: the slide leaves its place and fills the screen
    const [sx, sy, sw, sh] = G.slide, f = at(p, .15, .25) * (1 - at(p, .345, .44)), upright = !M && vw < vh * 1.15, full = M ? vw - 40 : upright ? vw : Math.max(vw, (vh - 72) * 16 / 9), top = upright ? 72 + (vh - 72 - vw * 9 / 16) * .42 : 72, w = mix(sw * s, full, f);
    $('play').style.transform = `translate(${mix(vw / 2 + (sx - W / 2) * s, M ? 20 : (vw - full) * .14, f).toFixed(2)}px,${mix(y + sy * s, M ? 82 : top, f).toFixed(2)}px) scale(${(w / (M ? 390 : 1280)).toFixed(4)})`
    { const h = $('hole').style; h.visibility = p > .148 && p < .442 ? 'inherit' : 'hidden'; h.left = sx - 2 + 'px'; h.top = sy - 2 + 'px'; h.width = sw + 4 + 'px'; h.height = sh + 4 + 'px'; h.background = p < .3 ? '#1B1F26' : '#F5F7FA'; $('fr').style.background = p < .3 ? '#14191F' : p < .636 ? '#F5F7FA' : '#fff' }
    if (over) bar.style.background = M || f < .8 ? '' : `rgba(5, 13, 24, ${lin(f, .8, 1).toFixed(3)})`
    { const on = p < .275 ? 0 : p < .31 ? 1 : 2; $('play').style.setProperty('--mo', lin(f, .6, 1).toFixed(3)); if (M) [...$('play').children].forEach((e, i) => e.classList.toggle('dimmed', f > .97 && i !== on)) } show($('play'), p > .148 && p < .442 ? 1 : 0); show($('w'), (M ? 1 - f : 1) * (1 - lin(p, .984, .996)))
    // the same picture carries the deck over into the space
    const g = at(p, .515, .635), { box: b, img: i } = G.cover, bx = mix(sx, b[0], g), by = mix(sy, b[1], g), bw = mix(sw, b[2], g), bh = mix(sh, b[3], g)
    show($('art'), lin(p, .49, .512) * (1 - lin(p, .642, .655))); $('art').style.clipPath = `inset(${by.toFixed(2)}px ${(W - bx - bw).toFixed(2)}px ${(H - by - bh).toFixed(2)}px ${bx.toFixed(2)}px)`
    $('art').firstElementChild.style.transform = `translate(${mix(sx, i[0], g).toFixed(2)}px,${mix(sy, i[1], g).toFixed(2)}px) scale(${(mix(sw, i[2], g) / W).toFixed(4)})`
    show($('u1'), p < .636 ? 1 - lin(g, .22, .6) : 0); show($('u2'), p > .512 ? lin(g, .5, .9) : 0); { const l = sx * (1 - g), t = sy * (1 - g), r = (W - sx - sw) * (1 - g), o = (H - sy - sh) * (1 - g); $('u2').style.clipPath = g === 1 ? 'none' : `inset(${t.toFixed(1)}px ${r.toFixed(1)}px ${o.toFixed(1)}px ${l.toFixed(1)}px round ${(10 * Math.min(1, g * 6) * (1 - g)).toFixed(1)}px)`; const q = $('rim').style; q.visibility = p > .512 && g < 1 ? 'inherit' : 'hidden'; q.opacity = Math.min(1, g * 5); q.transform = `translate(${l.toFixed(1)}px,${t.toFixed(1)}px) scale(${((W - l - r) / W).toFixed(4)},${((H - t - o) / H).toFixed(4)})` }
    // the workbook comes up from below, the space steps back
    const up = at(p, .745, .845); T($('u3'), 0, (1 - up) * H * 1.06, 1); show($('u3'), up > 0 ? 1 : 0); $('dim').style.opacity = (up * .45).toFixed(3); T($('u2'), 0, -up * 26, 1 - up * .045)
    // the place steps back while the work is on the table, and returns at the end
    const day = at(p, .885, .965), move = `translateY(${(-a * 14 + end * 14).toFixed(1)}px) scale(${(1 + .15 * at(p, .86, 1)).toFixed(4)})`
    $('veil').style.opacity = ((M ? .93 : .72) * at(p, .02, .13) * (1 - end)).toFixed(3); $('world').style.transform = $('sun').style.transform = move; show($('morning'), day)
    // the train comes in from the left and runs into the window, where it is on the slide; in the morning it comes out again and goes on
    if (window.__rail) { __rail($('world'), $('late'), vw * (M ? .3 : .115) + vw * (M ? .5 : .42) * lin(p, 0, .13) - vw * .3 * (1 - came)); if (p > .86) __rail($('sun'), $('early'), vw * mix(.18, .93, lin(p, .88, 1))) }
    if (over) { bar.classList.toggle('dark', day < .5); bar.classList.toggle('sky', day >= .5); if (pinned) bar.classList.toggle('ground', day > .25 && day < .75) }
    for (const [id, ...r] of [['c1', .22, .255, .335, .36], ['c2', .425, .455, .505, .53], ['c3', .625, .66, .74, .765], ['c4', .83, .86, .9, .915]]) { const o = band(p, ...r); $(id).style.opacity = o.toFixed(3); $(id).style.transform = `translateY(${((1 - o) * 8).toFixed(1)}px)` } // (faded, never hidden: the headings of the film are there for whoever listens to the page)
    const fo = at(p, .95, .988), row = at(p, .915, .975), say = lin(p, .945, .972)
    for (const [id, x, o] of [['n0', -gap, 1], ['n1', 0, 1], ['n2', gap, 1]]) { const e = $(id); show(e, row > 0 ? o : 0); e.style.setProperty('--fw', `${(W * sc).toFixed(1)}px`); e.style.setProperty('--say', say.toFixed(3)); if (id === 'n2') e.style.setProperty('--pic', lin(p, .972, .98).toFixed(3)); e.style.transform = `translate(${M ? 0 : mix(ex, x, id === 'n2' ? 1 : row).toFixed(1)}px,${(M ? yc - (2 - id[1]) * (th + 12) * (id === 'n2' ? 0 : row) : yc).toFixed(1)}px)` }
    $('file').style.opacity = fo.toFixed(3); $('file').querySelector('.acts').style.visibility = fo < .5 ? 'hidden' : 'visible'; $('file').style.transform = `translateY(${((1 - fo) * 14).toFixed(1)}px)`
  }
  // it arrives when the page opens
  if (!calm) { let t0 = 0; const go = (t) => { t0 ||= t; came = 1 - (1 - Math.min(1, (t - t0) / 2600)) ** 3; if (!raf) paint(cur); if (came < 1) requestAnimationFrame(go) }; requestAnimationFrame(go) }
  // who asked for less motion gets the same scenes as stills
  const HOLD = [0, .3, .47, .7, .87, 1]
  const want = () => { const r = film.getBoundingClientRect(); over = r.bottom > 40; pinned = r.bottom > innerHeight - 6; if (!over) { bar.style.background = ''; show($('get'), 1) } const t = Math.min(reach, clamp(-r.top / (r.height - vh))); return calm ? HOLD.filter((h) => h <= reach).reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a) : t }
  const tick = () => { const t = want(); cur += (t - cur) * (calm ? 1 : .13); if (Math.abs(t - cur) < .0002) cur = t; paint(cur); raf = cur === t ? 0 : requestAnimationFrame(tick) }
  window.__at = (p) => { cancelAnimationFrame(raf); raf = 0; cur = p; paint(p) }; window.__at.HOLD = HOLD // for a picture of one moment
  // The pictures of later scenes are fetched when somebody starts to scroll, one scene after the other, and the film
  // waits for the one it needs: nobody sees a scene without its picture. (A phone has two that a wide window never shows.)
  const load = (where) => Promise.all([...document.querySelectorAll(where)].flatMap((b) => [...b.querySelectorAll('img[data-src]')]).filter((i) => M || !i.classList.contains('mo')).map((i) => { for (const s of i.parentElement.tagName === 'PICTURE' ? i.parentElement.querySelectorAll('[data-srcset]') : []) { s.srcset = s.dataset.srcset; delete s.dataset.srcset } i.src = i.dataset.src; delete i.dataset.src; return i.decode().catch(() => {}) }))
  let reels = null; const bring = () => reels ??= (async () => { for (const [n, [, where]] of REELS.entries()) { await load(where); reach = REELS[n + 1]?.[0] ?? 1; raf ||= requestAnimationFrame(tick) } })()
  const start = () => { if (flat) load('.name'); else if (film.getBoundingClientRect().bottom > 0) bring() }
  for (const t of ['scroll', 'wheel', 'touchstart', 'keydown']) addEventListener(t, start, { passive: true })
  window.__at.ready = bring; window.__at.where = () => cur
  addEventListener('resize', measure); measure(); document.fonts?.ready.then(measure); new ResizeObserver(() => measure()).observe($('lead')) // (larger letters, wider spaces: the windows make room)
  addEventListener('scroll', () => { raf ||= requestAnimationFrame(tick) }, { passive: true })
})()

;/* the edge of light over the text of the file: by finger, by mouse, by the arrow keys */
(() => {
  const box = document.querySelector('.edge'); if (!box) return
  const grip = box.querySelector('.grip'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches; let e = 57, touched = false
  const set = (v) => { e = Math.min(97, Math.max(4, v)); box.style.setProperty('--e', e.toFixed(2)); grip.setAttribute('aria-valuenow', Math.round(e)) }
  grip.onpointerdown = (d) => { touched = true; grip.setPointerCapture(d.pointerId); const w = box.clientWidth, o = e - d.clientX / w * 100; grip.onpointermove = (m) => set(m.clientX / w * 100 + o); grip.onpointerup = grip.onpointercancel = () => { grip.onpointermove = null } }
  grip.onkeydown = (d) => { const s = { ArrowLeft: -3, ArrowDown: -3, ArrowRight: 3, ArrowUp: 3, Home: -100, End: 100 }[d.key]; if (s) { d.preventDefault(); touched = true; set(e + s) } }
  // once, when it comes into view, the light walks over the page and back
  if (calm) return
  new IntersectionObserver((seen, io) => { if (!seen.some((x) => x.isIntersecting)) return; io.disconnect(); const t0 = performance.now(), go = (t) => { if (touched) return; const q = Math.min(1, (t - t0) / 3400), io = (v) => v < .5 ? 4 * v ** 3 : 1 - (-2 * v + 2) ** 3 / 2; set(q < .56 ? 94 - 64 * io(q / .56) : 30 + 27 * io((q - .56) / .44)); if (q < 1) requestAnimationFrame(go) }; requestAnimationFrame(go) }, { threshold: .5 }).observe(box)
})()
