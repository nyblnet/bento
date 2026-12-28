#!/bin/sh
# SPDX-License-Identifier: MIT
# Copyright (c) 2026 The Bento authors
# Every picture and example document of the site, from nothing: about two minutes. Needs the built
# apps (npm run build:single in slides, dash and spaces), Playwright's Chromium, and Python with
# Pillow. Works in working/site-pictures/, writes site-src/assets/img and docs.
set -e
cd "$(dirname "$0")"
mkdir -p ../../working/site-pictures/cap
node art.mjs && python3 pictures.py art
node make.mjs && node make.mjs dark && node ../build-example-decks.mjs ../../working/site-pictures/gallery >/dev/null
node cap.mjs & node capm.mjs & node cap2.mjs & wait
node people.mjs >/dev/null & node gallery.mjs & node details.mjs & node capx.mjs >/dev/null & wait
python3 pictures.py web
python3 source.py
