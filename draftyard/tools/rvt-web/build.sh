#!/bin/sh
# Builds draftyard/rvt/ from this crate.
#   rustup target add wasm32-unknown-unknown
#   cargo install wasm-bindgen-cli --version 0.2.118 --locked
#   npm i -g binaryen            (wasm-opt)
set -e
cd "$(dirname "$0")"
OUT=../../rvt
TARGET="${CARGO_TARGET_DIR:-target}"
./vendor.sh
cargo build --release --locked --target wasm32-unknown-unknown
rm -rf "$OUT" && mkdir -p "$OUT"
wasm-bindgen --target web --no-typescript --out-dir "$OUT" --out-name rvt \
  "$TARGET/wasm32-unknown-unknown/release/rvt_web.wasm"
wasm-opt -Os --enable-simd --enable-bulk-memory --enable-nontrapping-float-to-int --enable-sign-ext \
  --enable-mutable-globals --enable-reference-types --enable-multivalue \
  "$OUT/rvt_bg.wasm" -o "$OUT/rvt_bg.wasm"
cp rvt-rs-LICENSE.txt rvt-rs-NOTICE.txt "$OUT"
ls -l "$OUT"
