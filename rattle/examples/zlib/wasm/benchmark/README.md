# Benchmark in WebAssembly

`./run.sh [WORK]` downloads the other codecs and the data, builds a module of each codec, times them all in Node.js and in the browsers you name, and writes `WORK/results`: `report.md`, each timing in `timings.json`, and the machine's state in `machine.txt`. A second run in `WORK` repeats all but the downloads.

It needs x86-64 Linux with AVX2, [Rattle's build](../../../../README.md#building-from-source), Node.js 22, Clang 19 and its `wasm-ld`, `rustc` with the target `wasm32-unknown-unknown`, the commands that `run.sh` checks for, and 1 GB of disk. The builds take a minute, and the timings about 20 minutes for each engine.

| Variable | Meaning |
|---|---|
| `CHROMIUM`, `FIREFOX`, `WEBKIT` | The program of each browser to time. For the last, that is WebKitGTK's `MiniBrowser`, which needs a display, such as that of `xvfb-run -a ./run.sh`. |
| `LEVELS` | The levels to compress at. The default is `1,6,9`. |
| `ROUNDS` | How many times everything is timed. The default is 5. |
| `FILES` | A regular expression, such as `vue\|xml`, that chooses files |
| `RATTLE` | The compiler. The default is `rattle/build/rattle`. |

## Results

Our codec is the fastest of the five modules at each level on whole files, in all four engines, both to compress and to decode. On small pieces it isn't always. File by file, it is the fastest in 580 of the 600 results for whole files, 230 of the 312 for pieces of 32 KiB and 101 of the 312 for pieces of 4 KiB.

MiB/s at level 6 on the held-out files, to compress and to decode:

| | Node.js 22 | Chromium 159 | Firefox 155 | WebKitGTK 2.53 | Size |
|---|---|---|---|---|---|
| Ours | 124, 1588 | 103, 1347 | 98, 1390 | 123, 1561 | 19.7% |
| libdeflate | 87, 897 | 73, 734 | 75, 792 | 88, 982 | 19.8% |
| zlib-rs | 75, 740 | 66, 619 | 64, 595 | 76, 744 | 19.8% |
| zlib | 37, 385 | 33, 333 | 34, 326 | 33, 353 | 19.6% |
| miniz_oxide | 36, 340 | 32, 321 | 33, 295 | 36, 320 | 19.6% |
| The browser's `CompressionStream` | | 57, 471 | 72, 333 | 61, 296 | 19.6–20.3% |
| Node.js's own zlib, native | 50, 581 | | | | 19.6% |
| Ours, native | 129, 1927 | | | | 19.7% |

Our speed as a multiple of libdeflate's, to compress and to decode:

| Files | Level | Node.js 22 | Chromium 159 | Firefox 155 | WebKitGTK 2.53 | Sizes, ours and libdeflate's |
|---|---|---|---|---|---|---|
| Held out | 1 | 2.43, 1.78 | 2.32, 1.93 | 2.39, 1.79 | 2.23, 1.59 | 23.7%, 22.8% |
| | 6 | 1.42, 1.77 | 1.42, 1.83 | 1.30, 1.78 | 1.39, 1.59 | 19.7%, 19.8% |
| | 9 | 1.97, 1.81 | 1.89, 1.77 | 1.92, 1.80 | 1.92, 1.61 | 18.7%, 19.2% |
| Silesia | 1 | 2.51, 1.57 | 2.43, 1.61 | 2.54, 1.51 | 2.40, 1.46 | 37.6%, 36.1% |
| | 6 | 1.59, 1.56 | 1.58, 1.58 | 1.43, 1.41 | 1.56, 1.41 | 32.3%, 32.7% |
| | 9 | 1.68, 1.55 | 1.72, 1.55 | 1.61, 1.46 | 1.67, 1.42 | 31.3%, 32.1% |
| 32 KiB pieces | 1 | 1.96, 1.62 | 1.92, 1.71 | 1.92, 1.45 | 1.89, 1.51 | 25.4%, 24.8% |
| | 6 | 0.99, 1.46 | 1.03, 1.57 | 0.98, 1.54 | 1.03, 1.45 | 21.9%, 22.2% |
| | 9 | 1.06, 1.62 | 1.10, 1.66 | 0.99, 1.51 | 1.00, 1.44 | 21.2%, 21.7% |
| 4 KiB pieces | 1 | 1.49, 1.05 | 1.47, 1.14 | 1.43, 0.93 | 1.45, 1.02 | 30.2%, 29.4% |
| | 6 | 0.82, 1.03 | 0.81, 0.99 | 0.77, 0.97 | 0.82, 1.00 | 27.6%, 27.7% |
| | 9 | 0.60, 1.08 | 0.63, 1.12 | 0.56, 0.94 | 0.59, 1.00 | 27.1%, 27.5% |

- **Spread:** From round to round, no ratio here is over 12% from its median.
- **Small pieces:** libdeflate compresses pieces of 4 KiB faster at levels 6 and 9. zlib-rs does at every level, with larger output at level 1. At level 9 so do miniz_oxide and, outside WebKitGTK, zlib. On pieces of 32 KiB, zlib-rs is faster at level 9, and libdeflate is as fast as ours at levels 6 and 9.
- **Native:** In Node.js, the module has 73–96% of the speed of our native build to compress whole files, and 68–91% to decode them.
- **Module:** Ours has 343 KB, or 108 KB with Brotli. That is five to six times libdeflate's 70 KB and 18 KB, and zlib-rs has 212 KB and 69 KB.
- **First call:** An engine compiles each function when it is first called. In Node.js, the first 64 KiB at level 6 take 24 ms with ours, and 4 to 9 ms with the others.

This is one run on a machine that other programs were using: an AMD EPYC 9755 (Zen 5) with a load of 280 to 295 on 512 threads. Expect other speeds elsewhere, and compare only within a run.

## Codecs

| Codec | Calls | Build |
|---|---|---|
| Ours | `compress_level` and `decompress` of [`exports.rt`](../exports.rt) | `rattle build -O3`, by [`build.mjs`](../build.mjs). It leaves the proofs to the repository's tests. |
| libdeflate 1.26 | `libdeflate_zlib_compress`, `libdeflate_zlib_decompress` | Clang 19.1.7 with `-O3 -flto -msimd128`. With words of 64 bits instead of 32, which is faster here. |
| zlib 1.4 | `deflate`, `inflate`, with `Z_FINISH` | The same |
| zlib-rs 0.6.8 | As zlib | Rust 1.100 with `opt-level=3`, LTO and `+simd128` |
| miniz_oxide 0.9.1 | `deflate::core::compress`, `inflate::core::decompress` | The same, with the feature `simd`. Its driver also frees memory, or each call would take another 72 KB. |
| `CompressionStream`, `DecompressionStream` | With one chunk, and only at level 6, which is theirs | The browser's own |

The sources are those that [the native benchmark](../../benchmark/README.md) pins, with its drivers. `driver.c` gives them an allocator.

## Method

- A page or process makes two instances of each module, one that compresses and one that decodes. All decode the same streams, which Node.js's zlib makes at that level.
- A timing repeats its call until it has coded at least 4 MiB. The codecs take turns within a round, and each round starts with the next one.
- A file's speed is the median of its rounds. The tables have the geometric mean over files, and the median of each round's ratio of those means.
- Every output is checked before and after the timed rounds, and every engine has to make the same streams.
- The native codecs run after the modules, not in turns with them.

These differences are in favor of the other codecs:

- They reuse their state. Ours allocates it in each call.

These are in ours:

- An engine has compiled everything well before the timed rounds. The first call is slower, most of all ours.
- The codec was tuned on an AMD Zen 5 processor, which this one is.
- libdeflate has vector code for x86 and Arm, but none for WebAssembly.
- Nothing here has a profile, though the native libraries of a browser may.

## Data

- **Held out:** 13 of the web and JSON files of the native benchmark's set, 36.8 MB. The codec wasn't tuned on them, though most were timed before its last changes.
- **Silesia:** 12 files, 211.9 MB, cut at 16 MiB. The codec was tuned on these.
- **Pieces** of 32 KiB and 4 KiB from the first 4 MiB of each held-out file.
