// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

test("standard Vec retries after refusal and releases its buffer alongside Box", t => {
    const dir = mkdtempSync(join(tmpdir(), "rattle-alloc-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = join(dir, "app.rt");
    const source = `
use alloc::vec::Vec;
use alloc::boxed::Box;
pub fn probe() -> u32 {
    let mut v = Vec::new();
    let mut i = 0u32;
    while i < 100 { v.push(i); i += 1; }
    let n = v.capacity();
    let last = v[99];
    v.clear();
    if v.capacity() != n || !v.try_reserve(usize::MAX).is_err() { return 0; }
    if v.try_push(7u32).is_err() { return 0; }
    let result = Box::new(last + v[0]);
    *result
}
`;
    function build(name, libs, options, crates) {
        const output = join(dir, name);
        const result = spawnSync(process.env.RATTLE ?? "build/rattle", [
            "build", "--unproved", "--crate-name", "app", "--output", output,
            "--library-crates", libs, ...options, "core=library/core/src/lib.rt",
            ...crates, `app=${app},core,alloc${name === "native" ? ",std" : ""}`,
        ], { encoding: "utf8" });
        assert.ifError(result.error);
        assert.equal(result.status, 0, result.stderr);
        return output;
    }
    writeFileSync(app, source + "fn main() -> u8 { probe() as u8 }\n");
    const native = build("native", "core,os,access,heap,global,alloc,std", [], [
        "os=library/os/src/lib.rt,core", "access=library/access/src/lib.rt,core,os",
        "heap=library/heap/src/lib.rt,core,access,os", "global=library/global/src/lib.rt,core",
        "alloc=library/alloc/src/lib.rt,core,global", "std=library/std/src/lib.rt,core,access,alloc,global,heap,os",
    ]);
    assert.equal(spawnSync(native).status, 106);
    writeFileSync(app, `#![targets("wasm-js")]\n${source}
use core::operations::{store, load, map_pages, unmap_pages};
pub fn create() -> usize {
    unsafe {
        let p = map_pages(65536) as *mut Vec<u32>;
        if p as usize != 0 { store(p, Vec::new()); }
        p as usize
    }
}
pub fn append(p: usize, value: u32) -> usize {
    let v = unsafe { &mut *(p as *mut Vec<u32>) };
    v.push(value);
    v.len()
}
pub fn read(p: usize, i: usize) -> u32 { unsafe { (&*(p as *mut Vec<u32>))[i] } }
pub fn clear(p: usize) -> usize {
    let v = unsafe { &mut *(p as *mut Vec<u32>) };
    v.clear();
    v.capacity()
}
pub fn release(p: usize) -> u32 {
    unsafe {
        let v = load(p as *mut Vec<u32>);
        unmap_pages(p as *mut u8, 65536);
    }
    1
}
`);
    const exports = ["probe", "create", "append", "read", "clear", "release"];
    for (const mode of ["heap", "bump"]) {
        const output = build(`${mode}.wasm`, "core,global,alloc",
            ["--target", "wasm-js", "--wasm-persistent", ...exports.flatMap(name => ["--wasm-export", name])],
            [`global=library/wasm-js/${mode}.rt,core`, "alloc=library/alloc/src/wasm.rt,core,global"]);
        const bytes = readFileSync(output);
        const { memory, probe, create, append, read, clear, release } =
            new WebAssembly.Instance(new WebAssembly.Module(bytes)).exports;
        assert.equal(memory.buffer instanceof SharedArrayBuffer, false);
        function cycle() {
            const p = create();
            assert.notEqual(p, 0);
            assert.equal(append(p, 7), 1);
            assert.equal(append(p, 9), 2);
            const first = read(p, 0);
            const capacity = clear(p);
            assert.ok(capacity >= 2);
            assert.equal(append(p, 3), 1);
            assert.equal(first * 10 + read(p, 0), 73);
            assert.equal(clear(p), capacity);
            assert.equal(release(p), 1);
        }
        cycle();
        assert.equal(probe(), 106);
        const warm = memory.buffer.byteLength;
        for (let i = 0; i < 100; i++) {
            cycle();
            assert.equal(probe(), 106);
        }
        const peak = memory.buffer.byteLength;
        if (mode === "heap") assert.equal(peak, warm);
        else assert.ok(peak > warm);
        t.diagnostic(`${mode}: ${bytes.length} bytes, ${warm / 65536} to ${peak / 65536} pages`);
    }
});
