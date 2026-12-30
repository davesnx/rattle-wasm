// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { bindObjects } from "../library/wasm-gc/objects.mjs";

const budgets = { median: 1.25, p95: 1.5, bytes: 1.10, startup: 2, startupSlackMs: 1,
    controlMedian: 10, controlP95: 15 };

function sized(data) {
    assert(data.length < 16384);
    return data.length < 128 ? [data.length, ...data]
        : [128 | (data.length & 127), data.length >> 7, ...data];
}

function linearEditor() {
    const names = ["object_create", "object_read", "object_edit", "object_release", "memory"];
    const owner = [0x20, 0], value = [0x20, 1];
    const left = [0x28, 2, 0], right = [0x28, 2, 4];
    const setLeft = [0x36, 2, 0], setRight = [0x36, 2, 4];
    const free = [0x23, 0], setFree = [0x24, 0], bump = [0x23, 1], setBump = [0x24, 1];
    const recycle = [...owner, ...free, ...setLeft, ...owner, ...setFree];
    const bodies = [
        [1, 1, 0x7f, ...owner, 0x21, 1,
            ...free, 0x04, 0x40,
            ...free, 0x21, 0, ...owner, ...left, ...setFree,
            0x05, ...bump, 0x21, 0, ...bump, 0x41, 8, 0x6a, ...setBump, 0x0b,
            ...owner, 0x41, 10, ...setLeft, ...owner, ...value, ...setRight, ...owner],
        [0, ...owner, ...owner, ...right],
        [0, ...owner, ...value, ...setRight,
            ...value, 0x41, 0xe3, 0, 0x46, 0x04, 0x40, ...recycle, 0x00, 0x0b, ...owner],
        [0, ...owner, ...right, ...owner, ...left, 0x73, ...recycle],
    ];
    return Buffer.from([0, 97, 115, 109, 1, 0, 0, 0,
        1, ...sized([3, 0x60, 1, 127, 1, 127, 0x60, 1, 127, 2, 127, 127, 0x60, 2, 127, 127, 1, 127]),
        3, ...sized([4, 0, 1, 2, 0]),
        5, ...sized([1, 1, 1, 1]),
        6, ...sized([2, 127, 1, 0x41, 0, 0x0b, 127, 1, 0x41, 8, 0x0b]),
        7, ...sized([names.length, ...names.flatMap((name, i) =>
            [...sized(Buffer.from(name)), ...(name === "memory" ? [2, 0] : [0, i])])]),
        10, ...sized([bodies.length, ...bodies.flatMap(body => sized([...body, 0x0b]))]),
    ]);
}

function loopEditor(binary, ownerType) {
    const module = new WebAssembly.Module(binary);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    const names = WebAssembly.Module.exports(module).filter(e => e.kind === "function").map(e => e.name);
    const edit = names.indexOf("object_edit"), read = names.indexOf("object_read");
    const batch = names.indexOf("object_batch");
    assert(edit >= 0 && read >= 0);
    const body = [
        0, 0x20, 2, 0x04, 0x40,
        0x03, 0x40,
        0x20, 0, 0x20, 1, 0x41, 33, 0x6c, 0x20, 2, 0x6a, 0x41, 0x80, 1, 0x72,
        0x10, edit, 0x10, read, 0x21, 1, 0x21, 0,
        0x20, 2, 0x41, 1, 0x6b, 0x22, 2, 0x0d, 0, 0x0b,
        0x0b, 0x20, 0, 0x10, read, 0x0b,
    ];
    const out = [...binary.subarray(0, 8)];
    let type, index;
    for (let pos = 8; pos < binary.length;) {
        const id = binary[pos++];
        let size = binary[pos++];
        if (size & 128) size = (size & 127) + 128 * binary[pos++];
        assert(size < 16384 && pos + size <= binary.length);
        const section = [...binary.subarray(pos, pos + size)];
        pos += size;
        if (batch >= 0) {
            if (id === 7) {
                for (const i of [edit, read, batch]) {
                    assert(Buffer.from(section).includes(Buffer.from([...sized(Buffer.from(names[i])), 0, i])));
                }
            }
            if (id === 10) {
                assert(batch < section[0] && section[0] < 128);
                let start = 1;
                for (let i = 0; i <= batch; i++) {
                    let end = start;
                    let length = section[end++];
                    if (length & 128) length = (length & 127) + 128 * section[end++];
                    end += length;
                    assert(length < 16384 && end <= section.length && section[end - 1] === 0x0b);
                    if (i === batch) section.splice(start, end - start, ...sized(body));
                    start = end;
                }
            }
        } else if ([1, 3, 7, 10].includes(id)) {
            const count = section[0]++;
            assert(count < 127);
            if (id === 1) {
                type = count;
                section.push(0x60, 3, ownerType, 127, 127, 2, ownerType, 127);
            } else if (id === 3) {
                index = count;
                section.push(type);
            } else if (id === 7) {
                for (const [i, name] of names.entries()) {
                    assert(Buffer.from(section).includes(Buffer.from([...sized(Buffer.from(name)), 0, i])));
                }
                section.push(...sized(Buffer.from("object_batch")), 0, index);
            } else {
                assert.equal(count, index);
                section.push(...sized(body));
            }
        }
        out.push(id, ...sized(section));
    }
    return Buffer.from(out);
}

