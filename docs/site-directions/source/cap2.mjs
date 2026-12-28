// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The first slides as presented, and the apps at the sizes of the tiles.
import { createRequire } from 'node:module'
const { chromium } = createRequire('/')('playwright')
const D=new URL('../../../working/site-directions/',import.meta.url).pathname
const b=await chromium.launch()
const open=async(f,t,w,h,dpr,o={})=>{const c=await b.newContext({viewport:{width:w,height:h},deviceScaleFactor:dpr,colorScheme:t,...o});await c.route(/^https?:/,r=>r.abort());await c.addInitScript(t=>localStorage.setItem('bento-theme',t),t);const p=await c.newPage();await p.goto(`file://${D}out/${f}.html`);await p.waitForTimeout(1800);return p}
await Promise.all([
 (async()=>{const p=await open('deck','dark',1280,720,2);await p.evaluate(()=>[...document.querySelectorAll('button')].find(b=>/Slideshow/.test(b.textContent)).click());await p.waitForTimeout(3000);await p.addStyleTag({content:'.slide-number,.progress{display:none!important}'});await p.screenshot({path:D+'cap/slide1.png'});for(let i=2;i<=3;i++){await p.keyboard.press('ArrowRight');await p.waitForTimeout(2600);await p.screenshot({path:`${D}cap/slide${i}.png`})}})(),
 ...[['deck','light',980,640],['deck','dark',980,640],['space','light',620,900],['book','light',980,520],['book','light',760,620]].map(async([f,t,w,h])=>{const p=await open(f,t,w,h,2);await p.mouse.move(3,h-3);await p.screenshot({path:`${D}cap/${f}-${t}-${w}x${h}.png`})}),
])
await b.close()
