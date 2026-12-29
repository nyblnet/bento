#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The Bento authors
# Every picture, film and example document of the site, from nothing: some four minutes. Needs the
# built apps (npm run build:single in slides, dash and spaces), Playwright's Chromium, ffmpeg with
# x264, and Python with Pillow. Works in working/site-pictures/, writes into site-src/assets/.
set -e
cd "$(dirname "$0")"
mkdir -p ../../working/site-pictures/cap
node art.mjs && python3 pictures.py art
node make.mjs && node make.mjs dark && node ../build-example-decks.mjs ../../working/site-pictures/gallery >/dev/null
node windows.mjs; node phone.mjs; node shown.mjs
node people.mjs >/dev/null; node gallery.mjs; node home.mjs >/dev/null
node films.mjs
python3 pictures.py web
python3 source.py
node cards.mjs
