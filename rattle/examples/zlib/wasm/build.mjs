// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import { spawnSync } from "node:child_process";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(import.meta.dirname, "../../..");

const listed = (folder, text) => text.trim().split("\n").map(line => {
    const [name, ...deps] = line.trim().split(" ");
    return [`${name}=${folder(name)}/src/lib.rt`, ...deps].join(",");
});

export const library = listed(name => `library/${name}`, `
    core
    os core
    access core os
    global core
    alloc core global
    heap core access os
    std core access alloc global heap os
`);

const folders = { checksum: "third_party/adler2/checksum", codec: "examples/zlib/variants/faster" };
const codec = listed(name => folders[name] ?? `examples/zlib/${name}`, `
    format core std
    lemmas core format std
    bytes core format lemmas std
    common core bytes format lemmas std
    checksum core format lemmas std
    blocks core bytes common format lemmas std
    inflate core bytes common format lemmas std
    deflate core blocks bytes common lemmas std
    codec core common deflate inflate std
    zip core codec bytes common format lemmas std checksum
`);

export function rattle(output, name, exports, crates) {
    return spawnSync(process.env.RATTLE ?? "build/rattle", [
        "build", "-O3", "--unproved", "--whole-program", "--crate-name", name,
        "--library-crates", "core,os,access,global,alloc,heap,std",
        ...exports.flatMap(it => ["--wasm-export", it]), "--output", resolve(output),
        ...library, ...crates,
    ], { cwd: root, encoding: "utf8" });
}

export const build = output => rattle(output, "exports",
    ["compress_bound", "compress_level", "decompress"],
    [...codec, "exports=examples/zlib/wasm/exports.rt,core,zip,std"]);

export const driver = output => rattle(output, "driver", [],
    [...codec, "driver=examples/zlib/benchmark/drivers/rattle/src/main.rt,core,codec,zip,std"]);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
    const [output = "build/codec.wasm", kind] = process.argv.slice(2);
    const result = (kind === "native" ? driver : build)(output);
    if (result.error) throw result.error;
    process.stderr.write(result.stderr);
    process.exitCode = result.status ?? 1;
}
