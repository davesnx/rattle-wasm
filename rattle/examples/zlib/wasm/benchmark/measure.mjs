// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { deflateSync, inflateSync } from "node:zlib";

const { LEVELS = "1,6,9", ROUNDS = "5", FILES = "", CHROMIUM, FIREFOX, WEBKIT } = process.env;
const LONGEST = 16 << 20, SAMPLE = 4 << 20;
const levels = LEVELS.split(",").map(Number), rounds = Number(ROUNDS);
const modules = readdirSync("programs").filter(it => it.endsWith(".wasm")).map(it => basename(it, ".wasm"));
const listed = folder => readdirSync(folder).map(it => `${folder}/${it}`).filter(it => new RegExp(FILES).test(it));
const heldOut = listed("corpus/held-out");
const sets = {
    "Held out": heldOut,
    "Silesia": listed("corpus/silesia"),
    "Held out, 32 KiB": heldOut.map(it => `${it}@32768`),
    "Held out, 4 KiB": heldOut.map(it => `${it}@4096`),
};
const files = Object.values(sets).flat();

function get(name) {
    const [, file, size, level] = /^(.*?)(?:@(\d+))?(?:\?(\d+))?$/.exec(name);
    const data = readFileSync(file).subarray(0, size ? SAMPLE : LONGEST), pieces = [];
    for (let at = 0; at < data.length; at += Number(size ?? LONGEST)) pieces.push(data.subarray(at, at + Number(size ?? LONGEST)));
    return pieces.map(it => new Uint8Array(level ? deflateSync(it, { level: Number(level) }) : it));
}

