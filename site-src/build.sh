#!/bin/sh
# Rebuilds the site's 3D hero: the packed model and the bundled scene.
set -e
cd "$(dirname "$0")/.."
node site-src/make-dino.js
npx -y esbuild@0.28.2 site-src/main.js --bundle --format=esm --minify --target=es2022 --outfile=site/hero.js
