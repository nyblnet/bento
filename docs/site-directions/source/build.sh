#!/bin/sh
# Rebuilds everything in this folder: needs the three built shells (npm run build:single in slides, dash
# and spaces), Playwright's Chromium, and Python with Pillow. Works in working/, which git ignores.
set -e
cd "$(dirname "$0")"
node art.mjs && python3 pictures.py art
node make.mjs && node make.mjs dark
mkdir -p ../../../working/site-directions/cap
node cap.mjs & node capm.mjs & node capm.mjs 900 & node cap2.mjs & node capx.mjs & wait
python3 pictures.py web
cd .. && python3 source/page-1.py && python3 source/page-2.py && python3 source/page-3.py