// It also runs in browsers, so it can use nothing from outside.
async function measure(get, modules, files, levels, rounds) {
    const IN = 16 << 20, OUT = 40 << 20, END = 80 << 20, SAMPLE = 4 << 20;
    const codecs = [], rows = [];
    for (const name of modules) {
        const module = await WebAssembly.compile((await get(`programs/${name}.wasm`))[0]);
        const [compressor, decompressor] = [0, 1].map(() => {
            const { exports } = new WebAssembly.Instance(module);
            exports.memory.grow(Math.max(0, END - exports.memory.buffer.byteLength) >> 16);
            return exports;
        });
        codecs.push({ name, compressor, decompressor });
    }
    const bytes = (exports, at, size) => new Uint8Array(exports.memory.buffer, at, size);
    const isSame = (a, b) => a.length === b.length && a.every((it, i) => it === b[i]);
    const total = pieces => pieces.reduce((sum, it) => sum + it.length, 0);
    function load(exports, pieces) {
        const places = [];
        let at = IN;
        for (const it of pieces) {
            bytes(exports, at, it.length).set(it);
            places.push(at);
            at += it.length;
        }
        return places;
    }
    for (const level of levels) for (const file of files) {
        const inputs = await get(file), streams = await get(`${file}?${level}`), length = total(inputs);
        const repeats = Math.ceil(SAMPLE / length), speed = ms => length / 1048576 / (ms / repeats / 1000);
        const tasks = codecs.map(({ name, compressor, decompressor }) => {
            const need = isRight => { if (!isRight) throw Error(`${name} is wrong on ${file} at ${level}`); };
            const compress = (places, each) => {
                for (let i = 0; i < inputs.length; i++) {
                    const size = compressor.compress_level(places[i], inputs[i].length, OUT, END - OUT, level);
                    each?.(bytes(compressor, OUT, size), i);
                }
            };
            const decode = (streams, places, each) => {
                for (let i = 0; i < streams.length; i++) {
                    need(decompressor.decompress(places[i], streams[i].length, OUT, inputs[i].length) === inputs[i].length);
                    each?.(i);
                }
            };
            const isDecoded = i => need(isSame(bytes(decompressor, OUT, inputs[i].length), inputs[i]));
            const warmUp = call => {
                const end = performance.now() + (file === files[0] ? 1000 : 0);
                do call(); while (performance.now() < end);
            };

            const raw = load(compressor, inputs), made = [];
            warmUp(() => compress(raw));
            compress(raw, it => made.push(it.slice()));
            decode(made, load(decompressor, made), isDecoded);
            const packed = load(decompressor, streams);
            decode(streams, packed, isDecoded);
            warmUp(() => decode(streams, packed));
            let hash = 0;
            for (const piece of made) for (const it of piece) hash = Math.imul(hash ^ it, 0x01000193) >>> 0;
            return {
                made,
                row: { name, level, file, length, size: total(made), hash, compress: [], decode: [] },
                calls: { compress: () => compress(raw), decode: () => decode(streams, packed) },
                checkAgain() {
                    compress(raw, (it, i) => need(isSame(it, made[i])));
                    decode(streams, packed, isDecoded);
                },
            };
        });
        if (globalThis.document && level === 6) {
            const each = async (Stream, pieces) => {
                const out = [];
                for (const it of pieces) {
                    const { writable, readable } = new Stream("deflate"), writer = writable.getWriter();
                    writer.write(it);
                    writer.close();
                    out.push(new Uint8Array(await new Response(readable).arrayBuffer()));
                }
                return out;
            };
            const check = async () => {
                const made = await each(CompressionStream, inputs);
                for (const packed of [streams, made]) {
                    const back = await each(DecompressionStream, packed);
                    if (!back.every((it, i) => isSame(it, inputs[i]))) throw Error(`the browser is wrong on ${file}`);
                }
                return total(made);
            };
            tasks.push({
                checkAgain: check,
                row: { name: "CompressionStream", level, file, length, size: await check(), compress: [], decode: [] },
                calls: { compress: () => each(CompressionStream, inputs), decode: () => each(DecompressionStream, streams) },
            });
        }
        for (let round = 0; round < rounds; round++) for (let i = 0; i < tasks.length; i++) {
            const { row, calls } = tasks[(round + i) % tasks.length];
            for (const [name, call] of Object.entries(calls)) {
                const start = performance.now();
                for (let n = 0; n < repeats; n++) {
                    const pending = call();
                    if (pending) await pending;
                }
                row[name].push(speed(performance.now() - start));
            }
        }
        for (const { row, made, checkAgain } of tasks) {
            await checkAgain();
            globalThis.check?.(file, made);
            rows.push(row);
        }
    }
    return rows;
}

function firstCalls(wasm, input) {
    const start = performance.now(), { exports } = new WebAssembly.Instance(new WebAssembly.Module(wasm));
    exports.memory.grow(Math.max(0, (80 << 20) - exports.memory.buffer.byteLength) >> 16);
    new Uint8Array(exports.memory.buffer).set(input, 16 << 20);
    const size = exports.compress_level(16 << 20, input.length, 40 << 20, 2 * input.length, 6), middle = performance.now();
    if (exports.decompress(40 << 20, size, 48 << 20, input.length) !== input.length) throw Error("it is wrong");
    return [middle - start, performance.now() - middle];
}

