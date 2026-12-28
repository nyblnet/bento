// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The same on a phone.
import { createRequire } from 'node:module'
const { chromium } = createRequire('/')('playwright')
const D=new URL('../../../working/site-directions/',import.meta.url).pathname
const b=await chromium.launch()
const H=+(process.argv[2]||560)
await Promise.all([['deck','dark'],['space','dark'],['book-dark','dark'],['deck','light'],['space','light'],['book','light']].map(async([f,t])=>{const c=await b.newContext({viewport:{width:390,height:+(process.argv[2]||560)},deviceScaleFactor:3,isMobile:true,hasTouch:true,colorScheme:t});await c.route(/^https?:/,r=>r.abort());await c.addInitScript(t=>localStorage.setItem('bento-theme',t),t);const p=await c.newPage();await p.goto(`file://${D}out/${f}.html`);await p.waitForTimeout(2500)
 if(f.startsWith('book')){await p.touchscreen.tap(130,236);await p.waitForTimeout(500)}
 await p.screenshot({path:`${D}cap/m${process.argv[2]||''}-${f.replace('-dark','')}-${t}.png`});
 if(f==='deck'&&H===560){await p.setViewportSize({width:390,height:400});await p.waitForTimeout(900);await p.screenshot({path:`${D}cap/m400-deck-${t}.png`});await p.setViewportSize({width:390,height:560});await p.waitForTimeout(500)}
 if(f==='deck'&&H===900){await p.touchscreen.tap(296,26);await p.waitForTimeout(500);await p.touchscreen.tap(203,84);await p.waitForTimeout(700);await p.touchscreen.tap(296,26);await p.waitForTimeout(500)
  await p.evaluate(()=>{const r=document.querySelector('input[type=range]');for(let v=+r.min;v<=+r.max;v+=5){r.value=v;r.dispatchEvent(new Event('input',{bubbles:true}));const c=[...document.querySelectorAll('*')].find(e=>/^\s*1\s*Cover\s*$/.test(e.textContent)&&e.children.length<3&&e.getBoundingClientRect().top>200);if(c&&c.parentElement.getBoundingClientRect().width>345)break}})
  await p.waitForTimeout(500);await p.evaluate(()=>{const c=[...document.querySelectorAll('*')].filter(e=>/^\s*7\s*Close\s*$/.test(e.textContent)).at(-1)?.closest('[data-id],[data-slide-id],[draggable],button,li,figure')||[...document.querySelectorAll('*')].filter(e=>/^\s*7\s*Close\s*$/.test(e.textContent))[0];c.click()})
  await p.evaluate(()=>{for(const e of document.querySelectorAll('*'))if(e.scrollTop>0)e.scrollTop=0})
  await p.waitForTimeout(900);await p.screenshot({path:`${D}cap/m${process.argv[2]||''}-sorter-${t}.png`})}}))
await b.close()
