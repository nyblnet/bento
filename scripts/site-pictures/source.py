# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The Bento authors
"""Writes site-src/parts/source.html: the text of the example deck, each line beside the thing the interface shows.
Lengths are parts of the window (1440 by 800, on a phone 390 by 400), so that it scales with it."""
import html, json, os, re
here = os.path.dirname(os.path.abspath(__file__)); deck = json.load(open(os.path.join(here, '../../site-src/assets/docs/slides.json'), encoding='utf8'))
def col(t):  # keys quiet, words of the person in peach
    return re.sub(r'("(?:html|title|name|alt|notes)": )("(?:[^"\\]|\\.)*")', r'\1<b>\2</b>', html.escape(t, quote=False))
K = .65625; SX, SY = 284, 187.3; CX = 900; o = []; els = {e['id']: e for e in deck['slides'][0]['elements']}
at = lambda l, t, txt: o.append(f'<pre style="left:{l / 14.4:.3f}%;top:{t / 8:.3f}%">{txt}</pre>')
box = lambda c, l, t, w, h: o.append(f'<i class="{c}" style="left:{l / 14.4:.3f}%;top:{t / 8:.3f}%;width:{w / 14.4:.3f}%;height:{h / 8:.3f}%"></i>')
at(CX, 58, col('<script type="application/bento+json"\n        id="bento-doc">\n{ "format": "bento/slides", "version": 1,\n  "title": "Winter timetable 2027/28",\n  "slides": ['))
for i, s in enumerate(deck['slides'][:6]):
    y = 109 + i * 115.2; box('o', 17, y, 182, min(103, 796 - y))
    if y < 740: at(31, y + 14, col(f'"id": "{s["id"]}",\n"name": "{s["name"]}",\n"elements": [ {len(s["elements"])} ]'))
box('s', SX, SY, 840, 472.5)
for k, w in (('title', 640), ('sub', 500)): e = els[k]; box('p', SX + e['x'] * K, SY + e['y'] * K, w * K, e['h'] * K)
e = els['title']; o.append(f'<span class="gl" style="left:{(SX + e["x"] * K) / 14.4:.3f}%;top:{(SY + e["y"] * K) / 8:.3f}%">Sleep through<br>Europe.</span>')
at(CX, 262, col('"id": "title", "type": "text",\n"html": "Sleep through<br>Europe."'))
at(CX, 372, '"id": "sub", "type": "text",\n"html": <b>"Winter timetable 2027/28.\n         The plan for the board."</b>')
at(CX, 510, '"type": "image", "src": "asset:art",\n"alt": <b>"A lit night train crosses\n        a viaduct before dawn"</b>')
at(CX, 640, ']}\n&lt;/script&gt;'); o.append(f'<span class="lb" style="left:{CX / 14.4:.3f}%;top:{704 / 8:.3f}%">The viewer and the editor follow<br>below, in the same file.</span>')
m = []; k = 316 / 1280
mat = lambda l, t, txt: m.append(f'<pre style="left:{l / 3.9:.3f}%;top:{t / 4:.3f}%">{txt}</pre>')
m.append(f'<i class="s" style="left:{37 / 3.9:.3f}%;top:{139.6 / 4:.3f}%;width:{316 / 3.9:.3f}%;height:{177.75 / 4:.3f}%"></i><span class="gl" style="left:{(37 + 76 * k) / 3.9:.3f}%;top:{(139.6 + 112 * k) / 4:.3f}%">Sleep through<br>Europe.</span>')
mat(262, 70, '"slides": [{\n"id": "v1",'); mat(222, 330, '"type": "text",\n"html": <b>"Sleep\n through&lt;br&gt;\n Europe."</b>')
open(os.path.join(here, '../../site-src/parts/source.html'), 'w', encoding='utf8').write('<!-- written by scripts/site-pictures/source.py -->\n<div class="d">' + '\n'.join(o) + '</div>\n<div class="m">' + '\n'.join(m) + '</div>\n')
