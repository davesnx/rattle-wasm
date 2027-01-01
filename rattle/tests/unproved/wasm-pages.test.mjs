// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("persistent mappings split, coalesce and clear dirty pages across calls", t => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-pages-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const core = readFileSync("examples/zlib/wasm/core.rt", "utf8");
    writeFileSync(join(cwd, "core.rt"), core.replace("unsafe fn map_pages", "pub unsafe fn map_pages") + `
#[intrinsic = "unmap_pages"]
pub unsafe fn unmap_pages(start: *mut u8, size: usize);
#[intrinsic = "remap_pages"]
pub unsafe fn remap_pages(start: *mut u8, size: usize, new_size: usize) -> *mut u8;
`);
    writeFileSync(join(cwd, "app.rt"), `
#![targets("wasm-js")]
pub fn map(n: usize) -> usize { unsafe { core::map_pages(n) as usize } }
pub fn free(p: usize, n: usize) -> u32 {
    unsafe { core::unmap_pages(p as *mut u8, n); }
    1
}
pub fn resize(p: usize, n: usize, m: usize) -> usize {
    unsafe { core::remap_pages(p as *mut u8, n, m) as usize }
}
`);
    const args = ["build", "--unproved", "--target", "wasm-js", "--wasm-persistent",
        "--wasm-export", "map", "--wasm-export", "free", "--wasm-export", "resize",
        "--crate-name", "app", "--library-crates", "core", "--output", "app.wasm",
        "core=core.rt", "app=app.rt,core"];
    const build = options => spawnSync(resolve(process.env.RATTLE ?? "build/rattle"), options, { cwd, encoding: "utf8" });
    const checked = build([...args, "--wasm-check", "codec"]);
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /--wasm-persistent.*without --wasm-check/);
    const result = build(args);
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const module = new WebAssembly.Module(readFileSync(join(cwd, "app.wasm")));
    const { map, free, resize, memory } = new WebAssembly.Instance(module).exports;
    const page = 65536;
    const a = map(page);
    assert.ok(a > 0 && a % page === 0);
    assert.equal(map(page), a + page);
    const live = map(1);
    assert.equal(live, a + 2 * page);
    const peak = memory.buffer.byteLength;
    new Uint8Array(memory.buffer).fill(73, a, live + 1);
    assert.equal(resize(live, 1, page), 0);
    free(a, page);
    free(a + page, page);
    assert.equal(map(0), 0);
    assert.equal(map(0xffffffff), 0);
    assert.equal(map(512 * 1024 * 1024), 0);
    assert.equal(map((512 - 80) * 1024 * 1024), 0);
    assert.equal(map(2 * page), a);
    assert.deepEqual(new Uint8Array(memory.buffer, a, 2 * page), new Uint8Array(2 * page));
    free(a, 2 * page);
    for (let i = 0; i < 100; i++) {
        assert.equal(map(1), a);
        assert.equal(map(page), a + page);
        free(a + page, page);
        free(a, 1);
    }
    assert.equal(memory.buffer.byteLength, peak);
    assert.equal(new Uint8Array(memory.buffer)[live], 73);
    assert.throws(() => free(live, page), WebAssembly.RuntimeError);
    const fresh = new WebAssembly.Instance(module).exports;
    assert.equal(fresh.map(1), a);
    fresh.free(a, 1);
    assert.throws(() => fresh.free(a, 1), WebAssembly.RuntimeError);
    const split = new WebAssembly.Instance(module).exports;
    const base = split.map(2 * page);
    assert.throws(() => split.free(base + page, page), WebAssembly.RuntimeError);
    t.diagnostic(`${process.version}, ${readFileSync(join(cwd, "app.wasm")).length} bytes, ${peak / page} peak pages`);
});