function measure(bytes, objects, buffers, bindObjects, bindBuffers, reverse) {
    function check(ok, message) {
        if (!ok) throw new Error(message);
    }
    const now = () => performance.now();
    const tick = now();
    let elapsed = 0;
    while (!elapsed) elapsed = now() - tick;
    const samples = {};
    function instance(name) {
        return new WebAssembly.Instance(new WebAssembly.Module(bytes[name])).exports;
    }
    const startupMs = {};
    const linearBytes = {};
    const exports = {};
    const order = ["linear", "mixed", "tree", "scalar", "objects", "slots", "loopObjects", "loopSlots"];
    if (reverse) order.reverse();
    for (const name of order) {
        const start = now();
        const wasm = exports[name] = instance(name);
        startupMs[name] = now() - start;
        linearBytes[name] = wasm.memory?.buffer.byteLength ?? 0;
    }
    const { tree, scalar, mixed, linear } = exports;
    check(!tree.memory && !exports.objects.memory, "unexpected linear memory");
    check(tree.tree(41) === 44 && scalar.tree(41) === 44, "tree");
    for (const n of [4294967293, 4294967295]) {
        try {
            tree.tree(n);
            throw new Error("missing overflow");
        } catch (e) {
            if (!(e instanceof WebAssembly.RuntimeError)) throw e;
        }
    }
    check(tree.tree(0) === 3, "recovery");
    const module = new WebAssembly.Module(bytes.objects);
    const handles = objects(module).join();
    check(handles === "3,16,42,26,4294967295,4294967285", handles);
    const slots = new WebAssembly.Module(bytes.slots);
    check(objects(slots).join() === handles, "linear owner trace");
    function editor(binary) {
        const api = bindObjects(binary);
        const handle = api.create(17);
        const copy = api.create(api.read(handle));
        api.edit(handle, 23);
        check(api.read(copy) === 17 && api.release(copy) === 27, "copy isolation");
        return {
            edit(i) {
                api.edit(handle, i + 100);
                return api.read(handle);
            },
            cycle(i) {
                const h = api.create(i);
                api.edit(h, i + 100);
                return api.read(h) + api.release(h);
            },
            release() { return api.release(handle); },
        };
    }
    const control = editor(slots), managed = editor(module);
    function pair(name, control, managed, count, managedRepeats = 1) {
        function batch(fn, size, repeats) {
            let sum = 0;
            const start = now();
            for (let j = 0; j < repeats; j++) {
                for (let i = 0; i < size; i++) sum = (sum + fn(i)) | 0;
            }
            return { ms: now() - start, sum };
        }
        const rows = [];
        for (let i = -3; i < 11; i++) {
            const swapped = Boolean(i % 2) !== reverse;
            const [x, y] = swapped
                ? [batch(managed, count, managedRepeats), batch(control, count, 1)].reverse()
                : [batch(control, count, 1), batch(managed, count, managedRepeats)];
            check(Math.imul(x.sum, managedRepeats) === y.sum, `${name} checksum`);
            if (i < 0) {
                if (Math.min(x.ms, y.ms) < 8 && i < -1) count *= 4;
            } else {
                rows.push([x.ms, y.ms]);
            }
        }
        samples[name] = { count, managedRepeats, rows };
    }
    const bound = bindObjects(module);
    const handle = bound.create(0);
    const raw = exports.objects;
    let owner = raw.object_create(0);
    pair("tree", i => scalar.tree(i), i => tree.tree(i), 100000);
    pair("objects", i => {
        owner = raw.object_edit(owner, i + 100);
        const result = raw.object_read(owner);
        owner = result[0];
        return result[1];
    }, i => {
        bound.edit(handle, i + 100);
        return bound.read(handle);
    }, 10000);
    check(bound.release(handle) === raw.object_release(owner), "release");
    pair("edit", control.edit, managed.edit, 10000);
    pair("cycle", control.cycle, managed.cycle, 10000);
    check(control.release() === managed.release(), "persistent owner after slot reuse");
    function direct(wasm) {
        let owner = wasm.object_create(17);
        return {
            edit(i) {
                owner = wasm.object_edit(owner, i + 100);
                const result = wasm.object_read(owner);
                owner = result[0];
                return result[1];
            },
            cycle(i) {
                const edited = wasm.object_edit(wasm.object_create(i), i + 100);
                const result = wasm.object_read(edited);
                return result[1] + wasm.object_release(result[0]);
            },
            release() { return wasm.object_release(owner); },
        };
    }
    const directControl = direct(exports.slots), directManaged = direct(exports.objects);
    pair("directEdit", directControl.edit, directManaged.edit, 100000);
    pair("directCycle", directControl.cycle, directManaged.cycle, 100000);
    check(directControl.release() === directManaged.release(), "direct owner after slot reuse");
    function repeated(wasm) {
        let owner = wasm.object_create(17);
        function inside(seed) {
            const result = wasm.object_batch(owner, seed, 1024);
            owner = result[0];
            return result[1];
        }
        function outside(value) {
            for (let n = 1024; n; n--) {
                owner = wasm.object_edit(owner, (value * 33 + n) | 128);
                const result = wasm.object_read(owner);
                owner = result[0];
                value = result[1];
            }
            return value;
        }
        for (const seed of [0, 99, -1, 0x7fffffff]) {
            let expected = seed;
            for (let n = 1024; n; n--) expected = (Math.imul(expected, 33) + n) | 128;
            const original = owner;
            check(inside(seed) === expected && wasm.object_read(owner)[1] === expected, "Wasm loop");
            check(outside(seed) === expected && owner === original, "JS loop");
        }
        return { inside, outside, release: () => wasm.object_release(owner) };
    }
    const slotLoop = repeated(exports.loopSlots), objectLoop = repeated(exports.loopObjects);
    for (const mode of ["inside", "outside"]) {
        pair(mode, slotLoop[mode], objectLoop[mode], 512);
        samples[mode].editsPerCall = 1024;
    }
    check(slotLoop.release() === objectLoop.release(), "loop final state");
    const batchModule = new WebAssembly.Module(bytes.batch);
    check(objects(batchModule).join() === handles, "batch owner trace");
    const linearBatch = new WebAssembly.Module(bytes.loopSlots);
    check(objects(linearBatch).join() === handles, "linear batch owner trace");
    const manualBatch = new WebAssembly.Module(bytes.loopObjects);
    check(objects(manualBatch).join() === handles, "manual managed batch owner trace");
    const manual = bindObjects(manualBatch);
    const api = bindObjects(batchModule), slotApi = bindObjects(linearBatch);
    const single = api.create(17), batched = api.create(17);
    const managedTree = api.create(17), slotTree = slotApi.create(17), manualTree = manual.create(17);
    const sizes = [1, 2, 3, 4, 8, 16, 64, 256, 1024];
    for (const size of reverse ? sizes.reverse() : sizes) {
        const comparisons = [
            ["storage", slotApi, slotTree, api, managedTree],
            ["codegen", manual, manualTree, api, managedTree],
            ["manual", slotApi, slotTree, manual, manualTree],
        ];
        for (const [key, a, first, b, second] of reverse ? comparisons.reverse() : comparisons) {
            const name = `${key}${size}`;
            pair(name, seed => a.batch(first, seed, size),
                seed => b.batch(second, seed, size), Math.min(32768, Math.ceil(524288 / size)));
            samples[name].editsPerCall = size;
            check(a.read(first) === b.read(second), `${name} retained state`);
        }
        if (size <= 8 || size === 1024) {
            const key = size === 1024 ? "batch" : `batch${size}`;
            pair(key, seed => {
                let value = seed;
                for (let n = size; n; n--) {
                    api.edit(single, ((value * 33 + n) | 128) >>> 0);
                    value = api.read(single);
                }
                return value;
            }, seed => api.batch(batched, seed, size), Math.ceil(32768 / size), Math.min(size, 16));
            samples[key].editsPerCall = size;
            check(api.read(single) === api.read(batched), `${key} retained state`);
        }
    }
    const final = api.batch(managedTree, 7, 3);
    check(manual.batch(manualTree, 7, 3) === final && slotApi.batch(slotTree, 7, 3) === final,
        "batch final edit");
    const released = api.release(managedTree);
    check(slotApi.release(slotTree) === released && manual.release(manualTree) === released,
        "storage batch release");
    check(api.release(single) === api.release(batched), "batched final state");
    const start = 16777216;
    const packed = start + bytes.input.length;
    const decoded = packed + bytes.input.length + 128;
    function resident(wasm) {
        const missing = decoded + bytes.input.length - wasm.memory.buffer.byteLength;
        if (missing > 0) wasm.memory.grow(Math.ceil(missing / 65536));
        new Uint8Array(wasm.memory.buffer).set(bytes.input, start);
        const encode = () => wasm.compress_level(start, bytes.input.length, packed, decoded - packed, 6);
        const size = encode();
        const decode = () => wasm.decompress(packed, size, decoded, bytes.input.length);
        check(size > 0 && decode() === bytes.input.length, "resident length");
        const memory = new Uint8Array(wasm.memory.buffer);
        check(bytes.input.every((v, i) => memory[decoded + i] === v), "resident bytes");
        return { encode, decode, packed: memory.slice(packed, packed + size) };
    }
    const a = resident(linear), b = resident(mixed);
    check(a.packed.length === b.packed.length && a.packed.every((v, i) => v === b.packed[i]), "codec mismatch");
    pair("encode", a.encode, b.encode, 8);
    pair("decode", a.decode, b.decode, 32);
    const residentBytes = [linear, mixed].map(w => w.memory.buffer.byteLength);
    const codec = buffers(bytes.mixed);
    check(codec === "utf8,copy-back,conflicts,recovery,zlib,tree", codec);
    return { startupMs, observedTickMs: elapsed, linearBytes, residentBytes, samples, handles, codec, tree: tree.tree(41),
        packedBytes: a.packed.length, copiesPerTimedCall: 0 };
}

