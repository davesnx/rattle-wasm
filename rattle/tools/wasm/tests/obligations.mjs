#!/usr/bin/env node
// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const [, , repo, ...args] = process.argv;
const json = args.at(-1) === "--json";
if (json) args.pop();
assert.ok(repo && (!args.length || (args.length === 2 && args[0] === "--i31" && args[1])),
    "from rattle/: node tools/wasm/tests/obligations.mjs /path/to/WebAssembly/spec [--i31 core_driver] [--json]");
const revision = "c92c47aa986f7e88a1bf355a17aaeeaa401f23ca";
const directory = "specification/wasm-3.0";
const tree = "d69650ca120fcaedf71f42bec1a9bd0960442c84";
const totals = { def: 1344, relation: 125, syntax: 272, var: 67, grammar: 437, rule: 566 };
const denominators = { M1: 1, M2: 5, M3: 5, M4: 3, M5: 2, M6: 2, M7: 1 };

function git(...args) {
    const result = spawnSync("git", args, { cwd: repo, encoding: "utf8" });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    return result.stdout;
}

const trusted = {
    interpretation: "The correspondence between SpecTec and manually transcribed judgments requires review.",
    checker: "AnTT kernel, Rattle contract generation, core libraries and native code generation.",
    host: "Correct import resolution, typed callbacks, permitted store effects and stable external identities.",
    resources: "Embedding policy for allocation and execution limits; physical process failure is excluded.",
    capture: "The supplied driver runs lower_i31 and writes its output unchanged. The certificate checks these byte pairs.",
};

const obligations = {};
function obligation(id, milestone, direction, gap, dependencies, implementation, evidence) {
    assert.ok(!Object.hasOwn(obligations, id), id);
    const assumptions = ["interpretation", "checker", "resources"];
    if (["M5", "M6", "M7"].includes(milestone)) assumptions.push("host");
    obligations[id] = { milestone, direction, gap, dependencies, assumptions, implementation, evidence, status: "open" };
}

obligation("i31", "M1", "Original binary → typed source → emitted bytes → exported result or precise null trap",
    "Run --i31 to check the five complete unary translations against the formalization.", [],
    ["lib.lower_i31", "subtyping.i31_results", "subtyping.i31_body", "subtyping.emit31_wrap",
        "subtyping.emit31_read", "subtyping.emit31_null", "subtyping.emit31_test", "subtyping.emit31_equal",
        "execute.instantiate", "execute.invoke"],
    ["Machine.Instr31", "Machine.SourceType31", "Machine.SourceValue31", "Machine.Valid31",
        "Machine.SourceEval31", "Machine.source-extend31", "Machine.decode-encode31", "Machine.erase-valid31",
        "Machine.erase-eval31", "Machine.i31-typed-run", "Module.decode31", "Module.valid31",
        "proofs/Lib.subtyping-emit31_read-returns", "proofs/Lib.lower_i31-returns",
        "I31.original-decodes31", "I31.SourceCall31", "I31.SelectedRun31", "I31.mono31-initialized",
        "I31.Model31", "I31.Execution31", "I31.NullTrap31", "I31.end-to-end31", "I31.sign-bit31"]);
obligations.i31.assumptions.push("capture");
obligation("syntax", "M2", "SpecTec auxiliary definitions, profiles and syntax ↔ represented contexts and values",
    "Interpret notation, profile choices and all type and index spaces.", ["i31"],
    ["lib.read_types"], ["Module.Valid", "CoreSyntax.syntax-function-to-model", "CoreSyntax.model-function-to-syntax",
        "CoreSyntax.syntax-memory-to-model", "CoreSyntax.model-memory-to-syntax"]);
obligation("text", "M2", "Text grammar ↔ complete elaboration or justified rejection",
    "Token checks leave general elaboration to external assemblers.", ["syntax"],
    ["text.check_text_tokens", "text.check_module_tokens"], ["CoreText.decimal-bounded", "CoreText.bounded-decimal"]);
