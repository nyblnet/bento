// SPDX-License-Identifier: MIT
// Copyright (c) 2026 The Bento authors
// Puts the three documents of Vesper into the built shells of slides, dash and spaces.
import fs from 'node:fs'
import { LINES, ROWS, MONTHS, T, byMonth } from './data.mjs'
import { fileURLToPath } from 'node:url'
const R=fileURLToPath(new URL('../..',import.meta.url)).replace(/\/$/,''), here=R+'/working/site-pictures/'
const fd=fs.readFileSync(R+'/slides/src/fontdata.ts','utf8'), font=(n)=>fd.match(new RegExp(`export const ${n}\\s*=\\s*'(data:[^']+)'`))[1]
const webp=(f)=>'data:image/webp;base64,'+fs.readFileSync(`${here}art/${f}.webp`).toString('base64')
const splice=(shell,doc)=>{const j=JSON.stringify(doc).replace(/</g,'\\u003c');return shell.replace(/<script type="application\/bento\+json" id="bento-doc">[\s\S]*?<\/script>/,()=>`<script type="application/bento+json" id="bento-doc">\n${j}\n</scr`+'ipt>')}
const INK='#0D1B2E',PANEL='#16273E',PEACH='#FF9E8A',SOFT='#FFC4B0',PAPER='#F4F1E9',STEEL='#5E7699',MIST='#B6C1D2',FR='Fraunces, Georgia, serif',IN="'Instrument Sans', 'Helvetica Neue', sans-serif"
const tx=(id,x,y,w,h,html,fontSize,o={})=>({id,type:'text',x,y,w,h,rotation:0,opacity:1,html,fontSize,fontFamily:IN,fontWeight:400,color:'#fff',align:'left',valign:'top',lineHeight:1.4,...o})
const sh=(id,shape,x,y,w,h,fill,o={})=>({id,type:'shape',shape,x,y,w,h,rotation:0,opacity:1,fill,stroke:'none',strokeWidth:0,radius:0,...o})
const H=(html,y=84,o={})=>tx('title',80,y,1000,120,html,54,{fontFamily:FR,fontWeight:900,lineHeight:1.04,color:INK,...o})
const mark=(dark,o={})=>[sh('star','ellipse',80,48,11,11,PEACH),tx('brand',99,41,300,26,'Vesper',17,{fontWeight:650,color:dark?'#fff':INK,letterSpacing:-.2,...o})]
const foot=(n,dark)=>tx('pg',1100,41,100,26,String(n),15,{align:'right',color:dark?'rgba(255,255,255,.5)':'rgba(13,27,46,.45)'})
// --- the map: cities where they are, projected
const C={Copenhagen:[12.57,55.68],Hamburg:[10,53.55],Stockholm:[18.07,59.33],Berlin:[13.4,52.52],Amsterdam:[4.9,52.37],Cologne:[6.96,50.94],Paris:[2.35,48.86],Basel:[7.59,47.56],Milan:[9.19,45.46],Venice:[12.33,45.44],Vienna:[16.37,48.21],Munich:[11.58,48.14],Dijon:[5.04,47.32],Malmo:[13,55.6]}
const P=(c)=>{const[lo,la]=C[c];return[596+(lo-2)*33,86+(59.6-la)*41]}
const route=(id,cs,color,w,o={})=>{const p=cs.map(P);let d=`M${p[0].map(v=>v.toFixed(1))}`;for(let i=0;i<p.length-1;i++){const a=p[i-1]||p[i],b=p[i],c=p[i+1],e=p[i+2]||c,k=.17;d+=`C${(b[0]+(c[0]-a[0])*k).toFixed(1)},${(b[1]+(c[1]-a[1])*k).toFixed(1)} ${(c[0]-(e[0]-b[0])*k).toFixed(1)},${(c[1]-(e[1]-b[1])*k).toFixed(1)} ${c[0].toFixed(1)},${c[1].toFixed(1)}`}
 const xs=p.map(q=>q[0]),ys=p.map(q=>q[1]),x=Math.min(...xs)-30,y=Math.min(...ys)-30,W=Math.max(...xs)-x+30,Hh=Math.max(...ys)-y+30
 return sh(id,'path',x,y,W,Hh,'transparent',{d,pathBox:[x,y,W,Hh],stroke:color,strokeWidth:w,...o})}
