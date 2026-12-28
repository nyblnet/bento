import json,re,html,textwrap
import os
V=os.path.join(os.path.dirname(os.path.abspath(__file__)),'../../../working/site-directions/')
def docof(f):
    s=open(V+'out/'+f,encoding='utf8').read(); m=re.search(r'id="bento-doc">\s*([\s\S]*?)\s*</script>',s); return json.loads(m.group(1))
deck=json.load(open(V+'out/deck.json')); space=docof('space.html'); book=docof('book.html')
MK='<svg viewBox="0 0 32 32" aria-hidden="true"><rect width="32" height="32" rx="7" fill="#16273E"/><rect x="5" y="5" width="7" height="22" rx="2.5" fill="#5E7699"/><rect x="14" y="5" width="13" height="10" rx="2.5" fill="#FF9E8A"/><rect x="14" y="17" width="13" height="10" rx="2.5" fill="#F0EBE0"/></svg>'
def col(t):  # keys quiet, words of the person in peach
    t=html.escape(t,quote=False); return re.sub(r'("(?:html|title|name|v|text)": )("(?:[^"\\]|\\.)*")',r'\1<b>\2</b>',t)
def lines(o,ind=1): return json.dumps(o,indent=ind,ensure_ascii=False)
# ---- the source of the deck, each line where the interface shows the same thing
K=.65625; SX,SY=284,187.3
CX=915   # the column the source stands in, clear of the edge at rest
x=[]
def at(l,t,txt,cls='',w=None): x.append(f'<pre class="{cls}" style="left:{l}px;top:{t}px{f";width:{w}px" if w else ""}">{txt}</pre>')
at(20,14,'Winter_timetable_2027_28.bento.html','nm')
at(CX,66,col('<script type="application/bento+json"\n        id="bento-doc">'),'q')
at(CX,106,col('{ "format": "bento/slides", "version": 1,\n  "title": "Winter timetable 2027/28",\n  "slides": ['))
for i,s in enumerate(deck['slides']):
    y=109+i*115.2
    x.append(f'<i class="o" style="left:17px;top:{y:.0f}px;width:182px;height:{min(103,800-y):.0f}px"></i>')
    if y<740: at(31,y+12,col(f'"id": "{s["id"]}",\n"name": "{s["name"]}",\n"elements": [ {len(s["elements"])} ]'))
x.append(f'<i class="o s" style="left:{SX}px;top:{SY}px;width:840px;height:472.5px"></i>')
els={e['id']:e for e in deck['slides'][0]['elements']}
for k,wd in (('title',600),('sub',500),('brand',70)):
    e=els[k]; x.append(f'<i class="o p" style="left:{SX+e["x"]*K:.1f}px;top:{SY+e["y"]*K:.1f}px;width:{(wd if k!="title" else 640)*K:.1f}px;height:{e["h"]*K:.1f}px"></i>')
e=els['title']; x.append(f'<div class="gl" style="left:{SX+e["x"]*K:.2f}px;top:{SY+e["y"]*K:.2f}px;font-size:104px;letter-spacing:-1.4px;transform:scale({K});-webkit-text-stroke-width:1.7px">Sleep through<br>Europe.</div>')
at(CX,SY+e["y"]*K+2,col('"id": "title", "type": "text",\n"html": "Sleep through<br>Europe."'))
at(CX,SY+340*K-8,'"id": "sub", "type": "text",\n"html": <b>"Winter timetable 2027/28.\n         The plan for the board."</b>')
at(CX,SY+472.5-92,'"type": "image", "src": "asset:art",\n"alt": <b>"A lit night train crosses\n        a viaduct before dawn"</b>')
at(CX,676,col(']}')); at(CX,696,col('</script>'),'q')
x.append(f'<p class="lb" style="left:{CX}px;top:732px;width:250px">The viewer and the editor follow below, in the same file.</p>')
SRC1='\n'.join(x)
# ---- the source of the space: its blocks stand where the page shows them
geo={b[0]:b[1:] for b in json.load(open(V+'out/space-geo.json'))}
x2=[]; home=space['pages'][0]; RX=912
def a2(l,t,txt,cls=''): x2.append(f'<pre class="{cls}" style="left:{l}px;top:{t}px">{txt}</pre>')
cut=lambda t,n: t if len(t)<=n else t[:n-1]+'…'
plain=lambda h: re.sub(r'<a [^>]*>','<a>',h)
a2(20,14,'Vesper.bento.html','nm')
for i,p in enumerate(space['pages']): a2(16,103+i*28.17,col(cut('"title": "'+p['title']+'"',29)))
x2.append('<div class="ph2"><img src="img/art.avif" alt=""></div>')
a2(RX,70,col('"id": "home",\n"title": "Winter timetable",\n"icon": "calendar",\n"cover": "asset:cover"'))
for b in home['blocks']:
    if b['id'] not in geo or b['type'] in ('columns','column'): continue
    X,Y,W,Hh=geo[b['id']]
    if b['type'] in ('p','callout'):
        h=plain(b['html']); t=textwrap.wrap(h,56); a2(RX,Y-(2 if b['type']=='p' else -1),col('"type": "'+b['type']+'",')+'\n"html": <b>"'+html.escape('\n         '.join(t[:2 if b['type']=='callout' else 1]),quote=False)+('…' if len(t)>(2 if b['type']=='callout' else 1) else '"')+'</b>')
    elif b['type']=='view': a2(RX,Y+4,col('"type": "view", "layout": "board"'))
    elif X<800: a2(X+6,Y+5,col(cut('"type": "'+b['type']+'"'+(', "done": true' if b.get('done') else '')+', "html": "'+b['html']+'"',int((722-X)/7.45))))
    else: a2(RX,Y+5,col('"html": "'+plain(b['html'])+'"'))
