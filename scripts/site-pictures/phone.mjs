// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The same on a phone.
import { createRequire } from 'node:module'
const { chromium } = createRequire('/')('playwright')
const D=new URL('../../working/site-pictures/',import.meta.url).pathname
const b=await chromium.launch()
await Promise.all([['deck','dark'],['space','dark'],['book-dark','dark'],['deck','light'],['space','light'],['book','light']].map(async([f,t])=>{const c=await b.newContext({viewport:{width:390,height:560},deviceScaleFactor:3,isMobile:true,hasTouch:true,colorScheme:t});await c.route(/^https?:/,r=>r.abort());await c.addInitScript(t=>localStorage.setItem('bento-theme',t),t);const p=await c.newPage();await p.goto(`file://${D}out/${f}.html`);await p.waitForTimeout(2500)
 if(f.startsWith('book')){await p.touchscreen.tap(130,236);await p.waitForTimeout(500)}
 await p.screenshot({path:`${D}cap/m-${f.replace('-dark','')}-${t}.png`});
 if(f==='deck'){await p.setViewportSize({width:390,height:400});await p.waitForTimeout(900);await p.screenshot({path:`${D}cap/m400-deck-${t}.png`});await p.setViewportSize({width:390,height:560});await p.waitForTimeout(500)}
}))
await b.close()