const lab={Copenhagen:[12,-12],Hamburg:[-86,-12],Stockholm:[-96,-12],Berlin:[14,-12],Amsterdam:[-96,-12],Cologne:[-74,-4],Paris:[-48,-26],Basel:[-52,2],Milan:[-52,4],Venice:[14,-10],Vienna:[14,-12],Munich:[12,-24]}
const city=(c,big)=>{const[x,y]=P(c),[a,b]=lab[c];return[sh('c-'+c,'ellipse',x-(big?7:5),y-(big?7:5),big?14:10,big?14:10,big?'#fff':PANEL,{stroke:big?PEACH:'#fff',strokeWidth:big?4:2.5}),tx('l-'+c,x+a,y+b,130,24,c,15,{fontWeight:600,color:'rgba(255,255,255,.92)'})]}
const k=(n)=>n.toLocaleString('en')
const slides=[
 {id:'v1',name:'Cover',background:INK,transition:'none',notes:'Two sentences, then the map. The picture is the N3 on the viaduct, twenty minutes before sunrise.',elements:[
  {id:'art',type:'image',x:0,y:0,w:1280,h:720,rotation:0,opacity:1,src:'asset:art',fit:'cover',radius:0,alt:'A lit night train crosses a viaduct before dawn'},
  ...mark(true),
  tx('title',76,112,1000,230,'Sleep through<br>Europe.',104,{fontFamily:FR,fontWeight:900,lineHeight:.98,letterSpacing:-1.4}),
  tx('sub',80,340,620,40,'Winter timetable 2027/28. The plan for the board.',22,{color:'rgba(255,255,255,.82)'})]},
 {id:'v2',name:'Lines',background:{},transition:'morph',notes:'N5 is the new line. It closes the gap to Sweden.',elements:[...mark(true),foot(2,true),
  H('Five lines.<br>One new.',136,{color:'#fff',fontSize:64,w:520,h:150}),
  tx('body',80,296,400,118,'From 12 December, Stockholm joins the network. You board after dinner and wake up in Hamburg, with a connection to every other line.',19,{color:MIST,lineHeight:1.5}),
  ...LINES.flatMap((l,i)=>[sh('b-'+l.id,'rect',80,440+i*42,46,28,l.id==='N5'?PEACH:'rgba(255,255,255,.12)',{radius:7}),tx('n-'+l.id,80,444+i*42,46,24,l.id,14,{align:'center',fontWeight:700,color:l.id==='N5'?INK:'#fff'}),tx('r-'+l.id,142,443+i*42,360,24,`${l.from} to ${l.to}`,17,{color:l.id==='N5'?'#fff':'rgba(255,255,255,.78)',fontWeight:l.id==='N5'?650:400})]),
  route('p1',['Copenhagen','Hamburg','Cologne','Basel'],'#8FA3BF',4),route('p2',['Amsterdam','Cologne','Munich','Vienna'],'#8FA3BF',4),route('p3',['Paris','Basel','Milan','Venice'],'#8FA3BF',4),route('p4',['Berlin','Munich','Milan'],'#8FA3BF',4),
  route('p5',['Stockholm','Copenhagen','Hamburg'],PEACH,6),
  ...['Copenhagen','Berlin','Amsterdam','Cologne','Paris','Basel','Milan','Venice','Vienna','Munich'].flatMap(c=>city(c)),...city('Stockholm',true),...city('Hamburg',true)]},
 {id:'v3',name:'Demand',background:PAPER,transition:'morph',notes:'Every month is ahead of last winter. N5 brings a quarter of the growth.',elements:[...mark(false),foot(3),
  H('Every month is ahead<br>of last winter.',128),
  sh('card','rect',80,262,790,392,'#FFFFFF',{radius:18,shadow:{x:0,y:16,blur:40,color:'rgba(22,39,62,.10)'}}),
  {id:'ch',type:'chart',x:100,y:280,w:750,h:360,rotation:0,opacity:1,preset:'bar',option:{color:['#C9D2DF',PEACH],grid:{left:64,right:16,top:20,bottom:58},xAxis:{type:'category',data:['December','January','February','March'],axisLabel:{fontSize:14,color:'#5B6B80'}},yAxis:{type:'value',axisLabel:{fontSize:13,color:'#8492A6'},splitLine:{lineStyle:{color:'rgba(13,27,46,.07)'}}},series:[{type:'bar',name:'Last winter',data:byMonth.map(m=>m.last),itemStyle:{color:'#C9D2DF',borderRadius:6}},{type:'bar',name:'This winter',data:byMonth.map(m=>m.sold),itemStyle:{color:PEACH,borderRadius:6}}],legend:{show:true,bottom:0,textStyle:{fontSize:14}},tooltip:{trigger:'item',formatter:'{b}: {c}'}}},
  sh('side','rect',894,262,306,392,PANEL,{radius:18}),
  tx('big',922,290,260,100,`+${Math.round((T.sold/T.last-1)*100)}%`,82,{fontFamily:FR,fontWeight:900,color:PEACH,lineHeight:1,letterSpacing:4}),
  tx('bigt',922,392,250,60,'more berths sold<br>than last winter',18,{color:'#fff',lineHeight:1.4}),
  sh('hr','rect',922,474,250,1,'rgba(255,255,255,.18)'),
  tx('m1',922,494,250,60,`<b>${k(T.sold)}</b> berths`,17,{color:'#fff'}),tx('m2',922,524,250,60,`<b>${Math.round(T.occ*100)}%</b> occupancy`,17,{color:'#fff'}),tx('m3',922,554,250,60,`<b>€${(T.revenue/1e6).toFixed(1)} million</b> revenue`,17,{color:'#fff'}),
  tx('m4',922,606,250,40,'Source: Winter bookings, forecast of 3 September',12.5,{color:'rgba(255,255,255,.55)',lineHeight:1.35})]},
 {id:'v4',name:'Fares',background:PAPER,transition:'fade',notes:'Three ways to sleep, one price that includes breakfast.',elements:[...mark(false),foot(4),H('Three ways to sleep.',132),
  {id:'tb',type:'table',x:80,y:232,w:1120,h:380,rotation:0,opacity:1,header:true,columns:[{w:1.5},{w:1},{w:1},{w:1}],rows:[
   {cells:[{html:''},{html:'Couchette'},{html:'Sleeper'},{html:'Suite'}]},
   {cells:[{html:'From'},{html:'€59'},{html:'€119'},{html:'€209'}]},{cells:[{html:'Berths in a cabin'},{html:'4'},{html:'2'},{html:'1 or 2'}]},{cells:[{html:'Bedding and breakfast'},{html:'Included'},{html:'Included'},{html:'Included, à la carte'}]},{cells:[{html:'Shower'},{html:'Shared'},{html:'Shared'},{html:'Own'}]},{cells:[{html:'Change until'},{html:'7 days before'},{html:'The day before'},{html:'Departure'}]}],
   style:{headerBg:PANEL,headerColor:'#fff',borderColor:'rgba(22,39,62,.12)',borderWidth:1,cellPadX:22,cellPadY:15,fontSize:19,color:'#1E2A3A',radius:16}}]},
 {id:'v5',name:'Cabins',background:SOFT,transition:'morph',notes:'',elements:[...mark(false),foot(5),tx('title',80,150,1000,300,'You close your eyes<br>in Paris. You open<br>them in Venice.',84,{fontFamily:FR,fontWeight:900,lineHeight:1.02,color:INK,letterSpacing:-1}),tx('q',80,560,700,60,'20:51 to 08:34. No airport on either side.',24,{color:INK})]},
 {id:'v6',name:'Milestones',background:{},transition:'morph',notes:'',elements:[...mark(true),foot(6,true),H('Eleven weeks to the first night.',132,{color:'#fff'}),sh('ln','rect',80,398,1120,3,'rgba(255,255,255,.2)',{radius:2}),sh('ln2','rect',80,398,430,3,PEACH,{radius:2}),
  ...[['27 Sep','Tickets on sale','Five lines, 63 stations',1],['18 Oct','Test run N5','Stockholm to Hamburg, empty',1],['15 Nov','Crews trained','112 people in four depots',0],['1 Dec','Safety case signed','Sweden, Denmark, Germany',0],['12 Dec','First night','N5 leaves at 17:42',0]].flatMap(([a,b,c,d],i)=>[sh('d'+i,'ellipse',80+i*232,389,21,21,d?PEACH:PANEL,{stroke:d?PEACH:'#8FA3BF',strokeWidth:3}),tx('a'+i,80+i*232,330,210,30,a,17,{color:d?PEACH:MIST,fontWeight:650}),tx('t'+i,80+i*232,436,210,60,b,22,{fontWeight:650,lineHeight:1.2}),tx('u'+i,80+i*232,470,200,60,c,16,{color:MIST})])]},
 {id:'v7',name:'Close',background:INK,transition:'morph',notes:'',elements:[{id:'art',type:'image',x:0,y:0,w:1280,h:720,rotation:0,opacity:1,src:'asset:close',fit:'cover',radius:0,alt:'The train from close by'},...mark(true),tx('title',76,120,900,120,'Good night.',96,{fontFamily:FR,fontWeight:900,lineHeight:1})]},
]
const night={angle:160,stops:[{at:0,color:'#1C3049'},{at:.55,color:'#0F1D31'},{at:1,color:'#2A2838'}]}
for(const s of slides)if(typeof s.background==='object'){s.background=INK;s.elements.unshift(sh('bg','rect',0,0,1280,720,INK,{fillGradient:night}))}
const deck={format:'bento/slides',version:1,docId:'5b0c2f60-7a1e-4c0b-9c55-0a1b2c3d4e5f',title:'Winter timetable 2027/28',size:{width:1280,height:720},theme:{background:PAPER,color:INK,accent:PEACH,fontFamily:IN,headingFamily:FR},assets:{'font-fraunces':font('FRAUNCES_900'),'font-instrument':font('INSTRUMENT_VAR'),art:webp('deck'),close:webp('close')},fonts:[{family:'Fraunces',asset:'font-fraunces',weight:'900'},{family:'Instrument Sans',asset:'font-instrument',weight:'100 900'}],slides,modified:'2027-09-14T08:00:00.000Z'}
// ------------------------------------------------------------------ workbook
const cols=(ids)=>ids
const N=ROWS.length,HB='#16273E',LN='#E3E7EE',mut='#6B7A90'
const DARK=process.argv.includes('dark'),LNc=DARK?'#26334A':LN,mu=DARK?'#8FA0B8':mut
const cells={B1:{v:'Winter 2027/28',size:16,bold:true},B2:{v:'Forecast, 3 September',color:mu}}
const kp=[['B','Berths, forecast','=D13','#,##0'],['C','Revenue','=H13/1000000','€0.0"M"'],['E','Occupancy','=E13','0%'],['G','On last winter','=G13','+0%;-0%']]
for(const[c,l,f,fm]of kp){cells[c+'4']={v:l,color:mu};cells[c+'5']={f,format:fm,size:20,bold:true,align:'left',...(c==='G'?{color:DARK?'#8FD3B0':'#1B7A52'}:{})}}
;['Line','Route','Berths','Forecast','Occupancy','Last winter','Change','Revenue'].forEach((h,i)=>{cells['ABCDEFGH'[i]+'7']={v:h,bold:true,bg:DARK?'#1D2B42':HB,color:'#FFFFFF',align:i>1?'right':'left'}})
LINES.forEach((l,i)=>{const r=8+i,q=(c)=>`=SUMIF(Bookings!A1:A${N},A${r},Bookings!${c}1:${c}${N})`,bd={border:'b',borderColor:LNc},nw=l.id==='N5'?{bg:DARK?'#33272F':'#FFF1EC',...(DARK?{color:'#F2F0EA'}:{})}:{}
 cells['A'+r]={v:l.id,bold:true,...bd,...nw};cells['B'+r]={v:`${l.from} – ${l.to}`,...bd,...nw};cells['C'+r]={f:q('E'),format:'#,##0',...bd,...nw};cells['D'+r]={f:q('F'),format:'#,##0',...bd,...nw};cells['E'+r]={f:`=D${r}/C${r}`,format:'0%',...bd,...nw};cells['F'+r]={f:q('H'),format:'#,##0',...bd,...nw};cells['G'+r]=l.id==='N5'?{...nw,v:'New line',align:'right',color:DARK?PEACH:'#C2492F',bold:true,...bd}:{f:`=D${r}/F${r}-1`,format:'+0%;-0%',...bd,...nw};cells['H'+r]={f:q('J'),format:'€#,##0',...bd,...nw}})
{const t={bold:true,border:'t',borderColor:DARK?'#8FA0B8':'#16273E'};cells.A13={v:'All',...t};cells.B13={v:'',...t};for(const c of 'CDFH')cells[c+'13']={f:`=SUM(${c}8:${c}12)`,format:c==='H'?'€#,##0':'#,##0',...t};cells.E13={f:'=D13/C13',format:'0%',...t};cells.G13={f:'=D13/F13-1',format:'+0%;-0%',...t}}
MONTHS.forEach(([m,d],i)=>{const r=8+i,q=(c)=>`=SUMIF(Bookings!C1:C${N},"${{Dec:'December',Jan:'January',Feb:'February',Mar:'March'}[m]}",Bookings!${c}1:${c}${N})`,bd={border:'b',borderColor:LNc};cells['J'+r]={v:{Dec:'December',Jan:'January',Feb:'February',Mar:'March'}[m],...bd};cells['K'+r]={f:q('H'),format:'#,##0',...bd};cells['L'+r]={f:q('F'),format:'#,##0',...bd}})
;[['J','Month'],['K','Last winter'],['L','Forecast']].forEach(([c,h],i)=>{cells[c+'7']={v:h,bold:true,bg:DARK?'#1D2B42':HB,color:'#FFFFFF',align:i?'right':'left'}})
const summary={id:'summary',name:'Summary',kind:'canvas',cols:{A:44,B:168,C:112,D:100,E:100,F:104,G:104,H:124,I:40,J:120,K:124,L:124},rows:{'1':38,'5':40},cells,
 'chart:c1':{kind:'bar',title:'Berths by month',legend:true,colors:{s1:'#C3CDDB',s2:PEACH}},'chartData:c1':{cats:'J8:J11',series:[{id:'s1',values:'K8:K11',name:'K7'},{id:'s2',values:'L8:L11',name:'L7'}]},'chartAt:c1':{r:14,c:0,dx:0,dy:0,w:634,h:306},
 'chart:c2':{kind:'bar',title:'Revenue by line',legend:false,colors:{r:DARK?'#8FA3BF':'#5E7699'}},'chartData:c2':{cats:'A8:A12',series:[{id:'r',values:'H8:H12',name:'H7'}]},'chartAt:c2':{r:14,c:6,dx:16,dy:0,w:612,h:306}}