SRC2='\n'.join(x2)
# ---- the source of the workbook: every cell as the file holds it
x3=[]; sm=book['sheets'][0]; xs={}; cx=52
for c in 'ABCDEFGHIJKL': xs[c]=(cx,sm['cols'][c]); cx+=sm['cols'][c]
def ry(r): return 108+(38 if r>1 else 0)+max(0,min(r,6)-2)*20+(20 if r>5 else 0)+max(0,r-6)*20
def rh(r): return {1:38,5:40}.get(r,20)
XH=xs['G'][0]
x3.append('<pre class="nm" style="left:20px;top:14px">Winter_bookings.bento.html</pre>')
for i in range(1,36): x3.append(f'<i class="g" style="left:52px;top:{ry(i)}px;width:1388px"></i>')
for c in 'ABCDEFGHIJKL': x3.append(f'<i class="gv" style="left:{xs[c][0]}px"></i>')
for k,v in sm['cells'].items():
    c,r=k[0],int(k[1:])
    if c>'H' or (c=='H' and r>6): continue
    t=v.get('f') or v.get('v'); t='' if t is None else str(t); X,W=xs[c]
    x3.append(f'<pre class="c{"" if v.get("f") else " w"}" style="left:{X}px;top:{ry(r)}px;width:{W}px;line-height:{rh(r)}px">{html.escape(t,quote=False)}</pre>')
for i,t in enumerate(('"id": "summary",','"name": "Summary",','"kind": "canvas",','"cells": {')): x3.append(f'<pre style="left:898px;top:{124+i*20}px">{col(t)}</pre>')
for r in range(8,14): x3.append(f'<pre style="left:898px;top:{ry(r)}px"><span class="q">"H{r}": </span><b>"{html.escape(sm["cells"]["H"+str(r)]["f"],quote=False)}"</b></pre>')
for n,X,W in (('c1',52,634),): x3.append(f'<i class="o" style="left:{X}px;top:426px;width:{W}px;height:306px"></i>')
def chart(n): return '"chart:'+n+'": '+json.dumps({k:sm['chart:'+n][k] for k in ('kind','title')},ensure_ascii=False)+',\n"chartData:'+n+'": {\n  "cats": "'+sm['chartData:'+n]['cats']+'",\n  "series": [\n'+',\n'.join('    { "values": "%s", "name": "%s" }'%(q['values'],q['name']) for q in sm['chartData:'+n]['series'])+' ] }'
for n,X in (('c1',80),('c2',876)): x3.append(f'<pre style="left:{X}px;top:452px">{col(chart(n))}</pre>')
SRC3='\n'.join(x3)
# the phone's source
mx=[]
def pc(t): c=col(t); return c if '<b>' in c or not re.match(r'^\s*("[^:]*|[^"{}\]:]*"?,?)$',t) else '<b>'+re.sub(r',$','',c)+'</b>'+(',' if t.endswith(',') else '')
def mat(l,t,txt): mx.append(f'<pre style="left:{l}px;top:{t}px">{txt}</pre>')
def edge(y,e=.56): return e*390+(280-y)*.21256
def sl(y,lines,rows=mx,e=.56):  # lines that begin where the slash ends
    for i,t in enumerate(lines): rows.append(f'<pre data-l="{(56 if 219<y<397 else 24)}" style="left:{edge(y+i*17+8,e)+18:.0f}px;top:{y+i*17}px">{pc(t)}</pre>')
