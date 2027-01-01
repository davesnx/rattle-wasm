// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

const source = `
use alloc::vec::Vec;
use core::operations::{store, load, map_pages, unmap_pages};
pub fn create() -> usize {
    unsafe {
        let p = map_pages(65536) as *mut Vec<u32>;
        if p as usize != 0 { store(p, Vec::new()); }
        p as usize
    }
}
pub fn append(p: usize, value: u32) -> u32 {
    let v = unsafe { &mut *(p as *mut Vec<u32>) };
    v.push(value);
    v.len() as u32
}
pub fn refuse(p: usize) -> u32 {
    let v = unsafe { &mut *(p as *mut Vec<u32>) };
    if v.try_reserve(usize::MAX).is_err() { 1 } else { 0 }
}
pub fn read(p: usize, i: u32) -> u32 { unsafe { (&*(p as *mut Vec<u32>))[i as usize] } }
pub fn clear(p: usize) -> u32 {
    let v = unsafe { &mut *(p as *mut Vec<u32>) };
    v.clear();
    v.len() as u32
}
pub fn release(p: usize, first: u32) -> u32 {
    let checksum = first * 10 + read(p, 0);
    unsafe {
        let v = load(p as *mut Vec<u32>);
        unmap_pages(p as *mut u8, 65536);
    }
    report(checksum)
}
`;

test("stateful Vec reports the native checksum on both reusable heaps", t => {
    const dir = mkdtempSync(join(tmpdir(), "rattle-stateful-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const app = join(dir, "app.rt");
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
    writeFileSync(app, source + `
fn report(x: u32) -> u32 { x }
fn main() -> u8 {
    let mut i = 0u32;
    while i < 10000 {
        let p = create();
        if p == 0 || append(p, 7) != 1 || append(p, 9) != 2 { return 1; }
        let first = read(p, 0);
        if clear(p) != 0 || refuse(p) != 1 || append(p, 3) != 1 { return 2; }
        if release(p, first) != 73 { return 3; }
        i += 1;
    }
    73
}
`);
    const native = build("native", "core,os,access,heap,global,alloc,std", [], [
        "os=library/os/src/lib.rt,core", "access=library/access/src/lib.rt,core,os",
        "heap=library/heap/src/lib.rt,core,access,os", "global=library/global/src/lib.rt,core",
        "alloc=library/alloc/src/lib.rt,core,global", "std=library/std/src/lib.rt,core,access,alloc,global,heap,os",
    ]);
    const expected = spawnSync(native).status;
    assert.equal(expected, 73);
    writeFileSync(app, `#![targets("wasm-js", "wasm64")]
unsafe extern "C" { pub safe fn report(x: u32) -> u32; }
${source}`);
    const names = ["create", "append", "read", "clear", "refuse", "release"];
    for (const target of ["wasm64", "wasm-js"]) {
        const output = build(target, "core,global,alloc",
            ["--target", target, "--wasm-persistent", "--wasm-import", "report=env.report",
                ...names.flatMap(name => ["--wasm-export", name])],
            ["global=library/wasm-js/heap.rt,core", "alloc=library/alloc/src/wasm.rt,core,global"]);
        const bytes = readFileSync(output);
        const module = new WebAssembly.Module(bytes);
        const events = [];
        const fresh = () => new WebAssembly.Instance(module, {
            env: { report(value) { events.push(value); return value; } },
        }).exports;
        const api = fresh();
        const other = fresh();
        const p = other.create();
        assert.equal(other.append(p, 42), 1);
        function cycle() {
            const ptr = api.create();
            assert.ok(ptr > 0);
            assert.equal(api.append(ptr, 7), 1);
            assert.equal(api.append(ptr, 9), 2);
            const first = api.read(ptr, 0);
            assert.equal(api.clear(ptr), 0);
            assert.equal(api.refuse(ptr), 1);
            assert.equal(api.append(ptr, 3), 1);
            assert.equal(api.release(ptr, first), expected);
        }
        cycle();
        const warm = api.memory.buffer.byteLength;
        for (let i = 0; i < 10000; i++) cycle();
        assert.equal(api.memory.buffer.byteLength, warm);
        assert.deepEqual(events, Array(10001).fill(expected));
        assert.equal(other.read(p, 0), 42);
        assert.throws(() => other.read(p, 1), WebAssembly.RuntimeError);
        const replacement = fresh();
        const q = replacement.create();
        assert.equal(replacement.append(q, 11), 1);
        assert.equal(replacement.read(q, 0), 11);
        t.diagnostic(`${target}: ${bytes.length} bytes, ${warm / 65536} pages, ${events.length} reports`);
    }
});