const book={format:'bento/dash',version:1,policy:'bento-dash-1',docId:'7c1d3a71-8b2f-4d1c-8d66-1b2c3d4e5f60',title:'Winter bookings',
 sheets:[summary,{id:'bookings',name:'Bookings',kind:'table',rids:[[1,ROWS.length]],columns:[
   {id:'line',name:'Line',type:'text',role:'label',w:74},{id:'route',name:'Route',type:'text',w:200},{id:'month',name:'Month',type:'text',w:104},{id:'status',name:'Status',type:'text',w:118,validate:{kind:'list',list:['New','On plan','Nearly full','Watch'],on:'warn'}},
   {id:'berths',name:'Berths',type:'number',format:'#,##0',w:96},{id:'sold',name:'Forecast',type:'number',format:'#,##0',w:104},{id:'occ',name:'Occupancy',type:'percent',format:'0%',w:116,formula:'sold / berths'},{id:'last',name:'Last winter',type:'number',format:'#,##0',w:112},{id:'fare',name:'Fare',type:'money',unit:'EUR',format:'€#,##0',w:84},{id:'rev',name:'Revenue',type:'money',unit:'EUR',format:'€#,##0',w:130,formula:'sold * fare'}],
  data:{line:{enc:'raw',v:ROWS.map(r=>r.line)},route:{enc:'raw',v:ROWS.map(r=>r.route)},month:{enc:'raw',v:ROWS.map(r=>({Dec:'December',Jan:'January',Feb:'February',Mar:'March'})[r.m])},status:{enc:'raw',v:ROWS.map(r=>r.status)},berths:{enc:'raw',v:ROWS.map(r=>r.berths)},sold:{enc:'raw',v:ROWS.map(r=>r.sold)},last:{enc:'raw',v:ROWS.map(r=>r.last)},fare:{enc:'raw',v:ROWS.map(r=>r.fare)}},
  totals:{berths:'sum',sold:'sum',occ:'avg',last:'sum',rev:'sum'},condfmt:{occ:[{kind:'cellValue',op:'>',value:.9,style:{bg:'#FFE3DA',color:'#8A2F1C'}}],rev:[{kind:'dataBar',color:'#FFC4B0'}]},
  steps:[{op:'import',from:'Reservations export',at:'2027-09-03',rows:ROWS.length,note:'Forecast of 3 September'}]},
  {id:'byline',name:'By line',kind:'pivot',pivot:{from:'bookings',rows:['route'],cols:['month'],values:[{col:'sold',fn:'sum'}]}}],
 views:[{id:'overview',name:'Winter overview',w:12,h:7,tiles:[
   {id:'k1',kind:'kpi',x:0,y:0,w:3,h:1,title:'Berths, forecast',bind:{sheet:'bookings',col:'sold',agg:'sum'},compare:{of:'all'}},
   {id:'k2',kind:'kpi',x:3,y:0,w:3,h:1,title:'Revenue',bind:{sheet:'bookings',col:'rev',agg:'sum'},compare:{of:'all'}},
   {id:'k3',kind:'kpi',x:6,y:0,w:3,h:1,title:'Occupancy',bind:{sheet:'bookings',col:'occ',agg:'avg'},compare:{of:'all'}},
   {id:'k4',kind:'kpi',x:9,y:0,w:3,h:1,title:'Last winter',bind:{sheet:'bookings',col:'last',agg:'sum'},compare:{of:'all'}},
   {id:'c1',kind:'chart',x:0,y:1,w:7,h:3,title:'Berths by month',chart:'bar',bind:{sheet:'bookings',x:'month',series:['last','sold'],agg:'sum'},option:{color:['#C3CDDB','#FF9E8A']}},
   {id:'c2',kind:'chart',x:7,y:1,w:5,h:3,title:'Revenue by line',chart:'pie',bind:{sheet:'bookings',x:'line',series:['rev'],agg:'sum'},option:{color:['#16273E','#5E7699','#FF9E8A','#A9B8CC','#FFC4B0']}},
   {id:'t1',kind:'table',x:0,y:4,w:12,h:3,title:'Lines',bind:{sheet:'bookings',by:'route'}}]}],
 theme:{background:'#FFFFFF',color:'#1E2A3A',accent:PEACH,fontFamily:"ui-sans-serif, system-ui, sans-serif"},modified:'2027-09-14T08:00:00.000Z'}