obligation("binary", "M2", "Binary grammar ↔ full decoding with no trailing bytes",
    "Decodes covers memory imports only. Cover the other import kinds, UTF-8 names and all section and instruction encodings and malformed inputs.", ["syntax"],
    ["lib.validate", "lib.read_code"], ["Binary.Unsigned", "Module.Decodes", "specs/Lib.Decoded",
        "CoreBinary.core32-model", "CoreBinary.model-core32", "CoreBinary.core32-unique", "CoreBinary.core-reject-six",
        "CoreBinary.core-i32-model", "CoreBinary.model-core-i32", "CoreBinary.core-i32-unique", "CoreBinary.minimum-i32",
        "CoreBinary.core64-model", "CoreBinary.MemoryImportModule", "CoreBinary.single-import-decoded",
        "CoreBinary.imported-memory-valid", "CoreBinary.imported-memory-accepted"]);
obligation("types", "M2", "Type formation and matching ↔ acceptance in every recursive context",
    "General recursive subtyping, canonical identity and non-null initialization remain open.", ["syntax"],
    ["subtyping.read_definitions", "subtyping.declared_subtype"], ["Typing.abstract-sound",
        "CoreTypes.core-rec-index-iff", "CoreTypes.core-ref-accepts-iff", "CoreTypes.core-field-accepts-iff"]);
obligation("valid", "M2", "Core validation ↔ successful library validation given sufficient resources",
    "Module::validate accepts memory imports and refuses the other kinds. Prove completeness and rejection diagnostics for the full grammar.", ["types", "binary"],
    ["lib.validate", "lib.read_exports", "lib.export", "validate.step"], ["Typing.Body", "Typing.Step", "Module.Valid",
        "proofs/Lib.impl-Module-a-read_exports-returns-2", "proofs/Bridge.validated-names",
        "proofs/Lib.impl-Module-a-parse-returns-2", "CoreBinary.single-import-validated", "CoreValid.ValidWithNames", "CoreValid.valid-exports", "CoreValid.exports-complete",
        "CoreValid.distinct-index", "CoreValid.distinct-lookup", "CoreValid.distinct-by-index", "CoreValid.check-names",
        "CoreValid.validated-lookup", "proofs/Running.impl-Module-a-export-returns-in-Function",
        "proofs/Running.impl-Module-a-export-returns-in-Function-clause-complete",
        "proofs/Running.impl-Module-a-export-returns-then-eq-clause-complete",
        "CoreValid.duplicate-decoded", "CoreValid.duplicate-valid", "CoreValid.duplicate-name-rejected", "CoreValid.valid-insufficient"]);
obligation("state", "M3", "Machine configurations → related Core stores, frames and typed values",
    "Relate guest and private addresses across mutations and traps.", ["i31"],
    ["execute.instantiate", "execute.invoke_many"], ["Machine.Store", "specs/Lib.StoreFits", "proofs/Preserved.stopped-store",
        "CoreState.global-step-related", "CoreState.table-step-related", "CoreState.table-fault-related", "CoreState.mutation-before-trap"]);
obligation("control", "M3", "Each control, call or local step → finite simulation with matching results",
    "Prove progress and relate the trace to arbitrary Core contexts, including fault causes and handler stacks.", ["state", "valid"],
    ["execute.run_export"], ["Machine.Step", "Machine.Run", "Machine.Invocation", "proofs/Preserved.invocation-results",
        "CoreControl.control-simulates", "CoreControl.trace-simulates", "CoreControl.machine-control",
        "CoreControl.finish-simulates", "CoreControl.ControlRun", "CoreControl.control-run-machine",
        "proofs/Preserved.typed-clean", "proofs/Preserved.control-run", "proofs/Preserved.invocation-control",
        "proofs/Preserved.stopped-control", "proofs/Preserved.budget-control", "proofs/Preserved.control-prefix"]);
obligation("storage", "M3", "Each global, memory and table effect → permitted Core effect",
    "Relate every access to the shared store, including aliases across instances.", ["state", "valid"],
    ["execute.run_export", "execute.read_memory", "execute.write_memory", "execute.grow_memory", "memory.grow", "execute.grow_result", "execute.table_grow"],
    ["Machine.Step", "Memory.Store", "CoreStorage.bulk-snapshot",
        "CoreStorage.bulk-outside", "CoreStorage.indexed-copy-effect", "CoreStorage.table-copy-effect",
        "CoreStorage.table-copy-bound-fault", "CoreStorage.global-write-read", "CoreStorage.memory-grow-bound", "CoreStorage.table-grow-bound",
        "proofs/Lib.memory-grow-returns", "CoreStorage.decoded-page-limit", "CoreStorage.memory-growth-refines",
        "specs/Lib.AddressValue", "proofs/Running.execute-table_grow-returns", "CoreStorage.table-growth-refines",
        "proofs/Running.execute-impl-Instance-a-read_memory-returns", "proofs/Running.execute-impl-Instance-a-write_memory-returns",
        "proofs/Preserved.host-write-preserves", "proofs/Preserved.host-growth-preserves"]);