async function browser(executable, args, page) {
    const route = `/${randomUUID()}`;
    let child, timer;
    const server = createServer();
    try {
        return await new Promise((resolve, reject) => {
            server.on("error", reject);
            server.on("request", async (req, res) => {
                if (req.url !== route) return res.writeHead(404).end();
                if (req.method === "GET") return res.writeHead(200, { "Content-Type": "text/html" }).end(page);
                try {
                    let body = "";
                    for await (const chunk of req) body += chunk;
                    res.end();
                    resolve(JSON.parse(body));
                } catch (e) { reject(e); }
            });
            server.listen(0, "127.0.0.1", () => {
                const url = `http://127.0.0.1:${server.address().port}${route}`;
                child = spawn(executable, [...args, url], { detached: true, stdio: "ignore" });
                child.on("error", reject);
                child.on("exit", code => reject(new Error(`${executable} exited ${code}`)));
                timer = setTimeout(() => reject(new Error(`${executable} timed out`)), 120000);
            });
        });
    } finally {
        clearTimeout(timer);
        server.close();
        server.closeAllConnections();
        if (child?.pid && child.exitCode === null) process.kill(-child.pid, "SIGTERM");
    }
}

function summarize(result) {
    const ratios = {};
    for (const [name, { rows, count, managedRepeats, editsPerCall = 1 }] of Object.entries(result.samples)) {
        const [control, gc] = [0, 1].map(i =>
            rows.map(row => row[i] / (i ? managedRepeats : 1)).sort((a, b) => a - b));
        assert.equal(rows.length, 11);
        assert(control[5] > 0 && gc[5] > 0);
        const median = gc[5] / control[5], p95 = gc[10] / control[10];
        const diagnostic = name === "tree" || name === "objects";
        const operations = count * editsPerCall;
        ratios[name] = { median, p95, medianNs: [control[5], gc[5]].map(ms => ms * 1e6 / operations),
            p95Ns: [control[10], gc[10]].map(ms => ms * 1e6 / operations),
            withinBudget: median <= (diagnostic ? budgets.controlMedian : budgets.median) &&
                p95 <= (diagnostic ? budgets.controlP95 : budgets.p95) };
    }
    return ratios;
}