// ------------------------------------------------------------------ space
let bid=0;const b=(type,html='',o={})=>({id:'b'+(++bid),type,html,...o}),prop=(key,value,html)=>b('prop',html,{key,value})
const SL={todo:'Todo',doing:'In progress',review:'In review',done:'Done'},cap=(x)=>x[0].toUpperCase()+x.slice(1)
const issue=(id,title,status,who,due,labels,prio='medium',body='')=>({id,title,parent:'board',icon:'',blocks:[prop('status',status,`Status: ${SL[status]}`),prop('assignee',who,`Assignee: ${who}`),prop('due',due,`Due: ${due}`),prop('labels',labels,`Labels: ${labels.join(', ')}`),prop('priority',prio,`Priority: ${cap(prio)}`),b('p',body)]})
const to=(id,name)=>`<a href="#p/${id}">${name}</a>`,li=(...t)=>t.map((x)=>b('bullet',x)),td=(...t)=>t.map(([x,done])=>b('todo',x,done?{done:true}:{}))
/** What the night team knows about each line. */
const LINE={
 n1:[b('p',`Leaves Copenhagen at 18:40, arrives in Basel at 07:55. 284 berths a night. In Basel it meets the ${to('n3','N3')}.`),b('h3','Good to know'),...li('The 05:10 slot at Copenhagen Airport is ours: '+to('i7','Slot at Copenhagen Airport'),'Doors on the left in Hamburg and in Cologne','Breakfast is served from Karlsruhe on')],
 n2:[b('p',`Leaves Amsterdam at 19:30, arrives in Vienna at 08:20. 312 berths, the longest train we have. It crosses the ${to('n4','N4')} in Munich.`),b('h3','Good to know'),...li('Water is taken in Cologne, 14 minutes','On Fridays with a bicycle car','Vienna wants the train out of platform 7 by 08:50')],
 n3:[b('p',`Leaves Paris at 20:51, arrives in Venice at 08:34. 268 berths. The viaduct is at about six, so wake whoever asked for it.`),b('h3','Good to know'),...li('The picture on the cover of the deck is this one: '+to('press','Press'),'Passports are kept by the crew: '+to('handbook','Night crew handbook'),'Two cars go on to Milan with the '+to('n4','N4'))],
 n4:[b('p',`Leaves Berlin at 20:10, arrives in Milan at 07:40. 296 berths.`),b('h3','Good to know'),...li('Takes over two cars of the '+to('n3','N3')+' in Basel','The buffet car is the old one until March')],
 n5:[b('p',`New from 12 December. Leaves Stockholm at 17:42, arrives in Hamburg at 06:30. 240 berths a night, and a connection to the ${to('n1','N1')}.`),b('h3','Before the first night'),...td([to('i6','Ticket shop, Swedish'),1],[to('i1','Second sleeping car for the N5')],[to('i2','Crew plan, Stockholm')],[to('i3','Safety case, Sweden')],[to('i5','Station signs, Hamburg')])]}
