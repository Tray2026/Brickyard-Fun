#!/bin/sh
# Puts the rvt crate in vendor/rvt: as it was published, with rvt-memory.patch on top.
set -e
cd "$(dirname "$0")"
V=0.29.0
SUM=148012711d125822d951f56467b6af836e233821b779c73a741fa06cb4f4ebd7
CRATE=$(ls "${CARGO_HOME:-$HOME/.cargo}"/registry/cache/*/rvt-$V.crate 2>/dev/null | head -n 1)
mkdir -p vendor
if [ -z "$CRATE" ]; then
  CRATE=vendor/rvt-$V.crate
  curl -fsSL "https://static.crates.io/crates/rvt/rvt-$V.crate" -o "$CRATE"
fi
echo "$SUM  $CRATE" | sha256sum -c -
rm -rf vendor/rvt && mkdir vendor/rvt
tar -xzf "$CRATE" -C vendor/rvt --strip-components 1
patch -s -p1 -d vendor/rvt < rvt-memory.patch