obligation("scalar", "M3", "Each scalar result or trap → allowed numeric outcome",
    "Relate bit operations and IEEE choices, including signed zero and NaNs.", ["state", "valid"],
    ["execute.unary"], ["Numeric.UnaryOp", "proofs/Numbers.trunc-correct", "CoreScalar.signed32-div-total",
        "CoreScalar.signed32-rem-total", "CoreScalar.signed64-div-total", "CoreScalar.signed64-rem-total"]);
obligation("vector", "M3", "Each SIMD result → member of the permitted lane results",
    "Prove all lane operations and relaxed implementation choices.", ["scalar"],
    ["execute.vector_result"], ["Numeric.VectorOp", "Lanes.q15-correct", "CoreVector.chosen-relaxed-swizzle",
        "CoreVector.swizzle-step", "CoreVector.choice-witness"]);
obligation("references", "M4", "Reference operations and typed calls → related references, branches or traps",
    "General identity, casts, indirect calls and escaping references exceed the translations.", ["types", "control"],
    ["lib.lower_references", "lib.lower_reference_tests", "lib.lower_reference_calls", "lib.lower_null_results",
        "lib.lower_extern", "lib.lower_i31"], ["Typing.abstract-sound", "Machine.i31-typed-run",
        "proofs/Lib.lower_references-returns", "proofs/Lib.lower_reference_tests-returns",
        "proofs/Lib.lower_reference_calls-returns", "proofs/Lib.lower_null_results-returns", "proofs/Lib.lower_extern-returns",
        "CoreReferences.declared-function-step", "CoreReferences.null-cast-traps", "CoreReferences.null-branch-taken",
        "CoreReferences.typed-indirect-call", "CoreReferences.equality-machine-step", "CoreReferences.tagged-cast-step"]);
obligation("heap", "M4", "Aggregate allocation, access and mutation → related Core heap transitions",
    "Private fixed storage does not establish general lifetime, escape or alias preservation.", ["references", "storage"],
    ["lib.lower_packed_arrays"], ["proofs/Lib.lower_packed_arrays-returns", "CoreHeap.struct-alias-write",
        "CoreHeap.array-segment-alias"]);
obligation("exceptions", "M4", "Throw, catch and rethrow → matching exception identities and payloads",
    "Machine.thrown discards payloads. Relate exception allocation, unwinding and handler dispatch to execution.", ["references"],
    ["subtyping.lower_exceptions"], ["Machine.Run", "specs/Lib.Stopped", "CoreExceptions.typed-throw-erases-payload",
        "CoreExceptions.no-payload-recovery", "CoreExceptions.repeated-throw", "CoreExceptions.dispatch-sound",
        "CoreExceptions.first-handler", "CoreExceptions.throw-allocated", "CoreExceptions.rethrow-preserves",
        "CoreExceptions.throw-inversion", "CoreExceptions.lift-throw-tag"]);
obligation("imports", "M5", "Import lookup and matching ↔ compatible shared bindings",
    "Prove identity through arbitrary re-export graphs and retries.", ["types", "state"],
    ["subtyping.check_typed_imports", "lib.check_imports_from", "lib.link_state", "lib.link_typed_tables",
        "lib.link_globals", "lib.link_functions", "lib.link_i31", "lib.export_target", "lib.selected_memory",
        "lib.resolve_memory", "lib.merge_validated_imports", "lib.memory_bindings"], ["proofs/Lib.validate_linked-returns",
        "proofs/Lib.link_functions-returns", "proofs/Lib.link_globals-returns", "proofs/Lib.link_i31-returns",
        "proofs/Lib.export_target-returns-then-eq", "proofs/Lib.resolve_memory-returns-in-Ok",
        "proofs/Bridge.selected-named-memory", "proofs/Bridge.resolved-named-memory", "proofs/Bridge.resolved-slot-unique",
        "CoreImports.shared-import-write", "CoreImports.exported-imports-share-write", "CoreImports.named-memory-lookup",
        "CoreImports.named-memory-unique", "CoreImports.route-address", "CoreImports.reexports-share-write"]);