const cId='b900',c1='b901',c2='b902'
const space={format:'bento/spaces',version:1,docId:'8d2e4b82-9c30-4e2d-9e77-2c3d4e5f6071',title:'Vesper',home:'home',
 theme:{background:'#FFFFFF',color:'#1E2A3A',accent:PEACH,fontFamily:"'Instrument Sans', system-ui, sans-serif",measure:760},assets:{cover:webp('cover')},
 pages:[
  {id:'home',title:'Winter timetable',icon:'calendar',cover:'asset:cover',blocks:[
   b('p','Five lines, 63 stations, one evening that has to work. On <b>12 December</b> the first N5 leaves Stockholm at 17:42.'),
   b('callout','<b>Decided on 9 September:</b> the N5 gets two sleeping cars instead of one.',{tone:'note'}),
   {id:cId,type:'columns',html:''},{id:c1,type:'column',html:'',parent:cId},
   {...b('h3','This week'),parent:c1},{...b('todo','Print menus',{done:true}),parent:c1},{...b('todo','Confirm the 05:10 slot at Copenhagen Airport',{done:true}),parent:c1},{...b('todo','Bedding order for car 14 and 15',{done:true}),parent:c1},{...b('todo','Translate the Swedish safety card'),parent:c1},{...b('todo','Book the band for the first night'),parent:c1},{...b('todo','Order the new departure boards'),parent:c1},{...b('todo','Walk the platform in Hamburg'),parent:c1},{...b('todo','Invite the press to Stockholm'),parent:c1},
   {id:c2,type:'column',html:'',parent:cId},
   {...b('h3','Dates'),parent:c2},{...b('bullet','<b>27 Sep</b> Tickets on sale'),parent:c2},{...b('bullet','<b>18 Oct</b> Test run Stockholm to Hamburg'),parent:c2},{...b('bullet','<b>5 Nov</b> Dress rehearsal, N5'),parent:c2},{...b('bullet','<b>15 Nov</b> Crews trained'),parent:c2},{...b('bullet','<b>1 Dec</b> Safety case signed'),parent:c2},{...b('bullet','<b>10 Dec</b> Last crew briefing'),parent:c2},{...b('bullet','<b>12 Dec</b> First night'),parent:c2},
   b('h2','What is moving'),
   b('view','Launch board',{layout:'board',groupBy:'status'}),
  ]},
  {id:'lines',title:'Lines',icon:'link',blocks:[b('p','One page for each line: route, crew, rolling stock, and what the night team wrote down.'),...LINES.map((l)=>b('bullet',`${to(l.id.toLowerCase(),`${l.id} ${l.from} to ${l.to}`)}, ${l.berths} berths`))]},
  ...LINES.map(l=>({id:l.id.toLowerCase(),title:`${l.id} ${l.from} to ${l.to}`,parent:'lines',blocks:LINE[l.id.toLowerCase()]})),
  {id:'board',title:'Launch board',icon:'board',blocks:[b('view','Launch board',{layout:'board',groupBy:'status'})]},
  issue('i1','Second sleeping car for the N5','doing','Ingrid','2027-10-08',['rolling stock'],'high',`Car 15 comes from the depot in Basel, on the ${to('n1','N1')} of 6 October.`),
  issue('i2','Crew plan, Stockholm','doing','Jonas','2027-10-01',['crew'],'high',`Twelve people for the ${to('n5','N5')}. They learn the ${to('handbook','Night crew handbook')} first.`),
  issue('i3','Safety case, Sweden','review','Amira','2027-11-19',['safety'],'urgent',`Signed by 1 December, or the ${to('n5','N5')} does not leave.`),
  issue('i4','Breakfast menu, winter','todo','Luca','2027-10-22',['on board'],'low','Porridge stays. The boiled egg goes.'),
  issue('i5','Station signs, Hamburg','todo','Mette','2027-11-05',['stations'],'medium',`Platform 8 for the ${to('n5','N5')}. Walk it once before ordering.`),
  issue('i6','Ticket shop, Swedish','done','Jonas','2027-09-20',['web'],'medium'),
  issue('i7','Slot at Copenhagen Airport','done','Ingrid','2027-09-10',['timetable'],'high',`05:10, confirmed. It is for the ${to('n1','N1')}.`),
  issue('i8','Night photography','todo','Mette','2027-12-01',['press'],'low',`The ${to('n3','N3')} on the viaduct. Texts are on ${to('press','Press')}.`),
  {id:'minutes',title:'Minutes',icon:'note',blocks:[b('h2','9 September'),b('p','Present: Ingrid, Jonas, Amira, Luca.'),...li(`The ${to('n5','N5')} gets two sleeping cars instead of one`,`Jonas writes the ${to('i2','crew plan')} by 1 October`,'We do not book the brass band')]},
  {id:'handbook',title:'Night crew handbook',icon:'book',blocks:[b('p','What to do at night, in the order in which it happens.'),b('h3','Somebody misses their stop'),...li('Wake the crew leader, not the driver','The next stop is in the table of each line: '+to('lines','Lines'),'A bed and a breakfast on the way back, no questions'),b('h3','Lights'),...li('Corridor at a third from 22:00','Nobody rings a bell before six')]},
  {id:'press',title:'Press',icon:'globe',blocks:[b('p','Pictures, texts and who to call.'),...li('The '+to('n3','N3')+' on the viaduct, twenty minutes before sunrise','First night in Stockholm: '+to('n5','N5')+', platform 11, 17:42')]},
 ],modified:'2027-09-14T08:00:00.000Z'}