def ml(x,y,lines,rows=mx,l=24):  # ‹ › hold the words of the person
    for i,t in enumerate(lines): rows.append(f'<pre data-l="{l}" style="left:{x}px;top:{y+i*18}px">{html.escape(t,quote=False).replace("‹","<b>").replace("›","</b>")}</pre>')
ml(300,74,['"slides": [{','"id": "v1",'])
k=316/1280
mx.append('<i class="o s" style="left:37px;top:219.6px;width:316px;height:177.75px"></i>')
mx.append(f'<div class="gl" style="left:{37+76*k:.2f}px;top:{219.6+112*k:.2f}px;font-size:104px;letter-spacing:-1.4px;transform:scale({k:.4f});-webkit-text-stroke-width:3.4px">Sleep through<br>Europe.</div>')
ml(246,412,['"type": "text",','"html": ‹"Sleep›','‹ through<br>›','‹ Europe."›','"type": "image",','"alt": ‹"A lit night›','‹ train …"›'])
m2=[]
ml(238,74,['"title":','‹"Winter timetable"›,','"cover":','"asset:cover"'],m2); ml(200,262,['"html": ‹"Five lines, 63›','‹ stations, one evening›','‹ that has to work. On›','‹ <b>12 December</b> the›','‹ first N5 leaves›','‹ Stockholm at 17:42."›'],m2); ml(168,424,['"type": "callout",','"html": ‹"<b>Decided on›','‹ 9 September:</b> the N5›','‹ gets two sleeping cars›','‹ instead of one."›'],m2)
m3=[]
ml(232,110,['"B5": {',' "f": ‹"=D13"›,',' "format": "#,##0" }'],m3); ml(202,250,['"D8": {',' "f": ‹"=SUMIF(›','‹  Bookings!A1:A20,A8,›','‹  Bookings!F1:F20)"› }'],m3); ml(172,410,['"chart:c1": {',' "kind": "bar",',' "title":',' ‹"Berths by month"› }'],m3)
assert sm['cells']['D8']['f']=='=SUMIF(Bookings!A1:A20,A8,Bookings!F1:F20)' and sm['cells']['B5']['f']=='=D13'
def deep(y,lines,rows):
    for i,t in enumerate(lines): rows.append(f'<pre class="deep" style="left:24px;top:{y+i*18}px">{html.escape(t,quote=False).replace("‹","<b>").replace("›","</b>")}</pre>')