function native() {
    const rows = [], dir = mkdtempSync(join(tmpdir(), "zlib-"));
    for (const level of levels) for (const file of files) {
        const inputs = get(file), streams = get(`${file}?${level}`);
        const [length, size] = [inputs, streams].map(it => it.reduce((sum, it) => sum + it.length, 0));
        const speed = ms => length / 1048576 / (ms / 1000), repeats = Math.ceil(SAMPLE / length);
        const own = { name: "Node's zlib, native", level, file, length, size, compress: [], decode: [] };
        for (let round = 0; round <= rounds; round++) for (const [name, call, right] of [
            ["compress", () => inputs.map(it => deflateSync(it, { level })), streams],
            ["decode", () => streams.map(it => inflateSync(it)), inputs],
        ]) {
            let made;
            const start = performance.now();
            for (let n = 0; n < repeats; n++) made = call();
            if (round > 0) own[name].push(speed((performance.now() - start) / repeats));
            assert(made.every((it, i) => it.equals(right[i])));
        }
        rows.push(own);
        if (inputs.length > 1) continue;
        const paths = [join(dir, "raw"), join(dir, "packed")];
        writeFileSync(paths[0], inputs[0]);
        writeFileSync(paths[1], streams[0]);
        const [compress, decode] = ["compress-zlib", "decompress-zlib"].map((task, i) => {
            const calls = (rounds + 1) * repeats, args = [task, level, ...Array(calls).fill(["0", paths[i]]).flat()];
            const { status, stdout, stderr } = spawnSync("programs/rattle-native", args, { maxBuffer: 2 ** 31 });
            assert.equal(status, 0, String(stderr));
            const made = stdout.subarray(0, stdout.length / calls);
            for (let at = 0; at < stdout.length; at += made.length) assert(stdout.subarray(at, at + made.length).equals(made));
            assert((i ? made : inflateSync(made)).equals(inputs[0]));
            const times = String(stderr).trim().split("\n").map(it => Number(it.split(" ")[0]));
            const each = Array.from({ length: rounds }, (_, n) => times.slice((n + 1) * repeats, (n + 2) * repeats));
            return { size: made.length, speeds: each.map(it => speed(it.reduce((sum, ns) => sum + ns, 0) / 1e6 / repeats)) };
        });
        rows.push({ name: "rattle, native", level, file, length, size: compress.size, compress: compress.speeds, decode: decode.speeds });
    }
    rmSync(dir, { recursive: true });
    return rows;
}

// The page needs these headers for the finest clock.
const headers = { "Cross-Origin-Opener-Policy": "same-origin", "Cross-Origin-Embedder-Policy": "require-corp" };
async function browser(executable, args) {
    const profile = mkdtempSync(join(tmpdir(), "zlib-browser-")), server = createServer();
    const page = `<meta charset="utf-8"><script type="module">
        const get = async name => {
            const all = await (await fetch("/get", { method: "POST", body: name })).arrayBuffer();
            const [count] = new Uint32Array(all, 0, 1), pieces = [];
            let at = 4 + 4 * count;
            for (const size of new Uint32Array(all, 4, count)) {
                pieces.push(new Uint8Array(all, at, size));
                at += size;
            }
            return pieces;
        };
        const send = it => fetch("/done", { method: "POST", body: JSON.stringify(it) });
        (${measure})(get, ${[modules, files, levels, rounds].map(it => JSON.stringify(it))})
            .then(send, error => send({ error: String(error) }));
    </script>`;
    const packed = pieces => Buffer.concat([new Uint8Array(new Uint32Array([pieces.length, ...pieces.map(it => it.length)]).buffer), ...pieces]);
    let child, timer;
    try {
        return await new Promise((resolve, reject) => {
            timer = setTimeout(() => reject(Error(`${executable} no longer answers`)), (rounds + 2) * 120_000);
            server.on("request", async (request, response) => {
                timer.refresh();
                let body = "";
                for await (const chunk of request) body += chunk;
                if (request.url === "/done") resolve(JSON.parse(body));
                const isPage = request.url === "/";
                response.writeHead(200, { ...headers, "Content-Type": isPage ? "text/html" : "application/octet-stream" });
                response.end(isPage ? page : request.url === "/get" ? packed(get(body)) : "");
            });
            server.listen(0, "127.0.0.1", () => {
                child = spawn(executable, [...args(profile), `http://127.0.0.1:${server.address().port}/`], { detached: true, stdio: "ignore" });
                child.on("error", reject);
                child.on("exit", status => reject(Error(`${executable} ended with ${status}`)));
            });
        });
    } finally {
        clearTimeout(timer);
        if (child?.exitCode === null) process.kill(-child.pid);
        server.close();
        server.closeAllConnections();
    }
}