fs.mkdirSync(here+'out',{recursive:true})
fs.writeFileSync(here+'out/deck.html',splice(fs.readFileSync(R+'/slides/dist-single/Bento_Slides.bento.html','utf8'),deck))
fs.writeFileSync(here+'out/book'+(DARK?'-dark':'')+'.html',splice(fs.readFileSync(R+'/dash/dist-single/Bento_Dash.bento.html','utf8'),book))
fs.writeFileSync(here+'out/space.html',splice(fs.readFileSync(R+'/spaces/dist-single/Bento_Spaces.bento.html','utf8'),space))
fs.writeFileSync(here+'out/deck.json',JSON.stringify({...deck,assets:undefined},null,1))
console.log('made')

// --- a deck of three slides that share the ids of five shapes, for the film of the glide (films.mjs)
{
 const TIMES={N1:[18+40/60,31+55/60],N2:[19.5,32+20/60],N3:[20+51/60,32+34/60],N4:[20+10/60,31+40/60],N5:[17.7,30.5]},col=(l)=>l.id==='N5'?PEACH:'#3A5478',ink=(l)=>l.id==='N5'?INK:'#fff',bg=()=>sh('bg','rect',0,0,1280,720,INK,{fillGradient:night}),head=(t)=>H(t,112,{color:'#fff',fontSize:60}),X=(h)=>430+(h-17)*46
 const three=[
  {id:'g1',name:'Lines',background:INK,transition:'none',notes:'',elements:[bg(),...mark(true),head('Five trains leave at night.'),...LINES.flatMap((l,i)=>[sh('b-'+l.id,'rect',80,252+i*78,74,52,col(l),{radius:12}),tx('n-'+l.id,80,265+i*78,74,28,l.id,20,{align:'center',fontWeight:700,color:ink(l)}),tx('r-'+l.id,180,262+i*78,420,32,`${l.from} to ${l.to}`,23,{color:'#fff'})])]},
  {id:'g2',name:'Berths',background:INK,transition:'morph',notes:'',elements:[bg(),...mark(true),head('1,400 beds, every night.'),...LINES.flatMap((l,i)=>{const h=l.berths*1.02,x=80+i*232;return[sh('b-'+l.id,'rect',x,618-h,176,h,col(l),{radius:14}),tx('n-'+l.id,x,618-h+18,176,50,l.id,34,{align:'center',fontWeight:700,color:ink(l)}),tx('v-'+l.id,x,618-h-44,176,36,String(l.berths),24,{align:'center',fontWeight:600,color:'#fff'}),tx('r-'+l.id,x-28,632,232,28,`${l.from} to ${l.to}`,15,{align:'center',color:MIST})]})]},
  {id:'g3',name:'Night',background:INK,transition:'morph',notes:'',elements:[bg(),...mark(true),head('You sleep through all of them.'),...[18,21,24,27,30,33].flatMap((h)=>[sh('t'+h,'rect',X(h),246,1.5,388,'rgba(255,255,255,.13)'),tx('u'+h,X(h)-40,642,80,24,`${String(h%24).padStart(2,'0')}:00`,15,{align:'center',color:MIST})]),...LINES.flatMap((l,i)=>{const[a,z]=TIMES[l.id],y=254+i*76;return[sh('b-'+l.id,'rect',X(a),y,X(z)-X(a),52,col(l),{radius:26}),tx('n-'+l.id,X(a)+8,y+13,74,28,l.id,20,{align:'center',fontWeight:700,color:ink(l)}),tx('r-'+l.id,80,y+13,330,28,`${l.from} to ${l.to}`,19,{color:'#fff'})]})]}]
 const deck=JSON.parse(fs.readFileSync(here+'out/deck.html','utf8').match(/id="bento-doc">\s*([\s\S]*?)\s*<\/script>/)[1])
 fs.writeFileSync(here+'out/morph.html',splice(fs.readFileSync(R+'/slides/dist-single/Bento_Slides.bento.html','utf8'),{...deck,docId:'d-morph',title:'The night',present:{...deck.present,morphSeconds:1.3},slides:three,assets:Object.fromEntries(Object.entries(deck.assets).filter(([k])=>k.startsWith('font-')))}))
 fs.copyFileSync(R+'/slides/dist-single/Bento_Slides.bento.html',here+'out/starter.html')
}