deep(20,['{ "format": "bento/slides", "version": 1,','  "title": ‹"Winter timetable 2027/28"›,'],mx); deep(110,['"theme": { "background": "#F4F1E9",','  "color": "#0D1B2E", "accent": "#FF9E8A" },','"size": { "width": 1280, "height": 720 }'],mx); deep(180,['"notes": ‹"Two sentences, then the map."›'],mx)
deep(20,['{ "format": "bento/spaces", "version": 1,','  "title": ‹"Vesper"›, "home": "home",'],m2); deep(156,['"type": "h3", "html": ‹"This week"›','"type": "todo", "done": true,','  "html": ‹"Bedding order for car 14 and 15"›','"type": "todo",','  "html": ‹"Translate the Swedish safety card"›'],m2); deep(380,['"type": "bullet", "html": ‹"<b>12 Dec</b> First night"›'],m2)
deep(20,['{ "format": "bento/dash", "version": 1,','  "title": ‹"Winter bookings"›,'],m3); deep(172,['"B8": { "v": ‹"Copenhagen – Basel"› },','"B9": { "v": ‹"Amsterdam – Vienna"› },','"B10": { "v": ‹"Paris – Venice"› },'],m3); deep(330,['"E8": { "f": ‹"=D8/C8"›, "format": "0%" },','"G8": { "f": ‹"=D8/F8-1"› },'],m3); deep(492,['"chartData:c1": { "cats": "J8:J11",','  "series": [ { "values": "K8:K11" },'],m3)
MSRC='\n'.join(mx)
M2='\n'.join(m2); M3='\n'.join(m3)
def late(h): return h.replace(' srcset="',' data-srcset="').replace(' src="',' data-src="')
def pic(m,d,alt,extra=''): return f'<picture><source media="(max-width: 860px)" srcset="img/{m}.avif"><img src="img/{d}.avif" alt="{alt}" decoding="async"{extra}></picture>'
H=r'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>bento: an office suite in plain files</title>
<meta name="robots" content="noindex">
<link rel="preload" as="image" href="img/slides-light.avif" type="image/avif" media="(min-width: 861px)">
<link rel="preload" as="font" type="font/woff2" href="fonts/Fraunces-560.woff2" crossorigin>
<link rel="preload" as="font" type="font/woff2" href="fonts/InstrumentSans.woff2" crossorigin>
<link rel="stylesheet" href="base.css">
<style>
@font-face { font-family: 'Fraunces 900'; src: url(fonts/Fraunces-900-title.woff2) format('woff2'); font-weight: 900 }
@font-face { font-family: Fragment; src: url(fonts/FragmentMono.woff2) format('woff2') }
html { background: #F7F5F1; color: var(--ink) }
.bar .brand i { color: #D9604A }
.bar .btn { background: var(--ink); color: #fff } .bar .btn:hover { background: #1D3351 }
.film { height: 640vh; position: relative }
.stage { position: sticky; top: 0; height: 100vh; height: 100svh; overflow: hidden; isolation: isolate; background: linear-gradient(180deg, #FAF9F6 0%, #F5F2EC 60%, #F1EAE2 100%) }
.stage::before { content: ''; position: absolute; right: -14vw; top: -10vh; width: 92vw; height: 120vh; background: radial-gradient(closest-side, rgba(255, 178, 154, .40), rgba(236, 200, 206, .24) 46%, rgba(247, 245, 241, 0) 100%) }
.lead { position: absolute; z-index: 1; left: clamp(22px, 2.8vw, 40px); top: 50%; width: 34vw; max-width: 600px; translate: 0 -50%; margin-top: 26px; will-change: transform, opacity }
.lead h1 { font-size: clamp(42px, 5.3vw, 104px); letter-spacing: -.026em }
.lead p { font-size: clamp(17px, 1.3vw, 21px); line-height: 1.5; color: #45556B; margin-top: 22px; max-width: 26em; text-wrap: pretty }
.acts { display: flex; gap: 10px; margin-top: 28px }
.lead .fine { font-size: 15px; margin-top: 18px; color: #56647A; text-wrap: balance } .fine span { display: inline-block }
.prime { background: var(--ink); color: #fff } .prime:hover { background: #1D3351 }
.quiet { background: rgba(255, 255, 255, .5); color: var(--ink); box-shadow: inset 0 0 0 1px rgba(13, 27, 46, .2) } .quiet:hover { background: #fff }

picture { display: contents }
@keyframes rise { from { opacity: 0; translate: 0 50px } }
.win { animation: rise 1.1s var(--ease) both .08s; --W: 1440px; --H: 800px; position: absolute; z-index: 3; left: 0; top: 0; width: var(--W); height: var(--H); transform-origin: 0 0; will-change: transform }
.pane { position: absolute; inset: 0; border-radius: 16px; overflow: hidden; background: #fff }
.win::before { content: ''; position: absolute; inset: 0; border-radius: 16px; box-shadow: 0 60px 120px rgba(40, 44, 70, .24), 0 14px 34px rgba(40, 44, 70, .13), 0 0 0 1px rgba(13, 27, 46, .1) }
.pane > img, .pane picture img { position: absolute; inset: 0; width: 100%; height: 100% }
.lay { position: absolute; inset: 0; will-change: clip-path }

/* what the document is made of: every line where the interface shows the same thing */
.src { background: radial-gradient(120% 110% at 40% 40%, #12233B 0%, #0B1728 60%, #081120 100%); color: #A6B9D3; font: 12.4px/1.62 Fragment, ui-monospace, Menlo, monospace }
.src pre { position: absolute; font: inherit; margin: 0; white-space: pre } .src b { font-weight: 400; color: #FFB39F } .src .q { color: #C9D5E6 } .src .nm { color: #fff }
.src .o { position: absolute; border: 1px solid rgba(143, 163, 191, .3); border-radius: 6px } .src .s { border-color: rgba(143, 163, 191, .5); border-radius: 0 } .d .s, .src .ph { -webkit-mask: linear-gradient(90deg, #000 58%, #0000 74%); mask: linear-gradient(90deg, #000 58%, #0000 74%) } .src .p { border: 1px dashed rgba(255, 158, 138, .5); border-radius: 0 }
.src .gl { position: absolute; transform-origin: 0 0; font: 900 68px/.98 'Fraunces 900', Fraunces, serif; color: rgba(255, 158, 138, .06); -webkit-text-stroke: 1.1px #FFAB97; white-space: nowrap }
.src .ph { position: absolute; left: 284px; top: 187.3px; width: 840px; height: 472.5px; opacity: .15; filter: grayscale(.4) } .src .ph img { width: 100%; height: 100% }
.src .lb { position: absolute; font: 500 15px/1.5 'Instrument Sans', sans-serif; color: #DCE4EE }
.src .ph2 { position: absolute; left: 244px; top: 47px; width: 1196px; height: 240px; overflow: hidden; opacity: .17 } .src .ph2 img { position: absolute; width: 1196px; top: -339.5px }
.src .g { position: absolute; height: 1px; background: rgba(143, 163, 191, .13) } .src .gv { position: absolute; width: 1px; top: 88px; bottom: 44px; background: rgba(143, 163, 191, .13) }
.src .c { font-size: 11.4px; padding: 0 7px; overflow: hidden; text-overflow: ellipsis; color: #FFB39F } .src .c.w { color: #9BAFCB }
#x1, #x1m, #x2, #x3 { position: absolute; inset: 0 }
.m { display: none }

/* the edge of light */
.beam { position: absolute; z-index: 6; left: 0; top: -44px; width: 0; height: 888px; transform-origin: 50% 50%; will-change: transform; pointer-events: none }
.beam::before { content: ''; position: absolute; left: -130px; width: 260px; top: 0; bottom: 0; background: linear-gradient(90deg, rgba(255, 170, 144, 0), rgba(255, 190, 168, .20) 44%, rgba(255, 224, 212, .5) 50%, rgba(255, 158, 138, .24) 56%, rgba(255, 158, 138, 0)); -webkit-mask: linear-gradient(#0000, #000 12%, #000 88%, #0000); mask: linear-gradient(#0000, #000 12%, #000 88%, #0000) }
.beam::after { content: ''; position: absolute; left: -1.5px; width: 3px; top: 0; bottom: 0; background: linear-gradient(180deg, rgba(255, 158, 138, 0), #FFB7A4 10%, #FFF4EF 38%, #FFF 55%, #FFB7A4 90%, rgba(255, 158, 138, 0)); border-radius: 2px }
.grip { position: absolute; z-index: 8; left: 0; top: 0; width: 56px; height: 56px; margin: -28px; border-radius: 50%; background: rgba(255, 255, 255, .94); box-shadow: 0 10px 28px rgba(8, 17, 32, .38), 0 0 0 1px rgba(13, 27, 46, .08); display: grid; place-items: center; cursor: ew-resize; touch-action: none; will-change: transform; border: 0; padding: 0; color: var(--ink) }
.grip:focus-visible { outline-offset: 4px }

.cap { position: absolute; z-index: 20; left: 0; right: 0; bottom: 0; height: 138px; pointer-events: none }
.cap > div { position: absolute; left: 50%; width: min(var(--cw, 1080px), 100% - 40px); translate: -50% 0; top: 24px; display: grid; grid-template-columns: 1fr auto; align-items: start; opacity: 0; will-change: opacity, transform }
.cap h2 { font-size: clamp(25px, 2.2vw, 38px); line-height: 1.12; letter-spacing: .002em } .cap p { color: #45556B; font-size: 16.5px; margin-top: 6px; text-wrap: pretty }
.state { display: inline-flex; align-items: center; gap: 10px; font-size: 15px; font-weight: 550; padding-top: 10px; white-space: nowrap } .state i { width: 8px; height: 8px; border-radius: 50%; background: #8FA3BF } .state.out i { background: #E5694F; box-shadow: 0 0 0 4px rgba(229, 105, 79, .16) }

@media (max-width: 860px) {
  .lead { left: 20px; top: 86px; translate: 0 0; margin: 0; width: auto; right: 20px; max-width: none } .lead h1 { font-size: clamp(39px, 11.6vw, 54px) } .lead p { font-size: 16.5px; margin-top: 14px }
  .acts { margin-top: 20px } .acts .btn { padding: 0 18px } .acts .prime { flex: 1 } .acts small { display: none }
  .win { --W: 390px; --H: 560px } .pane, .win::before { border-radius: 24px } .d { display: none } .m { display: block }
  .src .deep { opacity: var(--deep, 0) } .src { font-size: 11px } .src pre { line-height: 18px } .src .ph { left: 37px; top: 219.6px; width: 316px; height: 177.75px } .src .lb { font-size: 13px }
  .beam { top: -30px; height: 620px } .grip { width: 48px; height: 48px; margin: -24px }
  .cap { height: 172px } .cap > div { grid-template-columns: 1fr; top: 8px } .cap .state { order: -1; padding: 0 0 7px; font-size: 14.5px } .cap p { font-size: 15.5px; line-height: 1.42 } .cap h2 { font-size: 25px }
}
</style>
<noscript><style>.film { height: auto !important } .stage { position: relative !important; height: auto !important; min-height: 100vh; padding-bottom: 60px } #get, .menu, [data-live], .stage noscript ~ * { display: none !important } .lead { position: relative !important; translate: none !important; width: auto !important; max-width: 680px !important; padding: 112px 40px 0 !important; margin: 0 !important; inset: 0 !important } @media (max-width: 860px) { .lead { padding: 96px 20px 0 !important } } .plain { position: relative; margin-top: 48px } .stage noscript { display: block } .plain { display: block; width: min(1120px, 100% - 40px); height: auto; margin: 46px auto 0 !important; border-radius: 14px; box-shadow: 0 30px 80px rgba(13, 27, 46, .3) }</style></noscript>
</head>
<body>
<main>
<section class="film" id="film" aria-label="Through the slash">
  <div class="stage" id="stage">
    <header class="bar" id="bar">
      <a class="brand" href="#">@MK@<span>bento<i>/</i>.</span></a>
      <nav aria-label="Main"><a href="#">Apps</a><a href="#">Security</a><a href="#">Help</a><a href="https://github.com/nyblnet/bento">GitHub</a></nav>
      <div class="end"><a class="btn sm" id="get" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download<span class="lg">bento/slides</span></a><button class="menu" aria-label="Menu"><svg width="22" height="22" viewBox="0 0 22 22" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"><path d="M3 7.5h16M3 14.5h16"/></svg></button></div>
    </header>
    <div class="lead" id="lead">
      <h1>An office suite in&nbsp;plain files.</h1>
      <p>Presentations today, notes and spreadsheets next. Each document is one file, with its viewer and its editor inside. What you write in it stays readable without us.</p>
      <div class="acts"><button class="btn prime" type="button" data-live>Try bento/slides</button><a class="btn quiet" href="https://bento.page/releases/slides/Bento_Slides.bento.html">Download <small>one file, 855 KB</small></a></div>
      <p class="fine"><span>Free and open source.</span> <span>No account, nothing to install.</span></p>
    </div>
    <noscript><img class="plain" src="img/slides-light.avif" width="1440" height="800" alt="bento/slides with a deck open"></noscript>
    <div class="win" id="w">
      <div class="pane">
        <div class="lay" id="a1">@DECK@</div>
        <div class="lay" id="a2">@SPACE@</div>
        <div class="lay" id="a3">@BOOK@</div>
        <div class="lay src" id="x" aria-hidden="true">
          <div class="ph" id="ph"><img src="img/art.avif" alt=""></div>
          <div class="d" id="x1">@SRC1@</div><div class="m" id="x1m">@MSRC@</div>
          <div id="x2"><div class="d">@SRC2@</div><div class="m">@M2@</div></div><div id="x3"><div class="d">@SRC3@</div><div class="m">@M3@</div></div>
        </div>
      </div>
      <div class="beam" id="b1"></div>
      <button class="grip" id="grip" role="slider" aria-label="Move the edge of light" aria-valuemin="0" aria-valuemax="100" aria-valuenow="57"><svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 8 3.5 12l4 4M16.5 8l4 4-4 4"/><path d="M13.4 6.4 10.6 17.6" stroke="#E5694F"/></svg></button>
    </div>
    <div class="cap" id="cap">
      <div id="c1"><div><h2>Your words stay readable.</h2><p>What you write is kept as text. On the right, the same slide as the file stores it.</p></div><span class="state out"><i></i>bento/slides, out now</span></div>
      <div id="c2"><div><h2>Every note stays readable.</h2><p>Pages, tasks and dates are text in the file, with plain tags for bold and links.</p></div><span class="state"><i></i>bento/spaces, coming next</span></div>
      <div id="c3"><div><h2>Every formula stays visible.</h2><p>Left, the figures. Right, how they are worked out.</p></div><span class="state"><i></i>bento/dash, coming next</span></div>
    </div>
  </div>
</section>
</main>
<script>
(() => {
  const $ = (id) => document.getElementById(id), film = $('film'), calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  const clamp = (v, a = 0, b = 1) => Math.min(b, Math.max(a, v)), io = (t) => t < .5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2, soft = (t) => t * t * (3 - 2 * t), lin = (p, a, b) => clamp((p - a) / (b - a)), at = (p, a, b) => io(lin(p, a, b)), mix = (a, b, t) => a + (b - a) * t, band = (p, a, b, c, d) => Math.min(lin(p, a, b), 1 - lin(p, c, d))
  const show = (el, o) => { el.style.opacity = o.toFixed(3); el.style.visibility = o < .004 ? 'hidden' : '' }
  const TAN = Math.tan(12 * Math.PI / 180)
  const ride = [...document.querySelectorAll('#x1m pre[data-l]')]
  let vw, vh, M, G, cur = 0, raf = 0, rest = .57, drawn = 0, still = false
  const measure = () => {
    vw = innerWidth; vh = $('stage').clientHeight; M = vw <= 860; rest = M ? .62 : rest
    const W = M ? 390 : 1440, H = M ? 560 : 800, top = M ? 72 : 84, cap = M ? 178 : 150, s1 = M ? Math.min((vh - top - cap) / H, (vw - 40) / W) : Math.min((vh - top - cap) / H, (vw - 80) / W)
    const below = $('lead').offsetTop + $('lead').offsetHeight + 28, s0 = M ? (vw - 40) / W : Math.min(vw * .7, (vh - 150) * 1.8) / W
    G = { W, H, s0, s1, x0: M ? 20 : vw * .395, y0: M ? below : Math.max(100, (vh - H * s0) / 2 + 34), x1: (vw - W * s1) / 2, y1: top + Math.max(0, (vh - top - cap - H * s1) / 2), L: H / 2 * TAN }
    $('cap').style.setProperty('--cw', `${Math.round(W * s1)}px`); paint(cur)
  }
  // a pane between two edges: e is where an edge crosses the middle of the window
  const cut = (el, l, r) => { const { W, H, L } = G; if (r <= l || l >= W + L || r <= -L) { el.style.visibility = 'hidden'; return } el.style.visibility = ''; el.style.clipPath = l <= -L && r >= W + L ? 'none' : `polygon(${(l + L).toFixed(1)}px 0, ${(r + L).toFixed(1)}px 0, ${(r - L).toFixed(1)}px ${H}px, ${(l - L).toFixed(1)}px ${H}px)` }
  const beam = (el, e) => { const { W, L } = G; el.style.transform = `translateX(${e.toFixed(1)}px) skewX(-12deg)`; const o = clamp((e + L + 20) / 60) * clamp((W + L + 20 - e) / 60); show(el, o) }
  function paint(p) {
    const { W, H, s0, s1, x0, y0, x1, y1, L } = G, a = at(p, 0, .13), out = W + L + 40, gone = -L - 40
    const s = mix(s0, s1, a); $('w').style.transform = `translate(${mix(x0, x1, a).toFixed(2)}px,${mix(y0, y1, a).toFixed(2)}px) scale(${s.toFixed(4)})`
    show($('get'), lin(p, .03, .07));
    show($('lead'), 1 - lin(p, .01, .06)); $('lead').style.transform = M ? `translateY(${(-a * 60).toFixed(1)}px)` : `translateX(${(-a * 90).toFixed(1)}px)`
    // one edge. Right of it the text of the document, left of it the app. Whenever it is closed, the next document is put behind it.
    const open = M ? .44 : .57, near = gone / W, far = out / W, S = [[.13, .25, M ? .37 : .27], [.345, .395, near], [.405, .53, open], [.655, .745, near], [.775, .9, open]]
    let e = mix(far, rest, drawn); for (const [a0, a1, o] of S) e = mix(e, o, soft(lin(p, a0, a1)))
    const e1 = e * W, doc = p < .4 ? 1 : p < .76 ? 2 : 3, swap = (n) => n === 1 ? 1 - lin(p, .378, .4) : n === 2 ? lin(p, .39, .414) * (1 - lin(p, .728, .75)) : lin(p, .742, .77)
    for (const n of [1, 2, 3]) $('a' + n).style.visibility = n === doc && e1 > gone + 1 ? '' : 'hidden'
    cut($('x'), e1, out + 400); show($('x1'), swap(1)); show($('x1m'), swap(1)); $('ph').style.opacity = (.15 * swap(1)).toFixed(3); show($('x2'), swap(2)); show($('x3'), swap(3))
    // on a phone each line of the source rides the edge and comes to rest at the margin when the edge has passed
    if (M && doc === 1) for (const r of ride) r.style.transform = `translateX(${Math.max(r.dataset.l - parseFloat(r.style.left), Math.min(0, e1 - .62 * W)).toFixed(1)}px)`
    if (M) $('x').style.setProperty('--deep', lin(.3 - e, 0, .2).toFixed(3))
    beam($('b1'), e1)
    const gy = H * (M ? .86 : .8), g = 1 - lin(p, .02, .08); show($('grip'), g * drawn); $('grip').style.transform = `translate(${(e1 - (gy - H / 2) * TAN).toFixed(1)}px,${gy}px) scale(${(1 / s).toFixed(3)})`
    for (const [id, ...r] of [['c1', .215, .25, .335, .355], ['c2', .5, .535, .65, .675], ['c3', .885, .92, 2, 3]]) { const o = band(p, ...r); show($(id), o); $(id).style.transform = `translateY(${((1 - o) * 8).toFixed(1)}px)` }
  }
  const setRest = (v) => { rest = clamp(v, .04, .97); $('grip').setAttribute('aria-valuenow', Math.round(rest * 100)); paint(cur) }
  $('grip').onpointerdown = (e) => { const g = e.currentTarget; g.setPointerCapture(e.pointerId); const o = rest * G.W * G.s0 - e.clientX; g.onpointermove = (m) => setRest((m.clientX + o) / (G.W * G.s0)); g.onpointerup = g.onpointercancel = () => { g.onpointermove = null } }
  $('grip').onkeydown = (e) => { const d = { ArrowLeft: -.03, ArrowDown: -.03, ArrowRight: .03, ArrowUp: .03 }[e.key]; if (d) { e.preventDefault(); setRest(rest + d) } }
  // who asked for less motion gets the same scenes as stills
  const HOLD = [0, .3, .59, 1]
  const want = () => { const r = film.getBoundingClientRect(), t = clamp(-r.top / (r.height - vh)); return calm ? HOLD.reduce((a, b) => Math.abs(b - t) < Math.abs(a - t) ? b : a) : t }
  const tick = () => { const t = want(); cur += (t - cur) * (calm ? 1 : .13); if (Math.abs(t - cur) < .0002) cur = t; paint(cur); raf = cur === t ? 0 : requestAnimationFrame(tick) }
  window.__at = (p) => { cancelAnimationFrame(raf); raf = 0; still = true; drawn = 1; cur = p; paint(p) }
  // the pictures of later scenes are fetched once the first screen stands, and decoded before their scene
  const bring = () => { for (const e of document.querySelectorAll('[data-srcset], [data-src]')) { if (e.dataset.srcset) e.srcset = e.dataset.srcset; if (e.dataset.src) e.src = e.dataset.src; delete e.dataset.srcset; delete e.dataset.src } for (const i of document.querySelectorAll('.stage img')) i.decode?.().catch(() => {}) }
  if (document.readyState === 'complete') bring(); else { addEventListener('load', () => setTimeout(bring, 60)); addEventListener('scroll', bring, { once: true, passive: true }) }
  addEventListener('resize', measure); measure(); document.fonts?.ready.then(measure)
  // on arrival the edge comes in from the right, once
  addEventListener('scroll', () => { raf ||= requestAnimationFrame(tick) }, { passive: true })
  if (calm) { drawn = 1; paint(cur) } else { const t0 = performance.now() + 350, go = (t) => { if (still) return; drawn = io(clamp((t - t0) / 1700)); if (!raf) paint(cur); if (drawn < 1) requestAnimationFrame(go) }; requestAnimationFrame(go) }
})()
</script>
<script src="live.js"></script>
</body>
</html>
'''
for k,v in {'@MK@':MK,'@SRC1@':SRC1,'@SRC2@':SRC2,'@SRC3@':SRC3,'@M2@':M2,'@M3@':M3,'@MSRC@':MSRC,
 '@SPACE@':late(pic('m-space-light','space-light','bento/spaces with the plan for a winter timetable')),
 '@BOOK@':late(pic('m-book-light','book-light','bento/dash with a forecast of the winter: a table of five lines, live formulas and two charts')),
 '@DECK@':pic('m-deck-light','slides-light','bento/slides with a deck open; the title slide says “Sleep through Europe.”',' fetchpriority="high"')}.items(): H=H.replace(k,v)
open('3-the-slash.html','w').write(H)