const mean = numbers => Math.exp(numbers.reduce((sum, it) => sum + Math.log(it), 0) / numbers.length);
const sorted = numbers => [...numbers].sort((a, b) => a - b);
const median = numbers => sorted(numbers)[numbers.length >> 1];

function table(engine, rows) {
    const names = [...new Set(rows.map(it => it.name))], tasks = ["compress", "decode"];
    const columns = ["Files", "Level", ...names, ...tasks.map(it => `rattle / libdeflate, ${it}`)];
    const lines = [columns, columns.map(() => "---")];
    for (const [set, files] of Object.entries(sets)) for (const level of levels) {
        const all = rows.filter(it => it.level === level && files.includes(it.file));
        if (all.length === 0) continue;
        const by = name => all.filter(it => it.name === name), cells = names.map(name => {
            const own = by(name);
            if (own.length === 0) return "–";
            const [compress, decode] = tasks.map(task => mean(own.map(it => median(it[task]))));
            return `${compress.toFixed(1)}, ${decode.toFixed(0)}, ${(100 * mean(own.map(it => it.size / it.length))).toFixed(2)}%`;
        });
        const [ours, theirs] = [by("rattle"), by("libdeflate")];
        const ratios = tasks.map(task => sorted(ours[0][task].map((_, i) => mean(ours.map((it, n) => it[task][i] / theirs[n][task][i])))));
        lines.push([set, level, ...cells, ...ratios.map(it => `${median(it).toFixed(2)} (${it[0].toFixed(2)}–${it.at(-1).toFixed(2)})`)]);
    }
    return `### ${engine}\n\n${lines.map(it => `| ${it.join(" | ")} |`).join("\n")}\n`;
}

const engines = [
    ["chromium", CHROMIUM, profile => ["--headless", "--no-sandbox", `--user-data-dir=${profile}`]],
    ["firefox", FIREFOX, profile => ["--headless", "--no-remote", "--profile", profile]],
    ["webkit", WEBKIT, () => ["--private"]],
];
globalThis.check = (file, made) => get(file).forEach((it, i) => assert.deepEqual(new Uint8Array(inflateSync(made[i])), it));
const inNode = await measure(get, modules, files, levels, rounds);
const report = { [`Node.js ${process.versions.node}`]: [...inNode, ...native()] };
for (const [name, executable, args] of engines) {
    if (!executable) continue;
    const version = spawnSync(executable, ["--version"], { encoding: "utf8" }).stdout?.trim().split("\n").at(-1);
    const rows = await browser(executable, args);
    assert(!rows.error, `${name}: ${rows.error}`);
    assert.deepEqual(rows.map(it => it.hash).filter(it => it !== undefined), inNode.map(it => it.hash), name);
    report[version || name] = rows;
}
const first = modules.map(name => {
    const script = `import { readFileSync } from "node:fs";
        const input = readFileSync("corpus/silesia/dickens").subarray(0, 65536);
        console.log(JSON.stringify((${firstCalls})(readFileSync("programs/${name}.wasm"), input)));`;
    const runs = Array.from({ length: rounds }, () => {
        const run = spawnSync(process.execPath, ["--input-type=module", "--eval", script], { encoding: "utf8" });
        assert.equal(run.status, 0, run.stderr);
        return JSON.parse(run.stdout);
    });
    return `| ${name} | ${[0, 1].map(i => median(runs.map(it => it[i])).toFixed(1)).join(" | ")} |`;
});
writeFileSync("results/timings.json", JSON.stringify(report));
const text = `Each cell has the MiB/s to compress, the MiB/s to decode and the output's size. It is a geometric mean over the
files of each file's median. The last two columns compare the means of each round, and give their median and range.

${Object.entries(report).map(([engine, rows]) => table(engine, rows)).join("\n")}
### First calls in a new Node.js process

The milliseconds to compile and start a module and compress 64 KiB at level 6, and then to decode that.

| Codec | Compress | Decode |
| --- | --- | --- |
${first.join("\n")}
`;
writeFileSync("results/report.md", text);
console.log(text);
