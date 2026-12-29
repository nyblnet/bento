# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The Bento authors
"""art: crops of the painting for the documents (before make.mjs).
web: the captures as AVIF into site-src/assets/img, and the three documents into site-src/assets/docs.
    python3 pictures.py art | web"""
import json, os, random, re, shutil, sys
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); W = os.path.join(here, '../../working/site-pictures/'); O = os.path.join(here, '../../site-src/assets/')
if sys.argv[1] == 'art':
    a = Image.open(W + 'art/dawn-12.png').convert('RGB'); b = Image.open(W + 'art/dawn-58.png').convert('RGB')
    a.resize((1920, 1080), Image.LANCZOS).save(W + 'art/deck.webp', quality=86, method=6)
    a.crop((0, 676, 2880, 1536)).resize((1800, 538), Image.LANCZOS).save(W + 'art/cover.webp', quality=86, method=6)
    b.crop((560, 340, 2560, 1465)).resize((1600, 900), Image.LANCZOS).save(W + 'art/close.webp', quality=84, method=6)
    sys.exit()
os.makedirs(O + 'img', exist_ok=True); os.makedirs(O + 'docs', exist_ok=True)
def put(src, name, size, q=62, box=None):
    m = Image.open(W + src).convert('RGB')
    (m.crop(box) if box else m).resize(size, Image.LANCZOS).save(O + 'img/' + name + '.avif', quality=q, speed=4)
C = 'cap/'
# the place, at night and in the morning
put('art/dawn-12.png', 'night', (2000, 1125)); put('art/dawn-12.png', 'm-night', (1280, 720)); put('art/dawn-day.png', 'day', (2000, 1125))
# the viaduct without its train, and the train by itself, which the pages drive over it (rail() in site.js)
put('art/dawn-day-empty.png', 'day-empty', (2000, 1125))
for n in ('train', 'train-day'): Image.open(W + 'art/dawn-' + n + '.png').crop((20, 22, 1500, 92)).save(O + 'img/' + n + '.avif', quality=74, speed=4)
# the same place for the page of each app: an hour before the sun goes, by the moon, further along the line, and with no train
for a, n in (('dawn-gold', 'gold'), ('dawn-deep', 'deep'), ('dawn-58', 'far'), ('dawn-empty', 'empty')): put('art/' + a + '.png', n, (2000, 1125)); put('art/' + a + '.png', 'm-' + n, (1280, 720))
put('art/dawn-day.png', 'm-day', (1280, 720))
# the film
put(C + 'slides-dark.png', 'slides-dark', (2160, 1200), 53); put(C + 'slides-map.png', 'slides-map', (2160, 1200), 58); put(C + 'm400-deck-dark.png', 'm-deck-dark', (1014, 1040)); put(C + 'm400-deck-light.png', 'm-deck-light', (1014, 1040))
for n in ('slides', 'space', 'book'): put(C + n + '-light.png', n + '-light', (2520, 1400))
for n in ('space', 'book'): put(C + 'm-' + n + '-light.png', 'm-' + n + '-light', (1014, 1456))
# of the two documents at the back of the stack only the upper edge is ever seen
for n in ('space', 'book'):
    put(C + n + '-dark.png', 'edge-' + n, (1800, 150), 52, (0, 0, 2880, 240)); put(C + 'm-' + n + '-dark.png', 'm-edge-' + n, (840, 215), 52, (0, 0, 1170, 300))
put(C + 'slide1.png', 'slide1', (2400, 1350))
for n in (2, 3): put(C + f'slide{n}.png', f'm-slide{n}', (1050, 591))
# made small here, so that no browser has to shrink a large picture
for n in ('slides', 'space', 'book'): put(C + n + '-light.png', 't-' + n, (760, 422), 66)
for n in ('deck', 'space', 'book'): put(C + 'm-' + n + '-light.png', 't-m-' + n, (330, 474), 66)
# below the film
for t in ('light', 'dark', 'light-before', 'dark-before'): put(C + 'together-' + t + '.png', 'together-' + t, (2000, 1111), 58)
put(C + 'people-list.png', 'people', (1180, 475), 66)
for n in ('signal', 'terra', 'orbital', 'picnic'): put(C + 'g-' + n + '.png', 'g-' + n, (1200, 675), 58)
# the films, and the still that stands for each
os.makedirs(O + 'films', exist_ok=True)
for n in ('slides-morph', 'slides-chart', 'slides-themes', 'slides-speaker', 'spaces-write', 'spaces-links', 'spaces-board', 'spaces-search', 'dash-formula', 'dash-pivot', 'dash-views', 'dash-sql'):
    put('films/' + n + '.png', 'f-' + n, (1600, 900) if n in ('slides-morph', 'slides-chart') else (1600, 1000), 56)
    if os.path.exists(W + 'films/' + n + '.mp4'): shutil.copy(W + 'films/' + n + '.mp4', O + 'films/' + n + '.mp4')
put('films/slides-assist.png', 'f-slides-assist', (1600, 900), 58)
for n in ('open', 'refused'): put(C + 'home-' + n + '.png', 'home-' + n, (1600, 1000), 56)
# a tile of grain, so that no gradient bands
random.seed(4); g = Image.new('LA', (84, 84)); g.putdata([(255 if random.random() > .5 else 0, min(20, int(abs(random.gauss(0, 1)) * 3.5) * 2)) for _ in range(84 * 84)]); g.save(O + 'grain.png', optimize=True)
# the documents, without an id: every copy gets its own
for app, f in (('slides', 'deck'), ('spaces', 'space'), ('dash', 'book')):
    d = json.loads(re.search(r'id="bento-doc">\s*([\s\S]*?)\s*</script>', open(W + f'out/{f}.html', encoding='utf8').read()).group(1)); d.pop('docId', None)
    open(O + f'docs/{app}.json', 'w', encoding='utf8').write(json.dumps(d, ensure_ascii=False, separators=(',', ':')) + '\n')
