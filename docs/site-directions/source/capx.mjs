// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// The space at full height, for the scene that belongs to it; and where its blocks stand, for the third page.
import { createRequire } from 'node:module'
import fs from 'node:fs'
const { chromium } = createRequire('/')('playwright')
const D=new URL('../../../working/site-directions/',import.meta.url).pathname
const b=await chromium.launch()
const c=await b.newContext({viewport:{width:1440,height:1140},deviceScaleFactor:2,colorScheme:'light'});await c.route(/^https?:/,r=>r.abort())
const p=await c.newPage();await p.goto(`file://${D}out/space.html`);await p.waitForTimeout(1800);await p.mouse.move(5,1130);await p.screenshot({path:`${D}cap/space-tall.png`})
await p.setViewportSize({width:1440,height:800});await p.waitForTimeout(500)
const geo=await p.evaluate(()=>({blocks:[...document.querySelectorAll('[data-block-id]')].map(e=>{const r=e.getBoundingClientRect();return[e.dataset.blockId,Math.round(r.x),Math.round(r.y),Math.round(r.width),Math.round(r.height)]}).filter(a=>a[4]>0&&a[2]<800)}))
fs.writeFileSync(D+'out/space-geo.json',JSON.stringify(geo.blocks));console.log(JSON.stringify(geo).slice(0,1500))
{const c=await b.newContext({viewport:{width:620,height:1800},deviceScaleFactor:2,colorScheme:'light'});await c.route(/^https?:/,r=>r.abort());await c.addInitScript(()=>localStorage.setItem('bento-theme','light'));const p=await c.newPage();await p.goto(`file://${D}out/space.html`);await p.waitForTimeout(1800);await p.screenshot({path:`${D}cap/space-light-620x1800.png`})}
await b.close()
