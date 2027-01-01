// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import test from "node:test";

test("typed callbacks preserve event order across internal calls and export aliases", async t => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-import-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const source = `
fn step(x: u32) -> u32 { log(x) }
pub fn run(x: u32) -> u32 { step(step(x) ^ 7) }
`;
    const build = (...options) => spawnSync(resolve(process.env.RATTLE ?? "build/rattle"),
        ["build", "--unproved", "--crate-name", "app", "--library-crates", "core",
            ...options, "app=app.rt,core"], { cwd, encoding: "utf8" });
    writeFileSync(join(cwd, "app.rt"), source + `
struct Trace(core::cell::UnsafeCell<u32>);
unsafe impl core::marker::Sync for Trace {}
static TRACE: Trace = Trace(core::cell::UnsafeCell::new(0));
fn log(x: u32) -> u32 {
    let p = TRACE.0.get();
    unsafe { *p = *p * 100 + x; }
    x + 1
}
fn main() -> u8 {
    let n = run(41);
    if unsafe { *TRACE.0.get() } == 4145 { n as u8 } else { 0 }
}
`);
    const native = build("--output", "native", `core=${resolve("library/core/src/lib.rt")}`);
    assert.equal(native.status, 0, native.stderr);
    const expected = spawnSync(join(cwd, "native")).status;
    assert.equal(expected, 46);
    writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]
unsafe extern "C" { pub safe fn log(x: u32) -> u32; }
pub fn first(buf: &[u8]) -> u32 { log(buf[0] as u32) }
${source}`);
    const args = ["--target", "wasm-js", "--wasm-export", "run=compute", "--wasm-export", "first", "--output", "app.wasm",
        `core=${resolve("examples/zlib/wasm/core.rt")}`];
    const result = build(...args, "--wasm-import", "log=env.trace");
    assert.equal(result.status, 0, result.stderr);
    const module = new WebAssembly.Module(readFileSync(join(cwd, "app.wasm")));
    assert.deepEqual(WebAssembly.Module.imports(module), [{ module: "env", name: "trace", kind: "function" }]);
    const events = [];
    const instance = new WebAssembly.Instance(module, { env: { trace(x) { events.push(x); return x + 1; } } });
    assert.equal(instance.exports.compute(41), expected);
    assert.deepEqual(events, [41, 45]);
    const { linkHost } = await import("../../library/wasm-js/imports.mjs");
    const link = (call, budget) => linkHost(module, {
        env: { trace: { parameters: ["i32"], result: "i32", call } },
    }, budget);
    assert.throws(() => linkHost(module, {}), /env.trace/);
    assert.throws(() => linkHost(module, {
        env: { trace: { parameters: ["i64"], result: "i32", call() {} } },
    }), /signature/);
    const broken = link(() => { throw new Error("offline"); });
    assert.throws(() => broken("compute", 1), /offline/);
    assert.throws(() => broken("compute", 1), /discarded/);
    const recursive = link(() => recursive("compute", 1));
    assert.throws(() => recursive("compute", 1), /re-entry/);
    assert.throws(() => link(x => x, 1)("compute", 1), /budget/);
    assert.equal(link(x => x + 1)("compute", 41), expected);
    assert.equal(link(x => x)("compute", -1), -8);
    assert.equal(link(x => x + 1)("first", 16 * 1024 * 1024, 1), 1);
    assert.throws(() => link(() => assert.fail())("first", -1, 2), WebAssembly.RuntimeError);
    assert.throws(() => link(async x => x)("compute", 4), /i32/);
    const checked = build(...args, "--wasm-import", "log=env.trace", "--wasm-check", "codec");
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /without --wasm-check/);
});
