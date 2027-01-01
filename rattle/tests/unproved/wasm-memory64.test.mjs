// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("constant evaluation and pointer signatures follow the selected target", t => {
    assert.ok(WebAssembly.validate(Uint8Array.of(0,97,115,109,1,0,0,0,5,3,1,4,1)),
        "this test requires Memory64");
    const dir = mkdtempSync(join(tmpdir(), "rattle-memory64-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const output = join(dir, "app.wasm");
    const app = join(dir, "app.rt");
    const targets = '#![targets("wasm-js", "wasm64")]\n';
    writeFileSync(app, targets + `
use core::cell::UnsafeCell;
use core::operations::{map_pages, unmap_pages};
struct Counter(UnsafeCell<usize>);
unsafe impl core::marker::Sync for Counter {}
static STATE: Counter = Counter(UnsafeCell::new(!0usize));
pub fn replace(value: usize) -> usize {
    let p = STATE.0.get();
    unsafe { let old = *p; *p = value; old }
}
pub fn copy(src: &[u8], dst: &mut [u8]) -> usize {
    dst[0] = src[0];
    core::mem::size_of::<usize>()
}
const fn width() -> usize { if !0usize == 0xffff_ffff { 4 } else { 8 } }
const BYTES: usize = width();
pub fn bytes() -> usize { BYTES }
pub fn pointer(p: usize) -> usize { p }
pub fn word(x: u32) -> u32 { x }
pub fn offset(x: isize, y: isize) -> isize { x + y }
pub fn array(i: usize, value: u32) -> usize {
    let mut words = [7u32; 4];
    words[i] = value;
    words[2] as usize
}
pub fn map(n: usize) -> usize { unsafe { map_pages(n) as usize } }
pub fn free(p: usize, n: usize) -> u32 {
    unsafe { unmap_pages(p as *mut u8, n); }
    1
}
struct Pair { a: usize, b: usize }
struct Entry { pair: Pair, tag: u32 }
fn set(entry: &mut Entry, x: usize) { entry.pair.b = x; }
pub fn nested(p: usize) -> usize {
    let mut entry = Entry { pair: Pair { a: 1, b: 0 }, tag: 42 };
    set(&mut entry, p);
    let Entry { pair: Pair { a, b }, tag } = entry;
    if tag == 42 { a + b } else { 0 }
}
pub fn put(p: usize, x: usize) -> usize {
    unsafe { *(p as *mut usize) = x; *(p as *const usize) }
}
`);
    for (const target of ["wasm-js", "wasm64", "wasm-js"]) {
        const result = spawnSync(process.env.RATTLE ?? "build/rattle", [
            "build", "--unproved", "--target", target, "--wasm-persistent", "--output", output,
            ...["bytes", "pointer", "word", "put", "nested", "map", "free", "offset", "array", "replace", "copy"].flatMap(name => ["--wasm-export", name]),
            "--crate-name", "app", "--library-crates", "core", "core=library/core/src/lib.rt", `app=${app},core`,
        ], { encoding: "utf8" });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        const { bytes, pointer, word, put, memory, nested, map, free, offset, array, replace, copy } =
            new WebAssembly.Instance(new WebAssembly.Module(readFileSync(output))).exports;
        const wide = target === "wasm64";
        assert.equal(bytes(), wide ? 8n : 4);
        const p = wide ? 0x100000029n : 41;
        assert.equal(replace(p), wide ? -1n : -1);
        assert.equal(replace(p), p);
        const base = 16 * 1024 * 1024;
        const host = new Uint8Array(memory.buffer, base, 2);
        host[0] = 73;
        const addrOf = wide ? BigInt : Number;
        assert.equal(copy(...[base, 1, base + 1, 1].map(addrOf)), bytes());
        assert.equal(host[1], 73);
        assert.throws(() => copy(...[base, 1, base, 1].map(addrOf)), WebAssembly.RuntimeError);
        if (wide) assert.throws(() => copy(BigInt(base) + 2n ** 32n, 1n, BigInt(base + 1), 1n), WebAssembly.RuntimeError);
        assert.equal(pointer(p), p);
        assert.throws(() => pointer(wide ? 41 : 41n), TypeError);
        assert.equal(word(42), 42);
        assert.equal(array(wide ? 2n : 2, -1), wide ? 4294967295n : -1);
        assert.equal(offset(p, wide ? -1n : -1), wide ? 0x100000028n : 40);
        assert.throws(() => offset(wide ? 0x7fffffffffffffffn : 2147483647, wide ? 1n : 1), WebAssembly.RuntimeError);
        if (wide) assert.throws(() => array(0x100000002n, 1), WebAssembly.RuntimeError);
        assert.equal(nested(p), wide ? 0x10000002an : 42);
        const page = wide ? 65536n : 65536;
        const addr = map(page);
        assert.ok(addr > 0);
        assert.equal(put(addr, p), p);
        assert.equal(free(addr, page), 1);
        assert.equal(map(page), addr);
        assert.equal(new DataView(memory.buffer).getUint32(Number(addr), true), 0);
        if (wide) assert.equal(map(0x100010000n), 0n);
        assert.throws(() => nested(wide ? -1n : -1), WebAssembly.RuntimeError);
        assert.equal(put(wide ? 65536n : 65536, p), p);
        if (wide) {
            assert.ok(memory.buffer.byteLength < 2 ** 32);
            assert.throws(() => put(0x100010000n, 0n), WebAssembly.RuntimeError);
            assert.equal(new DataView(memory.buffer).getBigUint64(65536, true), p);
        }
    }
});

test("wasm64 refuses 32-bit-only operations on usize", t => {
    const dir = mkdtempSync(join(tmpdir(), "rattle-memory64-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = join(dir, "app.rt");
    const output = join(dir, "app.wasm");
    for (const [body, message] of [
        ["match x { 0 => 1, 40 => 7, _ => 9 }", "unsupported switch selector"],
        ["x.swap_bytes()", "unsupported 64-bit operation SwapBytes"],
        ["x.reverse_bits()", "unsupported 64-bit operation ReverseBits"],
        ["if (x as isize).wrapping_abs() == 1 { 1 } else { 0 }", "unsupported 64-bit operation Abs"],
    ]) {
        writeFileSync(app, `#![targets("wasm-js", "wasm64")]\npub fn probe(x: usize) -> usize { ${body} }\n`);
        const build = target => spawnSync(process.env.RATTLE ?? "build/rattle", [
            "build", "--unproved", "--target", target, "--output", output, "--wasm-export", "probe",
            "--crate-name", "app", "--library-crates", "core", "core=library/core/src/lib.rt", `app=${app},core`,
        ], { encoding: "utf8" });
        const narrow = build("wasm-js");
        assert.equal(narrow.status, 0, narrow.stderr);
        assert.ok(WebAssembly.validate(readFileSync(output)), body);
        const wide = build("wasm64");
        assert.equal(wide.status, 1, body);
        assert.ok(wide.stderr.includes(message), wide.stderr);
    }
});
