#!/usr/bin/env bash
# Compila o motor para o navegador em saida/web e mostra o tamanho do wasm.
set -euo pipefail
cd "$(dirname "$0")/.."

cargo build --release --target wasm32-unknown-unknown -p app -j 4
wasm-bindgen --target web --no-typescript --remove-name-section --remove-producers-section \
  --out-dir saida/web "${CARGO_TARGET_DIR:-target}/wasm32-unknown-unknown/release/app.wasm"
# A fonte dos números vem do cliente anterior (só lê; saida/ fica fora do git).
mkdir -p saida/web/ui/font
cp "${DADOS_DO_JOGO:-dados-do-jogo}/editor/world/ui/font/Lineage2-latin.ttf" saida/web/ui/font/
cp web/index.html web/pagina.js web/trabalho.js crates/som/pagina/som.js saida/web/

node -e '
const fs = require("fs"), zlib = require("zlib");
const b = fs.readFileSync("saida/web/app_bg.wasm");
const kib = n => (n / 1024).toFixed(1) + " KiB";
const br = zlib.brotliCompressSync(b, { params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 } });
console.log(`wasm: ${kib(b.length)}  gzip: ${kib(zlib.gzipSync(b, { level: 9 }).length)}  brotli: ${kib(br.length)}`);
'
