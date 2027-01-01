#!/bin/bash
# Copyright 2026 Anthropic PBC
# SPDX-License-Identifier: Apache-2.0

set -euo pipefail
here=$(dirname "$(realpath "$0")")
native=$(realpath "$here/../../benchmark")
hash clang curl node rustc sha256sum tar unzip wasm-ld
work=${1:-zlib-wasm-benchmark}
[ ! -e "$work" ] || [ -d "$work/downloads" ] && [ ! -e "$work/unpack.sh.done" ] || { echo "$work has other files" >&2; exit 1; }
mkdir -p "$work"/{downloads,programs,results}
cd "$work"

codecs='libdeflate|zlib|zlib-rs|libz-rs-sys|miniz_oxide|simd-adler32'
data='silesia/[^ ]*|ag-grid-community|foundation-sites|handlebars|maplibre-gl|moment-timezone|onnxruntime-web|plotly.js-dist|spdx-license-list|us-atlas|vue'
rm -rf sources corpus include build
grep -E "^[^ ]+ ($codecs|$data) https" "$native/sources.txt" | while read -r hash name url; do
  file=downloads/${url##*/} folder=sources/$name
  [ -f "$file" ] || { curl --fail --location --no-progress-meter --retry 3 --output "$file.part" "$url" && mv "$file.part" "$file"; }
  mkdir -p "$folder"
  case $file in
    *.zip) unzip -q "$file" -d "$folder" ;;
    *) tar -xzf "$file" -C "$folder" --no-same-owner ;;
  esac
  if [[ $hash == files:* ]]; then
    files=$(cd "$folder"/*/ 2> /dev/null || cd "$folder"; find ! -type d -exec sha256sum {} + | LC_ALL=C sort | sha256sum)
    [ "files:$files" = "$hash  -" ] || { echo "$file has the wrong files" >&2; exit 1; }
  else
    echo "$hash  $file" | sha256sum --check --quiet
  fi
done

mkdir -p corpus/{held-out,silesia} include build
cp sources/silesia/*/* corpus/silesia
while read -r name file; do cp sources/$file "corpus/held-out/$name"; done << 'END'
json-counties us-atlas/*/counties-10m.json
json-licenses spdx-license-list/*/spdx-full.json
json-source-map foundation-sites/*/dist/css/foundation-prototype.css.map
json-time-zones moment-timezone/*/data/packed/latest.json
web-ag-grid.js ag-grid-community/*/dist/ag-grid-community.noStyle.js
web-foundation.css foundation-sites/*/dist/css/foundation-prototype.css
web-foundation.min.css foundation-sites/*/dist/css/foundation-prototype.min.css
web-handlebars.js handlebars/*/dist/handlebars.js
web-handlebars.min.js handlebars/*/dist/handlebars.min.js
web-maplibre.min.js maplibre-gl/*/dist/maplibre-gl.mjs
web-onnxruntime.wasm onnxruntime-web/*/dist/ort-wasm-simd-threaded.wasm
web-plotly.js plotly.js-dist/*/plotly.js
web-vue.js vue/*/dist/vue.global.js
END
find corpus -type f | grep -F -f - "$native/corpus.sha256" | sha256sum --check --quiet

sed -i 's/typedef size_t machine_word_t;/typedef unsigned long long machine_word_t;/' sources/libdeflate/*/common_defs.h
for name in stdio stdlib string; do ln -s "$here/libc.h" include/$name.h; done
library() {
  clang --target=wasm32-unknown-unknown -std=gnu23 -O3 -flto -DNDEBUG -nostdlib -w \
    -msimd128 -mbulk-memory -mnontrapping-fptoint -msign-ext -I include \
    -Wl,--no-entry,--lto-O3,-z,stack-size=1048576 "$here/driver.c" "${@:2}" -o programs/$1.wasm
}
library libdeflate -DFREESTANDING -I sources/libdeflate/* "$native/drivers/libdeflate.c" \
  sources/libdeflate/*/lib/{utils,adler32,deflate_compress,deflate_decompress,zlib_compress,zlib_decompress}.c \
  sources/libdeflate/*/lib/{x86,arm}/cpu_features.c
library zlib -DZ_SOLO -DHAVE_MEMCPY -include string.h -I sources/zlib/* "$native/drivers/zlib.c" \
  sources/zlib/*/{adler32,crc32,deflate,inflate,inffast,inftrees,trees,zutil}.c

crate() {
  rustc --target wasm32-unknown-unknown --crate-name $1 --edition $2 --crate-type $3 $4 --cap-lints allow \
    -Copt-level=3 -Ccodegen-units=1 -Cpanic=abort -Cllvm-args=-enable-dfa-jump-thread \
    -Ctarget-feature=+simd128,+bulk-memory,+nontrapping-fptoint,+sign-ext -L build --out-dir build "${@:5}"
}
features() { printf -- '--cfg=feature="%s" ' "$@"; }
export CARGO_PKG_VERSION=0.6.8 CARGO_PKG_VERSION_MAJOR=0
crate zlib_rs 2021 rlib sources/zlib-rs/*/src/lib.rs $(features std rust-allocator __internal-api)
crate libz_rs_sys 2021 staticlib sources/libz-rs-sys/*/src/lib.rs -Clto --extern zlib_rs \
  $(features std rust-allocator export-symbols)
crate simd_adler32 2018 rlib sources/simd-adler32/*/src/lib.rs $(features std)
crate miniz_oxide 2021 rlib sources/miniz_oxide/*/src/lib.rs --extern simd_adler32 $(features with-alloc simd simd-adler32)
sed 's/unsafe fn dealloc.*/unsafe fn dealloc(\&self, memory: *mut u8, _: Layout) { extern "C" { fn free(memory: *mut u8); } free(memory) }/' \
  "$native/drivers/miniz_oxide.rs" > build/miniz_driver.rs
crate miniz_driver 2021 staticlib build/miniz_driver.rs -Clto --extern miniz_oxide=build/libminiz_oxide.rlib
library zlib-rs -DZ_SOLO -I sources/zlib/* "$native/drivers/zlib.c" build/liblibz_rs_sys.a
library miniz_oxide build/libminiz_driver.a

node "$here/../build.mjs" "$PWD/programs/rattle.wasm"
node "$here/../build.mjs" "$PWD/programs/rattle-native" native

{ date -u; lscpu; cat /proc/loadavg; clang --version; rustc --version; sha256sum programs/*; } > results/machine.txt
node "$here/measure.mjs"
cat /proc/loadavg >> results/machine.txt
