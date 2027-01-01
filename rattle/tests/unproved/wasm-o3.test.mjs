// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { deflateSync, inflateSync } from "node:zlib";
import { build, rattle } from "../../examples/zlib/wasm/build.mjs";

const HOST = 16 << 20;
const app = ["app=tests/unproved/wasm-o3.rt,core,std"];

function folder(t) {
    const dir = mkdtempSync(join(tmpdir(), "rattle-wasm-o3-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    return dir;
}

function built(result) {
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
}

test("a program prints as Wasm what its native build prints", t => {
    const dir = folder(t), native = join(dir, "native"), output = join(dir, "app.wasm");
    built(rattle(native, "app", [], app));
    const narrow = ["byte", "short", "signed_byte", "signed_short", "half"];
    built(rattle(output, "app", ["run", "divide", "before", "kinds", ...narrow], app));
    const module = new WebAssembly.Module(readFileSync(output));
    assert.deepEqual(WebAssembly.Module.imports(module), [{ module: "linux", name: "write", kind: "function" }]);
    const chunks = [];
    const start = () => {
        const { exports } = new WebAssembly.Instance(module, { linux: { write(fd, at, size) {
            assert.equal(fd, 1n);
            chunks.push(Buffer.from(exports.memory.buffer, Number(at), Number(size)).toString("latin1"));
            return size;
        } } });
        return exports;
    };
    const exports = start();
    exports.run(3000);
    const text = Buffer.from(chunks.join(""), "latin1").toString();
    const run = spawnSync(native, { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.match(run.stdout, / Some\(7\) None\n/);
    assert.equal(text, run.stdout);

    const pages = exports.memory.buffer.byteLength;
    for (let i = 0; i < 200; i++) exports.run(500);
    assert.equal(exports.memory.buffer.byteLength, pages);

    assert.equal(exports.kinds(255, -3, 1, -5n), -1279n);
    assert.equal(exports.byte(200, 100), 44);
    assert.equal(exports.short(1000, 1000), 16960);
    assert.equal(exports.signed_byte(253), -2);
    assert.equal(exports.signed_short(65533), -2);
    assert.equal(exports.half(-4), -2);
    assert.equal(exports.divide(7, 2), 3);
    assert.throws(() => exports.divide(7, 0), WebAssembly.RuntimeError);
    const other = start();
    assert.equal(other.divide(-1, 1) >>> 0, 0xffffffff);
    assert.equal(other.before(1), 0);
    assert.throws(() => other.before(0), WebAssembly.RuntimeError);
    const [at, size] = new Uint32Array(other.memory.buffer, 0, 2);
    assert.equal(Buffer.from(other.memory.buffer, at, size).toString(), "panicked: nothing is before 0\n");
});

test("the proved codec works in both directions with zlib", t => {
    const output = join(folder(t), "codec.wasm");
    built(build(output));
    const { exports } = new WebAssembly.Instance(new WebAssembly.Module(readFileSync(output)));
    const view = (at, size) => new Uint8Array(exports.memory.buffer, at, size);
    const words = Buffer.from(Array.from({ length: 30000 }, (_, i) => ["the ", "quick ", "brown ", "fox "][(i * i) % 7 % 4]).join(""));
    const noise = Buffer.alloc(70000);
    for (let i = 0, x = 1; i < noise.length; i++) noise[i] = (x = Math.imul(x, 48271) >>> 0) >>> 24;
    for (const input of [Buffer.alloc(0), Buffer.from("a"), Buffer.alloc(100000), words, noise, Buffer.concat([words, noise])]) {
        const room = exports.compress_bound(input.length), from = HOST, to = HOST + (8 << 20), back = HOST + (16 << 20);
        for (let level = 0; level <= 10; level++) {
            view(from, input.length).set(input);
            const size = exports.compress_level(from, input.length, to, room, level);
            const stream = Buffer.from(view(to, size));
            assert.deepEqual(inflateSync(stream), input);
            assert.equal(exports.decompress(to, size, back, input.length), input.length);
            assert.deepEqual(Buffer.from(view(back, input.length)), input);
            const other = deflateSync(input, { level: Math.min(level, 9) });
            view(to, other.length).set(other);
            assert.equal(exports.decompress(to, other.length, back, input.length), input.length);
            assert.deepEqual(Buffer.from(view(back, input.length)), input);
        }
        assert.equal(exports.compress_level(from, input.length, to, room - 1, 6), -1);
        const stream = deflateSync(input);
        view(to, stream.length).set(stream);
        if (input.length > 0) assert.equal(exports.decompress(to, stream.length, back, input.length - 1), -1);
        view(to, stream.length)[stream.length - 1] ^= 1;
        assert.equal(exports.decompress(to, stream.length, back, input.length), -2);
        assert.equal(exports.decompress(to, 1, back, input.length), -2);
    }
    assert.ok(exports.memory.buffer.byteLength <= 92 << 20);
});

test("what has no Wasm is refused by name", t => {
    const output = join(folder(t), "app.wasm");
    const refused = (exports, message) => {
        const result = rattle(output, "app", exports, app);
        assert.equal(result.status, 1);
        assert.match(result.stderr, message);
        assert.throws(() => readFileSync(output), { code: "ENOENT" });
    };
    refused(["opened"], /`app::made` has no code \(lowering declines it: Generic\)/);
    refused(["threads"], /the program starts a thread/);
    refused(["missing"], /`missing` has no body/);
    refused(["run", "run"], /duplicate Wasm export or empty alias `run`/);
    refused(["memory"], /`memory` conflicts with linear memory/);
    refused(["call"], /`call` is generic/);
    refused(["pair"], /`pair` takes something that a host can't pass/);
});