// --- the slide that stands beside the sentence that asked for it (landing.html, "Your assistant can work in it
// too"). An AI assistant wrote it from that sentence, by docs/agents.md, as the JSON below.
{
 const deck=JSON.parse(fs.readFileSync(here+'out/deck.html','utf8').match(/id="bento-doc">\s*([\s\S]*?)\s*<\/script>/)[1])
 const full=LINES.map((l)=>({...l,pct:Math.round(ROWS.filter((r)=>r.line===l.id).reduce((a,r)=>a+r.sold,0)/ROWS.filter((r)=>r.line===l.id).reduce((a,r)=>a+r.berths,0)*100)}))
 const slide={id:'v3b',name:'How full',background:PAPER,transition:'morph',notes:'The N5 is new. It is the only line below eighty percent.',elements:[...mark(false),foot(4),
  H('The new line starts<br>a quarter empty.',128),
  sh('card','rect',80,262,790,392,'#FFFFFF',{radius:18,shadow:{x:0,y:16,blur:40,color:'rgba(22,39,62,.10)'}}),
  ...full.flatMap((l,i)=>{const y=292+i*68,hot=l.id==='N5';return[tx('fn-'+l.id,112,y+9,210,28,`<b>${l.id}</b> ${l.from}`,18,{color:INK}),sh('ft-'+l.id,'rect',300,y+4,440,36,'#EEF1F5',{radius:10}),sh('ff-'+l.id,'rect',300,y+4,440*l.pct/100,36,hot?PEACH:'#5E7699',{radius:10}),tx('fv-'+l.id,756,y+8,84,28,`${l.pct}%`,20,{align:'right',fontWeight:700,color:INK})]}),
  sh('side','rect',894,262,306,392,PANEL,{radius:18}),
  tx('big',922,290,260,100,`${full.at(-1).pct}%`,82,{fontFamily:FR,fontWeight:900,color:PEACH,lineHeight:1,letterSpacing:4}),
  tx('bigt',922,392,250,60,'of the beds in the N5<br>are taken this winter',18,{color:'#fff',lineHeight:1.4}),
  sh('hr','rect',922,474,250,1,'rgba(255,255,255,.18)'),
  tx('why',922,494,250,120,'Nobody has slept in it yet. The other four had a winter to be found.',18,{color:'#fff',lineHeight:1.45})]}
 const at=deck.slides.findIndex((s)=>s.id==='v3')
 fs.writeFileSync(here+'out/assist.html',splice(fs.readFileSync(R+'/slides/dist-single/Bento_Slides.bento.html','utf8'),{...deck,docId:'d-assist',slides:deck.slides.toSpliced(at+1,0,slide)}))
}
