// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Pictures of the three apps at 1440 by 800, light and dark.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const D=new URL('../../working/site-pictures/',import.meta.url).pathname; fs.mkdirSync(D+'cap',{recursive:true})
const b=await chromium.launch()
// name, file, theme, w, h, dpr, act
const J=[
 ['slides-dark','deck','dark',1440,800,2],['slides-light','deck','light',1440,800,2],
 ['slides-map','deck','dark',1440,800,2,'second'],
 ['space-dark','space','dark',1440,800,2],['space-light','space','light',1440,800,2],
 ['book-dark','book-dark','dark',1440,800,2,'close'],['book-light','book','light',1440,800,2,'close'],
]
await Promise.all(J.map(async([n,f,t,w,h,dpr,act])=>{const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:dpr,colorScheme:t});await c.route(/^https?:/,r=>r.abort());await c.addInitScript(t=>localStorage.setItem('bento-theme',t),t);const p=await c.newPage();await p.goto(`file://${D}out/${f}.html`);await p.waitForTimeout(2200)
 if(act==='second'){await p.evaluate(()=>document.querySelectorAll('.ed-sidebar .ed-thumb')[1].click());await p.waitForTimeout(700)}
 if(act==='close'){await p.mouse.click(1187,423);await p.waitForTimeout(400);await p.mouse.click(470,295);await p.waitForTimeout(400)}
 await p.mouse.move(5,790);await p.waitForTimeout(300);await p.screenshot({path:`${D}cap/${n}.png`})}))
await b.close()