export async function qualify(t, fixtures, objects, buffers) {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-engines-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const { objectDiagnostic, ...bytes } = fixtures;
    bytes.slots = linearEditor();
    bytes.loopObjects = loopEditor(bytes.batch, 0x6d);
    assert(!bytes.loopObjects.equals(bytes.batch));
    bytes.loopSlots = loopEditor(bytes.slots, 0x7f);
    function build(target, source) {
        writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]\n${source}`);
        return spawnSync(resolve(process.env.RATTLE ?? "build/rattle"), ["build", "--unproved",
            "--target", target, "--crate-name", "app", "--library-crates", "core", "--wasm-export",
            "tree", "--output", "out.wasm", `core=${resolve("examples/zlib/wasm/core.rt")}`, "app=app.rt,core"],
        { cwd, encoding: "utf8" });
    }
    const tree = readFileSync("tests/wasm-gc-tree.rt", "utf8");
    const linear = build("wasm-js", tree);
    assert.equal(linear.status, 1);
    assert.match(linear.stderr, /unsupported stack storage/);
    for (const [key, target, source] of [["tree", "wasm-gc", tree],
        ["scalar", "wasm-js", "pub fn tree(n: u32) -> u32 { n + 1 + 2 }"]]) {
        const result = build(target, source);
        assert.equal(result.status, 0, result.stderr);
        bytes[key] = readFileSync(join(cwd, "out.wasm"));
    }
    const input = Buffer.from("Rattle café 東京 🦀 ".repeat(2048)).subarray(0, 32768);
    const report = { budgets, unsupported: { tree: linear.stderr.trim(), objects: objectDiagnostic },
        controls: { tree: "scalar wasm-js n + 1 + 2", objects: "direct object_edit + object_read",
            edit: "bound linear Wasm, persistent eight-byte tree, edit + read",
            cycle: "bound linear Wasm, create + edit + read + release, recycled slots in one page",
            directEdit: "direct linear Wasm exports, persistent edit + read",
            directCycle: "direct linear Wasm exports, create + edit + read + release",
            inside: "1024 dependent edit/read pairs per Wasm call, ns per pair",
            outside: "same recurrence in JS calling edit and read each iteration, ns per pair",
            batch: "bound JS edit/read vs bound Rattle object_batch, 1024 pairs, ns per pair",
            batchN: "same comparison with N pairs per batch",
            storageN: "bound linear object_batch vs bound Rattle object_batch, N pairs, ns per pair",
            codegenN: "same managed module with manual vs compiled object_batch body, N pairs, ns per pair",
            manualN: "same manual batch loop over linear vs managed trees, N pairs, ns per pair",
            encode: "resident wasm-js level 6", decode: "resident wasm-js level 6 stream" },
        artifacts: {}, engines: {}, columns: ["controlMs", "managedMs"], gcHeapBytes: "unavailable",
        promotion: "hold: fixture-specific proof; linear editor is hand-encoded, not wasm-js lowering" };
    const encoded = {};
    for (const [name, data] of Object.entries({ ...bytes, input })) {
        report.artifacts[name] = { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
        encoded[name] = data.toString("base64");
    }
    const bindings = readFileSync("library/wasm-gc/buffers.mjs", "base64");
    for (const file of ["objects.mjs", "buffers.mjs"]) {
        const data = readFileSync(`library/wasm-gc/${file}`);
        report.artifacts[file] = { bytes: data.length, sha256: createHash("sha256").update(data).digest("hex") };
    }
    report.codecSizeRatio = bytes.mixed.length / bytes.linear.length;
    report.sizeWithinBudget = report.codecSizeRatio <= budgets.bytes;
    report.editorSizeRatio = bytes.objects.length / bytes.slots.length;
    report.editorSizeWithinBudget = report.editorSizeRatio <= budgets.bytes;
    const script = reverse => `
            const {bindBuffers} = await import("data:text/javascript;base64,${bindings}");
            const bytes = Object.fromEntries(Object.entries(${JSON.stringify(encoded)}).map(([k,v]) =>
                [k, Uint8Array.from(atob(v), c => c.charCodeAt(0))]));
            const bindObjects = ${bindObjects};
            const result = (${measure})(bytes, ${objects}, ${buffers}, bindObjects, bindBuffers, ${reverse});`;
    const page = reverse => `<meta charset="utf-8"><script type="module">
        try {
            ${script(reverse)}
            await fetch(location.href, {method:"POST",body:JSON.stringify({...result,ua:navigator.userAgent})});
        } catch (e) {
            await fetch(location.href, {method:"POST",body:JSON.stringify({error:String(e),stack:e.stack})});
        }
    </script>`;
    function node(reverse) {
        const child = spawnSync(process.execPath, ["--input-type=module"], {
            encoding: "utf8", input: `${script(reverse)}\nconsole.log(JSON.stringify(result));`, timeout: 120000,
        });
        assert.ifError(child.error);
        assert.equal(child.status, 0, child.stderr);
        return JSON.parse(child.stdout);
    }
    const save = () => writeFileSync(process.env.WASM_GC_REPORT, JSON.stringify(report, null, 2) + "\n");
    for (const [name, executable] of Object.entries({ node: process.execPath,
        chromium: process.env.CHROMIUM ?? "chromium", firefox: process.env.FIREFOX ?? "firefox",
        webkit: process.env.WEBKIT ?? "MiniBrowser" })) {
        const version = spawnSync(executable, ["--version"], { encoding: "utf8" });
        const engine = report.engines[name] = { version: version.stdout?.trim(), runs: [] };
        try {
            assert.ifError(version.error);
            assert(engine.version && version.status === 0, version.stderr);
            for (let run = 0; run < 2; run++) {
                const profile = join(cwd, name + run);
                mkdirSync(profile);
                const args = { chromium: ["--headless", `--user-data-dir=${profile}`],
                    firefox: ["--headless", "--no-remote", "--profile", profile], webkit: ["--private"] };
                const result = name === "node" ? node(run === 1)
                    : await browser(executable, args[name], page(run === 1));
                if (result.error) throw new Error(`${result.error}\n${result.stack}`);
                result.ratios = summarize(result);
                result.memoryWithinBudget = result.residentBytes[1] <= result.residentBytes[0] &&
                    result.linearBytes.mixed <= result.linearBytes.linear;
                engine.runs.push(result);
                const ratios = Object.entries(result.ratios).map(([name, { median, p95 }]) =>
                    `${name} ${median.toFixed(2)}/${p95.toFixed(2)}`);
                t.diagnostic(`${engine.version} run ${run + 1}, median/p95 ratios: ${ratios.join(", ")}`);
            }
            engine.smallestWinningBatch = Object.keys(engine.runs[0].samples)
                .filter(key => key.startsWith("batch") && engine.runs.every(run => run.ratios[key].median < 1))
                .map(key => engine.runs[0].samples[key].editsPerCall).sort((a, b) => a - b)[0] ?? null;
            const startup = name => engine.runs.reduce((sum, r) => sum + r.startupMs[name], 0) / 2;
            engine.startupWithinBudget = startup("mixed") <= budgets.startup * startup("linear") + budgets.startupSlackMs;
            engine.editorStartupWithinBudget = startup("objects") <= budgets.startup * startup("slots") + budgets.startupSlackMs;
        } catch (e) {
            engine.error = String(e);
            t.diagnostic(`${name}: ${engine.error}`);
        }
        save();
    }
    assert(Object.values(report.engines).every(e => e.runs.length === 2), "incomplete engine matrix");
}
