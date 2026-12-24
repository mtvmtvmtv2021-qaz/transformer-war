#!/bin/sh
# C++ → WebAssembly。 CLANG=<wasm対応のclang++> WASMLD=<wasm-ld> sh cpp/build.sh
# 結果は src/vfxwasm.js に文字列として入るので、普段の build.mjs にC++の道具は不要
set -e; cd "$(dirname "$0")/.."; T=$(mktemp -d)
"${CLANG:-clang++}" --target=wasm32 -O3 -ffast-math -msimd128 -nostdlib -fno-exceptions -fno-rtti -fno-builtin-memset -fno-builtin-memcpy -mbulk-memory -c cpp/vfx.cpp -o "$T/v.o"
"${WASMLD:-wasm-ld}" --no-entry --strip-all --gc-sections -z stack-size=65536 "$T/v.o" -o "$T/v.wasm"
{ printf '// 自動生成(cpp/build.sh)。中身は cpp/vfx.cpp\nexport default "'; base64 < "$T/v.wasm" | tr -d '\n'; printf '";\n'; } > src/vfxwasm.js
wc -c "$T/v.wasm" src/vfxwasm.js; rm -r "$T"
