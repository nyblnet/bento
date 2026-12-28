/* The deck in the picture, opened in the real bento/slides: the released file is
   fetched, the deck goes into its #bento-doc block (docs/agents.md), and it runs
   in a frame on this page. Nothing is sent anywhere. */
(() => {
  const SHELL = 'https://bento.page/releases/slides/Bento_Slides.bento.html', BYTES = 854624
  let url = null, dlg = null
  const script = (src) => new Promise((ok, no) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = no; document.head.append(s) })
  const file = async (tell) => {
    if (url) return url
    if (!window.VESPER) await script('deck.js')
    const r = await fetch(SHELL); if (!r.ok) throw new Error(r.status)
    const rd = r.body.getReader(), parts = []; let n = 0
    for (;;) { const { done, value } = await rd.read(); if (done) break; parts.push(value); n += value.length; tell(n / BYTES) }
    const json = JSON.stringify(window.VESPER).replace(/</g, '\\u003c'), html = await new Blob(parts).text()
    return url = URL.createObjectURL(new Blob([html.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/, () => `<script type="application/bento+json" id="bento-doc">\n${json}\n</scr` + 'ipt>')], { type: 'text/html' }))
  }
  const open = async (e) => {
    e.preventDefault()
    if (!dlg) {
      dlg = document.createElement('dialog'); dlg.className = 'live'
      dlg.innerHTML = '<div class="top"><b>Winter timetable 2027/28.bento.html</b><span>This is the real bento/slides, running in this page.</span><button class="btn sm" type="button">Close</button></div><div class="room"><p role="status">Fetching the app, 855 KB</p><i></i></div>'
      document.body.append(dlg); dlg.querySelector('button').onclick = () => dlg.close()
    }
    dlg.showModal(); if (dlg.querySelector('iframe')) return
    const room = dlg.querySelector('.room'), bar = room.querySelector('i'), say = room.querySelector('p')
    try {
      const src = await file((t) => { bar.style.transform = `scaleX(${Math.min(1, t)})` }), f = document.createElement('iframe')
      f.title = 'bento/slides with the deck “Winter timetable 2027/28”'; f.src = src; f.onload = () => f.classList.add('on'); room.append(f)
    } catch { say.innerHTML = 'The app could not be fetched. <a href="https://bento.page/slides/">Open bento/slides</a> instead.'; bar.style.transform = 'scaleX(0)' }
  }
  document.querySelectorAll('[data-live]').forEach((b) => b.addEventListener('click', open))
})()