obligation("instances", "M5", "Instantiation and start → matching allocations, effects and failure state",
    "Validated linked bytes do not establish shared-instance equivalence.", ["imports", "storage"],
    ["lib.link_state", "lib.link_fresh_from", "lib.link_overwritten_table", "lib.link_table_step", "execute.instantiate"],
    ["Machine.Instantiated", "proofs/Lib.link_fresh_from-returns", "proofs/Preserved.sync-store",
        "proofs/Bridge.memory-bounds-of", "proofs/Preserved.InitialBounds",
        "proofs/Preserved.allocated-store", "proofs/Preserved.instantiated-store",
        "CoreInstances.instantiated-stages", "CoreInstances.ordered-data-iff", "CoreInstances.ordered-elements-iff",
        "CoreInstances.data-init-failure-keeps-prefix", "CoreInstances.element-init-failure-keeps-prefix"]);
obligation("limits", "M6", "Each refusal → independently justified resource stop or API error",
    "Account for Budget, FrameLimit, OperandLimit, MemoryLimit, Results, size caps and ill-typed host calls.", ["instances", "heap", "exceptions"],
    ["execute.invoke_many_with_caller_limit"], ["specs/Lib.Stopped", "CoreLimits.measured-trace", "CoreLimits.peak-bounds",
        "CoreLimits.within-peaks", "CoreLimits.steps-within-budget", "CoreLimits.zero-growth-counterexample"]);
obligation("progress", "M6", "Valid execution → allowed result or justified stop; divergent executions agree on finite prefixes",
    "Exclude InvalidState, spurious Unsupported and unbounded internal stuttering.", ["limits", "vector", "text"],
    ["execute.run_export"], ["Machine.Run", "CoreProgress.control-demand", "CoreProgress.machine-prefix",
        "CoreProgress.simulate-exact", "CoreProgress.core-prefix"]);
obligation("public", "M7", "Every public history → matching observable Core history",
    "Compose actual entry points, translations, linking, host traces and divergence.", ["progress"],
    ["lib.validate", "lib.link_state", "execute.instantiate", "execute.invoke_many", "execute.read_memory", "execute.write_memory",
        "execute.grow_memory", "execute.get_global", "execute.memory_bytes", "execute.replace_memory"],
    ["Machine.Invocation", "Machine.Synchronized", "Machine.ExportedGlobal", "proofs/Preserved.CallContracts", "proofs/Preserved.ControlHistory",
        "proofs/Preserved.control-history", "proofs/Preserved.instantiated-history",
        "CorePublic.valid-with-names31", "CorePublic.history31", "CorePublic.history-append31",
        "CorePublic.history-outcomes31", "CorePublic.same-instance31", "CorePublic.call-run31",
        "CorePublic.bounded-invocation31", "CorePublic.history-runs31", "CorePublic.mixed-runs31"]);

const sections = {
    syntax: "0.1 0.2 0.3 1.0 1.1 1.2 1.3 1.4 X.1",
    types: "2.1 2.2 4.2", valid: "2.0 2.3 2.4 X.2",
    scalar: "3.1", vector: "3.0 3.2", state: "4.0 4.1",
    control: "4.3 X.3", instances: "4.4",
    binary: "5.1 5.2 5.3 5.4 X.4", text: "6.0 6.1 6.2 6.3 6.4 X.5",
    progress: "7.0 7.1",
};
const bySection = new Map();
for (const [id, list] of Object.entries(sections)) {
    for (const section of list.split(" ")) {
        assert.ok(!bySection.has(section), section);
        bySection.set(section, id);
    }
}

