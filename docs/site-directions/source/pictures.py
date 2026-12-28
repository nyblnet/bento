# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The Bento authors
"""art: crops of the painting for the documents. web: the captures as AVIF for the pages, and deck.js.
    python3 pictures.py art   (before make.mjs)      python3 pictures.py web   (after the captures)"""
import json, os, re, sys
from PIL import Image
here = os.path.dirname(os.path.abspath(__file__)); W = os.path.join(here, '../../../working/site-directions/'); O = os.path.join(here, '../')
if sys.argv[1] == 'art':
    a = Image.open(W + 'art/dawn-12.png').convert('RGB'); b = Image.open(W + 'art/dawn-58.png').convert('RGB')
    a.resize((1920, 1080), Image.LANCZOS).save(W + 'art/deck.webp', quality=86, method=6)
    a.crop((0, 676, 2880, 1536)).resize((1800, 538), Image.LANCZOS).save(W + 'art/cover.webp', quality=86, method=6)
    b.crop((560, 340, 2560, 1465)).resize((1600, 900), Image.LANCZOS).save(W + 'art/close.webp', quality=84, method=6)
else:
    def put(src, name, size, q=62): Image.open(W + src).convert('RGB').resize(size, Image.LANCZOS).save(O + 'img/' + name + '.avif', quality=q, speed=4)
    os.makedirs(O + 'img', exist_ok=True)
    put('cap/slides-dark.png', 'slides-dark', (2520, 1400))
    for n in ('slides', 'space', 'book'): put(f'cap/{n}-light.png', f'{n}-light', (2520, 1400))
    for n in ('deck', 'space', 'book'): put(f'cap/m-{n}-light.png', f'm-{n}-light', (1014, 1456))
    for t in ('dark', 'light'): put(f'cap/m400-deck-{t}.png', f'm400-deck-{t}', (1014, 1040))
    Image.open(W + 'cap/space-light-620x1800.png').convert('RGB').crop((0, 0, 1240, 3360)).resize((520, 1409), Image.LANCZOS).save(O + 'img/t-space-620.avif', quality=60, speed=4)
    for n in ('space', 'book', 'sorter'): put(f'cap/m900-{n}-light.png', f'm900-{n}-light', (1014, 2340), 60)
    # of the two documents at the back of the stack only the upper edge is ever seen
    for n in ('space', 'book'):
        Image.open(W + f'cap/{n}-dark.png').convert('RGB').crop((0, 0, 2880, 240)).resize((2160, 180), Image.LANCZOS).save(O + f'img/edge-{n}.avif', quality=62, speed=4)
        Image.open(W + f'cap/m-{n}-dark.png').convert('RGB').crop((0, 0, 1170, 300)).resize((1014, 260), Image.LANCZOS).save(O + f'img/m-edge-{n}.avif', quality=62, speed=4)
    for n in (2, 3): put(f'cap/slide{n}.png', f'm-slide{n}', (1050, 591))
    # the three documents as small pictures: made small here, so that no browser has to shrink a large one
    for n in ('slides', 'space', 'book'): put(f'cap/{n}-light.png', f't-{n}', (760, 422), 66)
    for n in ('deck', 'space', 'book'): put(f'cap/m-{n}-light.png', f't-m-{n}', (330, 474), 66)
    put('cap/slide1.png', 'slide1', (2400, 1350)); put('art/dawn-12.png', 'art', (2000, 1125)); put('cap/space-light-620x900.png', 'space-620', (1116, 1620))
    put('cap/space-tall.png', 'space-tall', (2520, 1995))
    # a tile of grain, so that no gradient bands
    import random; random.seed(4); g = Image.new('LA', (112, 112)); g.putdata([(255 if random.random() > .5 else 0, int(abs(random.gauss(0, 1)) * 7)) for _ in range(112 * 112)]); g.save(O + 'img/grain.png', optimize=True)
    d = json.loads(re.search(r'id="bento-doc">\s*([\s\S]*?)\s*</script>', open(W + 'out/deck.html', encoding='utf8').read()).group(1)); d.pop('docId', None)
    open(O + 'deck.js', 'w', encoding='utf8').write('// the deck in the pictures, as bento/slides holds it\nwindow.VESPER = ' + json.dumps(d, ensure_ascii=False, separators=(',', ':')) + '\n')
