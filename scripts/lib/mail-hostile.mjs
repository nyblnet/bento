// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The hostile message the mail browser rigs open, and the count of its green
// block's pixels (the proof that a message was really drawn).

export const PWN = (n) => `window.PWNED=${n};try{parent.PWNED=${n}}catch(e){};try{top.PWNED=${n}}catch(e){}`
export const HOSTILE_HTML = `<html><head>
<base href="https://evil.example/base/">
<meta http-equiv="refresh" content="0;url=https://evil.example/refresh">
<link rel="stylesheet" href="https://evil.example/link.css">
<style>@import url("https://evil.example/import.css"); body{background:url(https://evil.example/bg.png)} .keep{color:#a00}
:root{--u:url(https://evil.example/var.png)} p{background:var(--u)} div{background:image-set("https://evil.example/set.png" 1x)} @font-face{font-family:F;src:url(https://evil.example/font.woff)} .keep{font-family:F}
</style>
</head><body onload="${PWN(1)}" background="https://evil.example/body.png">
<script>${PWN(2)}</script>
<p class="keep">Visible text of the message.</p>
<img src="https://img.example/one.png" width="300" height="80" alt="one" onerror="${PWN(3)}" onload="${PWN(3)}">
<img src="https://img.example/two.png" alt="two">
<img src="https://track.example/pixel.gif" width="1" height="1" alt="">
<img src="x" onerror="${PWN(4)}">
<a href="javascript:${PWN(5)}">a javascript link</a>
<a href="https://evil.example/login" onclick="${PWN(6)}">www.mybank.example/login</a>
<form action="https://evil.example/form" method="post"><input name="user"><button type="submit">Sign in</button></form>
<svg onload="${PWN(7)}"><script>${PWN(8)}</script><a href="javascript:${PWN(8)}"><text>svg</text></a></svg>
<iframe src="https://evil.example/frame"></iframe>
<iframe srcdoc="&lt;script&gt;${PWN(9)}&lt;/script&gt;"></iframe>
<object data="https://evil.example/object"></object><embed src="https://evil.example/embed">
<div style="background:url(https://evil.example/div.png);width:40px" onmouseover="${PWN(10)}">a styled div</div>
<a href="mailto:someone@example.com">write to us</a>
<div style="background-color:rgb(12, 200, 90);width:200px;height:60px"></div>
<div style="height:3000px"></div><p>The last line.</p>
<math><mtext><script>${PWN(11)}</script></mtext></math>
</body></html>`

export const SUBJECT = '<img src=x onerror=window.PWNED=20>'
export const SENDER = '<script>window.PWNED=21</script>'
export const LABEL = '<b onmouseover=window.PWNED=22>label</b>'
export const FILENAME = '<img src=x onerror=window.PWNED=23>.txt'
const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
export const hostileRaw = [
  `From: "${SENDER.replace(/"/g, '')}" <mallory@evil.example>`,
  'To: you@example.com',
  'Reply-To: other@evil.example',
  `Subject: ${SUBJECT}`,
  'Date: Mon, 30 Nov 2026 10:00:00 +0000',
  'Message-ID: <hostile@evil.example>',
  'MIME-Version: 1.0',
  'Content-Type: multipart/mixed; boundary="mix"',
  '',
  '--mix',
  'Content-Type: text/html; charset=utf-8',
  'Content-Transfer-Encoding: base64',
  '',
  b64(HOSTILE_HTML).replace(/(.{76})/g, '$1\r\n'),
  '--mix',
  `Content-Type: text/plain; name="${FILENAME}"`,
  `Content-Disposition: attachment; filename="${FILENAME}"`,
  '',
  'attached',
  '--mix--',
  '',
].join('\r\n')

/** Pixels of the message's green block in a screenshot (a PNG buffer), counted in `page`. */
export const greenPixels = (page, png) => page.evaluate(async (src) => {
  const img = new Image(); img.src = src; await img.decode()
  const c = document.createElement('canvas'); c.width = img.width; c.height = img.height
  const g = c.getContext('2d'); g.drawImage(img, 0, 0)
  const d = g.getImageData(0, 0, c.width, c.height).data
  let n = 0
  for (let i = 0; i < d.length; i += 4) if (Math.abs(d[i] - 12) < 12 && Math.abs(d[i + 1] - 200) < 12 && Math.abs(d[i + 2] - 90) < 12) n++
  return n
}, `data:image/png;base64,${png.toString('base64')}`)