const fragment = {
    "1.1": "byte uN u31 u32 iN i32",
    "1.2": "null numtype absheaptype/syn heaptype reftype valtype/syn",
    "1.3": "sx instr/local instr/ref instr/i31 expr",
    "1.4": "local func export module",
    "2.1": "Numtype_ok Heaptype_ok/abs Reftype_ok Valtype_ok/num Valtype_ok/ref Localtype_ok Resulttype_ok Comptype_ok/func Externtype_ok/func",
    "2.2": "Heaptype_sub/eq-any Heaptype_sub/i31-eq Reftype_sub/nonnull Reftype_sub/null Valtype_sub/ref",
    "2.3": "Instr_ok/local.get Instr_ok/ref.i31 Instr_ok/ref.null Instr_ok/ref.is_null Instr_ok/ref.eq Instr_ok/i31.get Instrs_ok/empty Instrs_ok/instr Instrs_ok/seq Instrs_ok/sub Expr_ok",
    "2.4": "Func_ok Module_ok Export_ok Externidx_ok/func Local_ok/set Types_ok/empty Types_ok/cons Globals_ok/empty",
    "3.1": "$wrap__ $extend__",
    "4.0": "num ref val result",
    "4.3": "Step_read/local.get Step/call_ref-func Step_pure/frame-vals Step_pure/trap-frame Step_read/ref.null Step_pure/ref.i31 Step_pure/ref.is_null-true Step_pure/ref.is_null-false Step_pure/ref.eq-true Step_pure/ref.eq-false Step_pure/i31.get-null Step_pure/i31.get-num",
    "4.4": "$allocfunc $allocfuncs $allocexport $allocexports $allocmodule $instantiate $invoke",
    "5.1": "Bbyte BuN Bu32 Blist Bname Btypeidx Bfuncidx Blocalidx Bexternidx",
    "5.2": "Bnumtype Babsheaptype Bheaptype Breftype Bvaltype Bresulttype Bcomptype Bsubtype Brectype",
    "5.3": "Binstr/ref Binstr/local Binstr/i31 Bexpr",
    "5.4": "Bmagic Bversion Bmodule Btypesec Bfuncsec Bexportsec Bexport Blocals Bfunc Bcode Bcodesec",
};
const premises = new Set(Object.entries(fragment).flatMap(([section, names]) =>
    names.split(" ").map(name => `${section}:${name}`)));

function mapping(section, name, line) {
    const ids = new Set([bySection.get(section)]);
    if (section === "2.3") {
        if (line >= 356 && line < 518) ids.add("storage");
        if (line >= 518 && line < 539) ids.add("scalar");
        if (line >= 539 && line < 611) ids.add("vector");
    }
    if (section === "4.3") {
        if (line >= 240 && line < 298) ids.add("exceptions");
        if (line >= 327 && line < 634) ids.add("storage");
        if (line >= 634 && line < 700) ids.add("references");
        if (line >= 700 && line < 930) ids.add("heap");
        if (line >= 948 && line < 986) ids.add("scalar");
        if (line >= 986 && line < 1113) ids.add("vector");
    }
    if (premises.has(`${section}:${name}`)) ids.add("i31");
    if (section === "4.4" && (name === "$invoke" || name === "$instantiate")) ids.add("public");
    if (/throw|catch|try_table|handler|exn/i.test(name)) ids.add("exceptions");
    if (/\/(struct|array)(\.|$)/.test(name)) ids.add("heap");
    if (/ref\.|_ref|^Ref_ok|br_on_|call_indirect|\/(ref|i31|extern)$|i31\.|convert_(any|extern)/.test(name)) ids.add("references");
    if (/import|extern(type|addr|idx)|export/i.test(name)) ids.add("imports");
    if (/limit/i.test(name)) ids.add("limits");
    for (const id of ids) assert.ok(Object.hasOwn(obligations, id), `${section}:${line} ${name}`);
    return [...ids];
}

function locate(path, name, declaration) {
    const lines = readFileSync(path, "utf8").split("\n");
    const matches = lines.flatMap((s, i) => declaration.exec(s)?.[1] === name ? [i + 1] : []);
    assert.equal(matches.length, 1, `missing or ambiguous ${name} in ${path}`);
    return { name, path, line: matches[0] };
}

const fn = /^\s*(?:pub(?:\(crate\))? )?fn\s+(\w+)\b/;
function anchor(ref, implementation) {
    const [module, name] = ref.split(".");
    if (implementation) return locate(`tools/wasm/src/${module}.rt`, name, fn);
    const path = module.includes("/") ? `tools/wasm/${module}.antt` : `logic/wasm/src/${module}.antt`;
    return locate(path, name, /^\s*(?:abbrev )?pub (?:data |record )?([^\s:{]+)/);
}

const harness = [
    ["assembleOriginal", "text", "External assembly of text input"],
    ["groups", "imports", "Resolve registrations and group actions by provider"],
    ["tableChain", "instances", "Select a table translation from the script history"],
    ["replayState", "instances", "Replay connected instances before accounting for pending actions"],
    ["matches", "public", "Compare observed results with script expectations"],
    ["reference_actions", "references", "Adapt translated instructions for WABT action parsing"],
    ["action", "public", "Encode host inputs and route calls"],
    ["report_outcome", "public", "Interpret reference families and trap sites"],
].map(([name, blocker, role]) => {
    assert.ok(Object.hasOwn(obligations, blocker), blocker);
    const driver = ["reference_actions", "action", "report_outcome"].includes(name);
    const path = driver ? "tools/wasm/tests/src/core_driver.rt" : "tools/wasm/tests/core.mjs";
    return { ...locate(path, name, driver ? fn : /^function (\w+)\b/), blocker, role };
});

const counts = Object.fromEntries(Object.keys(denominators).map(m => [m, 0]));
const seen = new Set();
for (const [id, claim] of Object.entries(obligations)) {
    for (const dependency of claim.dependencies) assert.ok(seen.has(dependency), `${id} depends on ${dependency}`);
    for (const assumption of claim.assumptions) assert.ok(Object.hasOwn(trusted, assumption), assumption);
    claim.implementation = claim.implementation.map(ref => anchor(ref, true));
    claim.evidence = claim.evidence.map(ref => anchor(ref, false));
    counts[claim.milestone]++;
    seen.add(id);
}
assert.deepEqual(counts, denominators);
assert.equal(git("rev-parse", `${revision}:${directory}`).trim(), tree);
const files = git("ls-tree", "--name-only", tree).trim().split("\n");
assert.deepEqual(readdirSync(join(repo, directory)).sort(), files);
assert.equal(files.length, 37);
const declarations = [];
const rules = new Set();
const mapped = new Set();
for (const file of files) {
    const section = file.slice(0, 3);
    const path = join(directory, file);
    const source = readFileSync(join(repo, path), "utf8");
    assert.ok(source === git("show", `${tree}:${file}`), `changed SpecTec source: ${path}`);
    const live = source.replace(/\(;[\s\S]*?;\)/g, comment => comment.replace(/[^\n]/g, " "));
    for (const [i, text] of live.split("\n").entries()) {
        if (!/^[A-Za-z]/.test(text)) continue;
        const match = /^(\w+)\s+([^ :(\t]+)(?:\([^()]*\)(\/[^\s:]+))?/.exec(text);
        assert.ok(match && Object.hasOwn(totals, match[1]), `${path}:${i + 1} ${text}`);
        const [, kind, base, alternative = ""] = match;
        const name = base + alternative;
        const judgment = name.split("/")[0];
        if (kind === "rule") {
            assert.ok(!rules.has(name), `duplicate rule ${name}`);
            rules.add(name);
        }
        const ids = mapping(section, name, i + 1);
        assert.ok(ids.length, `unmapped ${name} at ${path}:${i + 1}`);
        if (ids.includes("i31")) mapped.add(`${section}:${name}`);
        declarations.push({ path, line: i + 1, kind, judgment, name, obligations: ids });
    }
}
for (const [kind, total] of Object.entries(totals)) {
    assert.equal(declarations.filter(d => d.kind === kind).length, total, kind);
}
const relations = new Set(declarations.filter(d => d.kind === "relation").map(d => d.name));
for (const rule of rules) assert.ok(relations.has(rule.split("/")[0]), rule);
for (const id of seen) assert.ok(declarations.some(d => d.obligations.includes(id)), `no source for ${id}`);
assert.deepEqual(mapped, premises);
const grammars = declarations.filter(d => d.kind === "grammar");
assert.equal(new Set(grammars.map(d => d.name)).size, grammars.length, "ambiguous grammar names");

const interpretation = {
    "Instr_ok/ref.i31": "valid-wrap31", "Instr_ok/ref.null": "valid-null31",
    "Instr_ok/ref.is_null": "valid-test31", "Instr_ok/ref.eq": "valid-equal31", "Instr_ok/i31.get": "valid-get31",
    "Step_pure/ref.i31": "wrap-source31", "Step_read/ref.null": "null-source31",
    "Step_pure/ref.is_null-true": "test-source31", "Step_pure/ref.is_null-false": "test-source31",
    "Step_pure/ref.eq-true": "equal-source31", "Step_pure/ref.eq-false": "equal-source31",
    "Step_pure/i31.get-null": "trap-source31", "Step_pure/i31.get-num": "get-source31",
};
for (const [rule, constructor] of Object.entries(interpretation)) {
    const entry = declarations.find(d => d.kind === "rule" && d.name === rule);
    assert.ok(entry?.obligations.includes("i31"), rule);
    entry.formalization = locate("logic/wasm/src/Machine.antt", constructor, /^\s+(\S+) :/);
}
for (const entry of declarations) {
    if (entry.kind === "grammar" && ["Binstr/i31", "Binstr/ref"].includes(entry.name)) {
        entry.formalization = anchor("Machine.encode31", false);
    } else if (entry.kind === "def" && entry.name === "$wrap__") {
        entry.formalization = locate("logic/wasm/src/Machine.antt", "wrap-source31", /^\s+(\S+) :/);
    } else if (entry.kind === "def" && entry.name === "$extend__") {
        entry.formalization = anchor("Machine.source-extend31", false);
    }
}

function checkLowering(driver) {
    const cases = {
        signed31: [32, 0, 251, 28, 251, 29],
        unsigned31: [32, 0, 251, 28, 251, 30],
        test31: [32, 0, 251, 28, 209],
        equality31: [32, 0, 251, 28, 208, 108, 211],
        "null-read31": [208, 108, 251, 29],
    };
    const dir = mkdtempSync(join(tmpdir(), "wasm-i31-"));
    try {
        const src = join(dir, "src");
        mkdirSync(src);
        writeFileSync(join(dir, "antt-project.json"), JSON.stringify({
            name: "Translation",
            mounts: { std: resolve("antt/lib"), RattleWasm: resolve("logic/wasm") },
            "native-extensions": ["nat"],
        }));
        const names = Object.keys(cases);
        const source = [], target = [], calls = {};
        for (const [name, ops] of Object.entries(cases)) {
            const input = join(dir, `${name}.wasm`);
            const output = join(dir, `${name}.lowered.wasm`);
            const bytes = Buffer.from([
                0, 97, 115, 109, 1, 0, 0, 0, 1, 6, 1, 96, 1, 127, 1, 127, 3, 2, 1, 0,
                7, 5, 1, 1, 102, 0, 0, 10, ops.length + 4, 1, ops.length + 2, 0, ...ops, 11,
            ]);
            writeFileSync(input, bytes);
            const run = spawnSync(resolve(driver), ["--lower-i31", input, output], { encoding: "utf8" });
            assert.ifError(run.error);
            assert.equal(run.status, 0, run.stderr);
            calls[name] = run.stdout.trim();
            source.push(`input ${name} = [ ${bytes.join(", ")} ]`);
            target.push(`output ${name} = [ ${readFileSync(output).join(", ")} ]`);
        }
        writeFileSync(join(src, "Lib.antt"), [
            "from Prim.Native.Nat use ℕ",
            "from std.List use List, [], ◌∷◌",
            `from RattleWasm.I31 use Case31, ${names.join(", ")}, Model31, end-to-end31`,
            "abbrev input : Case31 → List ℕ", ...source,
            "abbrev output : Case31 → List ℕ", ...target,
            "pub checked : (c : Case31) → Model31 c (input c) (output c)",
            ...names.map(name => `checked ${name} = end-to-end31 ${name}`), "",
        ].join("\n"));
        assert.ok(process.env.ANTT, "set ANTT to the AnTT checker for --i31");
        const check = spawnSync(process.env.ANTT,
            ["check", "--no-cache", src], { encoding: "utf8" });
        assert.ifError(check.error);
        const log = check.stdout + check.stderr;
        assert.equal(check.status, 0, log);
        assert.ok(log.includes("Lib.antt: 3 declaration(s) admitted, 0 rejected, 0 with holes"), log);
        assert.deepEqual(calls, {
            signed31: "i32 3221225472", unsigned31: "i32 1073741824", test31: "i32 0",
            equality31: "i32 0", "null-read31": "null 0 43",
        });
        return names;
    } finally {
        rmSync(dir, { recursive: true, force: true });
    }
}

if (args.length) {
    obligations.i31.cases = checkLowering(args[1]);
    obligations.i31.status = "closed";
    obligations.i31.gap = null;
}
if (json) {
    console.log(JSON.stringify({ revision, directory, tree, totals, denominators, trusted, obligations, harness, declarations }, null, 2));
} else {
    console.log(`${revision}: ${files.length} files, ${declarations.length} declarations, ${rules.size}/${totals.rule} rules mapped`);
    for (const [m, n] of Object.entries(counts)) {
        const closed = Object.values(obligations).filter(o => o.milestone === m && o.status === "closed");
        console.log(`${m}: ${closed.length}/${n} end-to-end obligations closed`);
    }
}
