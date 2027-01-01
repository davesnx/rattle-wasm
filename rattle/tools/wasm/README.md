# Wasm interpreter

This crate validates a WebAssembly module and runs its exports. It supports a profile of the [Core specification](https://www.w3.org/TR/2026/CRD-wasm-core-2-20261211/) that includes the instructions Rattle's `wasm-js` backend emits. Its contracts relate each call to [a model of that profile](../../logic/wasm/src/Lib.antt), written in AnTT.

```rattle
let module = Module::validate(bytes)?;
let mut instance = module.instantiate()?;
instance.write_memory(address, input)?;
let result = instance.invoke("sum", &[Value::I32(address), Value::I32(length)])?;
```

`rattle_wasm run --invoke NAME FILE [ARG...]` does the same from a shell for integer arguments and results. Use `Value::F32(bits)`, `Value::F64(bits)` or `Value::V128(bits)` in the library for floating-point values and vectors. Lane zero occupies the least significant bits of the `u128`.

## The profile

A module is refused as `Unsupported`, and not as `Invalid` or `Malformed`, if it is outside the profile. The first four cases below are valid Wasm, and [a test](tests/src/lib.rt) keeps them apart from invalid modules.

- **Sections**: types, functions, tables, memories, exception tags, globals, exports, start, elements, the data count, code and data. `Module::validate` accepts imports that are all memories and keeps their names. `instantiate` returns `UnresolvedImport` for such a module until the linker below resolves them. `validate_closed` accepts only modules with no imports. For imports of any other kind, both functions check names and descriptors, validate the consumer against the declared import types and return `Unsupported`. A start function must have no parameters or results. Tag signatures must have no results. Custom sections are skipped.
- **Tables**: 32-bit and 64-bit `funcref` and `externref` tables start with null entries by default. A defined table can explicitly initialize every entry with `ref.null` or, for `funcref`, `ref.func`. Active element segments then overwrite the entries they cover. Tables support exports, `table.get`, `table.set`, `table.size`, `table.grow`, `table.copy`, `table.fill`, `table.init` and `elem.drop`. All tables together can hold up to 1,048,576 entries per instance. `table.grow` returns the old size on success. If growth exceeds the declared maximum or instance limit, or allocation fails, it returns −1 at the table's address width and leaves the entries unchanged. Writes and element drops persist across calls. Only passive, undropped segments supply entries for `table.init`. Copies support overlapping ranges. Out-of-bounds accesses trap without modifying the table.
- **Elements**: an entry can use `ref.func`, `ref.null` or `global.get` of an immutable global of the segment's reference type. Defined globals are in scope for element segments, but a table initializer cannot read them. Active segments initialize table entries in module order. Passive and declarative segments leave the tables unchanged at instantiation. An active segment that exceeds the table bounds stops instantiation with `ElementBounds` and the segment index.
- **Types**: `i32`, `i64`, `f32`, `f64`, `v128`, `funcref` and `externref` in signatures, locals and globals. A final function type with no supertype can use the short form or an explicit `sub final`, with or without a single-member `rec` group. A `block`, `loop` or `if` can have an empty type, one inline result type or a function type index with multiple parameters and results. A branch to a loop supplies its parameters. A branch out of a block or conditional supplies its results. An `if` without an `else` requires identical parameter and result types.
- **Subtype diagnostics**: For unsupported type sections, the decoder checks recursive group scope, parent order and finality, function parameter and result variance, struct prefixes and mutable field invariance. It compares references within a recursive group by their relative index and references to earlier groups by type identity. It checks `ref.null` and `ref.func` global initializers, the permitted GC operations in constant expressions, and the element type and address width of active table segments. In function bodies it checks non-null local initialization, typed and indirect calls, reference branches and casts, packed field reads, array copies and segment types. It also checks `try_table` handler targets and `throw_ref` operands. These checks stop at unsupported instructions. Modules that require GC, typed reference calls or exception handlers still return `Unsupported` when the checks find no error.
- **References**: `funcref` and `externref` accept both abbreviated (`70`, `6f`) and explicit (`63 70`, `63 6f`) hexadecimal encodings, including in table and element declarations. They support `ref.null`, `ref.is_null`, `ref.as_non_null` and typed `select`. `ref.as_non_null` preserves a non-null reference and traps with `NullReference` on null. The validator keeps the broader nullable type, so uses that require a non-null declaration remain unsupported. `ref.null nofunc` and `ref.null noextern` can supply null values for `funcref` and `externref`, respectively. Declaring `nullfuncref` or `nullexternref` still requires additional subtyping rules. In a function body, `ref.func` must name a function declared by an export, a global or table initializer, or an element segment. The host can pass `Value::NullFunc`, `Value::FuncRef(index)`, `Value::ExternRef(None)` or `Value::ExternRef(Some(id))`. Function indices refer to the receiving module and must name a function in it. An external identity is a `u32`, so identity zero is distinct from null.
- **Globals and data**: a global initializer can use a numeric or vector constant, `ref.null`, `ref.func` or `global.get` of an earlier immutable global. Integer initializers can combine constants and global reads with `add`, `sub` and `mul`, wrapping at the declared width. Active data and element segments can compute their offsets with these integer expressions, including reads of immutable globals. Instantiation writes active data segments into their designated memories and skips passive segments. A module with only passive segments can omit memory.
- **Exports**: functions, tables, memories, globals and tags, each name once.
- **Memory addresses**: a module can declare multiple memories with `i32` or `i64` addresses. Scalar and vector loads and stores, `memory.size`, `memory.grow` and bulk operations use the selected memory. `memory.copy` takes a 32-bit length if either memory uses 32-bit addresses. The interpreter adds offsets in 128 bits so an overflowing address traps. The host API uses memory zero. All memories in an instance share the 8,192-page limit.
- **Instructions**:
  - `throw` checks its operands against the tag's parameters. An uncaught exception reports the module-relative tag index. The host cannot inspect the payload. The translation described below handles some uses of `try_table` and `throw_ref`.
  - `unreachable`, `nop`, `block`, `loop`, `if`, `else`, `end`, `br`, `br_if`, `br_table`, `return`, `call`, `return_call`, `call_indirect`, `return_call_indirect`, `drop` and both forms of `select`. A `br_table` in unreachable code is `Unsupported` when its targets take several values and differ in type. Typed `select` takes one supported value type. The decoder represents these as `Op::Select(None)` and `Op::Select(Some(ty))`.
  - Indirect calls look up an entry in a `funcref` table and compare the callee's parameter and result types with the requested signature. A missing slot, a null reference and a signature mismatch produce distinct traps. A tail call replaces the current frame.
  - Locals and globals: `get`, `set` and `local.tee`.
  - Every integer load and store, `memory.size`, `memory.grow`, `memory.copy`, `memory.fill`, `memory.init` and `data.drop`. `memory.init` checks both ranges before copying. Active segments and dropped passive segments have length zero. Repeated drops are harmless, and a drop persists across calls on the same instance.
  - Vector loads and stores, including individual lanes. Loads can also widen packed integers, splat a scalar across all lanes or zero the upper bits. The bounds check covers exactly the bytes the instruction accesses.
  - `i32.const` and `i64.const`.
  - `v128.const` and the `f32x4` and `f64x2` forms of `eq`, `ne`, `lt`, `gt`, `le`, `ge`, `abs`, `neg`, `ceil`, `floor`, `trunc`, `nearest`, `sqrt`, `add`, `sub`, `mul`, `div`, `min`, `max`, `pmin` and `pmax`. Comparisons return all ones in a true lane and zero in a false lane. `pmin` and `pmax` keep the left operand's bits on ties and unordered comparisons, including signed zeros and NaN payloads.
  - `eq`, `ne` and signed `lt`, `gt`, `le`, `ge` for `i8x16`, `i16x8`, `i32x4` and `i64x2`. The first three also have unsigned comparisons.
  - `v128.not`, `and`, `andnot`, `or` and `xor`. All four integer lane widths support `abs`, `neg`, `add` and `sub`. The 16-, 32- and 64-bit lanes support `mul`. The 8-, 16- and 32-bit lanes support signed and unsigned `min` and `max`. The 8- and 16-bit lanes support saturating addition and subtraction and unsigned rounded averages. `i8x16` also supports `popcnt`.
  - SIMD conversions: signed and unsigned widening of either half of an integer vector, narrowing to 8- or 16-bit lanes, and conversions between `i32x4`, `f32x4` and `f64x2`. Narrowing reads signed inputs and clamps to the destination range. Float-to-integer conversions saturate. Conversions from two lanes to four zero the upper two lanes.
  - `i8x16.swizzle` maps byte indices outside the input vector to zero. Integer vectors support signed and unsigned widening multiplication of either half, and pairwise widening sums of 8- and 16-bit lanes. `i16x8.q15mulr_sat_s` rounds and saturates fixed-point products. `i32x4.dot_i16x8_s` sums pairs of signed products with 32-bit wraparound.
  - `splat` on all six lane types, `v128.any_true` and the integer lane operations `all_true`, `bitmask`, `shl`, `shr_s` and `shr_u`. Shifts use the `i32` count modulo the lane width. A bitmask places the sign bit of lane zero in the least significant bit.
  - Lane extraction and replacement on all six lane types. Extraction from 8- and 16-bit lanes supports both sign and zero extension. `i8x16.shuffle` selects each byte from two vectors using indices 0 through 31. `v128.bitselect` takes bits from the first vector where the mask is set and from the second where it is clear.
  - Relaxed SIMD uses the deterministic alternatives in Core 3.0: zero for out-of-range swizzle indices, saturating conversions, separate multiply and add, bitwise lane selection, ordinary floating-point minimum and maximum, saturating Q15 multiplication and signed dot products. The dot products wrap each pairwise sum to 16 bits before accumulation.
  - On `i32` and `i64`: `eqz`, `eq`, `ne`, `clz`, `ctz`, `popcnt`, `add`, `sub`, `mul`, `and`, `or`, `xor`, `shl`, `rotl` and `rotr`. Both signed and unsigned forms of `lt`, `gt`, `le`, `ge`, `div`, `rem` and `shr`.
  - `i32.wrap_i64`, `i64.extend_i32_s`, `i64.extend_i32_u`, `extend8_s` and `extend16_s` on both widths, and `i64.extend32_s`.
  - On `f32` and `f64`: `const`, `load`, `store`, all six comparisons, `abs`, `neg`, `copysign`, `ceil`, `floor`, `trunc`, `nearest`, `sqrt`, `add`, `sub`, `mul`, `div`, `min` and `max`.
  - All signed and unsigned integer-to-float conversions, `f32.demote_f64`, `f64.promote_f32` and reinterpretation in both directions between integers and floats of the same width. Constants, globals, memory transfers and reinterpretations preserve all bits. Sign operations preserve NaN payloads. Arithmetic operations that produce a NaN return `0x7fc00000` for `f32` and `0x7ff8000000000000` for `f64`.
  - All signed and unsigned float-to-integer conversions. `trunc` rounds toward zero and traps on NaN (`InvalidConversion`) or an out-of-range integer (`IntegerOverflow`). `trunc_sat` maps NaN to zero and clamps out-of-range results to the nearest representable integer.
- **Reserved opcodes** are `Malformed`. The decoder reports the opcode's byte offset, including the prefix for an unassigned subopcode. If the subopcode itself is a malformed unsigned integer, it reports the integer's offset. Assigned instructions outside the profile are `Unsupported`.

`invoke_many(name, arguments, budget)` returns a `Vec<Value>` in declaration order, including an empty vector for an export with no results. `invoke` and `invoke_with_budget` return `Option<Value>` and refuse exports with more than one result (`Fault::Results`) before executing any guest instruction.

## Limits

These are the host's, not Wasm's. Validation reports the first group as `Kind::Limit`, and a call reports the second as a `Fault`.

| Limit | Value |
|---|---|
| Module size | 1 MiB |
| Entries in a section | 4,096 |
| Parameters, or results, of a type | 128 |
| Locals of a function | 4,096 |
| Locals of a module | 65,536 |
| Nested blocks | 256 |
| Operands on a frame's stack (`OperandLimit`) | 4,096 |
| Call frames (`FrameLimit`) | 128 |
| Memory (`MemoryLimit`, or `memory.grow` returns -1) | 8,192 pages, 512 MiB |
| Work in `invoke` (`Budget`) | 1,000,000 |

`invoke_many_with_caller_limit` accepts a limit on suspended callers. The active frame adds one to the total. The Core test driver allows 255 suspended callers for deep recursion tests. Other entry points allow 127.

`invoke_with_budget` and `invoke_many` take an explicit budget. Pass `wasm::DEFAULT_BUDGET` to use the same limit as `invoke`. Each instruction costs 1. A call also costs the callee's locals, `memory.grow` its pages, and `memory.copy`, `memory.fill` and `memory.init` their bytes. `table.copy`, `table.init`, `table.fill` and successful `table.grow` cost one additional unit per entry copied, filled or added.

## What the host supplies

- **The bytes** of one validated module. `link_functions` can resolve functions and immutable numeric or vector globals from a single named provider. It checks the exported names, global types and function signatures. Imported functions must have closed numeric bodies with no extra locals. The linker inserts definitions in import order within each index space and copies global values bit for bit. It rejects duplicate references to the same provider function, mutable globals and functions that depend on provider state. Use the returned bytes when validating and instantiating the consumer.
- **Fresh providers.** `link_fresh` accepts one provider. `link_fresh_from` takes a list of `(namespace, module)` pairs. Each imported namespace must match exactly one entry. Each entry represents a fresh, independent instance dedicated to this consumer. Two providers can both export memory 0. Imports that resolve to the same provider and memory index share a slot, even under different export names. Writes and growth through one import are visible through the others. The linker checks each import's address width and limits before reusing a slot. It uses the provider's actual limits and remaps memory indices in exports, code and data segments, including indices of locally defined memories. It rejects repeated imports of a table or function. Providers must have no start function. For table imports the linker checks element types and limits, the provider must have no element segments and the imported table must have a null initializer.
- **Private helpers.** For fresh providers, an imported function can use `call` and `return_call` to reach other functions in the same provider. The linker appends the provider's functions after the consumer's own functions and redirects those calls to the appended copies. This requires numeric signatures already present in the consumer, no extra locals and no dependence on provider state. `link_functions` still requires closed bodies.
- **Shared globals.** `link_globals` accepts a single fresh provider and a consumer importing only functions and numeric or vector globals, including at least one mutable global. Neither module may have a start function. Each imported global must have the same type and mutability as its export and occupy a distinct slot. Provider functions can use `global.get` and `global.set` on those globals. The linker redirects each access to the consumer's slot, so the provider's accessors and the consumer operate on the same value. The other restrictions on private helpers still apply.
- **Imported memory contents.** All active provider data and element segments must fit their initial memories and tables, including ones the consumer never imports. The linker copies the data segments for each imported memory in declaration order, using its index in the consumer. Consumer segments run last and can overwrite those bytes. Passive provider segments stay private. If copying active segments would shift the data indices of a consumer with a data count section, the linker returns `Unsupported`.
- **An export's name and arguments.** A wrong count or type is `Arity` or `ArgumentType`, and an unknown name is `MissingExport`.
- **A global's export name.** `get_global` reads its current value. A missing name or an export of another kind returns `None`.
- **Memory**, through `read_memory`, `write_memory` and `grow_memory` between calls. A copy out of bounds is `HostBounds` and changes nothing.

An instance keeps its globals, tables, memory and dropped data segments from one call to the next, including after a trap. The model has no clocks, files or other host services.

## What is proved

The claims are the `ensures` clauses in [`src/lib.rt`](src/lib.rt) and [`src/execute.rt`](src/execute.rt), about the model's `Decodes`, `Valid`, `Instantiated`, `Written`, `Invocation` and `Run`. They say nothing of what a guest computes.

- **Instruction decoding**: for every instruction described by [`Decoded`](specs/Lib.antt), the [binary reader](src/binary.rt) returns the specified operation and leaves exactly the bytes that follow it. Conversely, every successful read satisfies `Decoded`. This covers individual instructions in the profile, including block types, load and store operands, and the subopcodes that share `0xfc` or `0xfd`. The same guarantees hold for constant initializers and the [binary model's](../../logic/wasm/src/Binary.antt) integer, floating-point and vector immediates.
- **Function types**: for the supported encodings, [`function-type-unique`](../../logic/wasm/src/Module.antt) proves that two decodings of the same input agree on the signature and the remaining bytes. The `read_types` contract extends this agreement to the vector of signatures read by the interpreter.
- **`validate`**: if it accepts, the bytes decode completely, the model module satisfies [`ValidWithNames`](../../logic/wasm/src/CoreValid.antt) and every body is typed against its signature. `read_exports` preserves distinct export names. [`validated-names`](proofs/Bridge.antt) carries that property through all sections.
- **`validate_closed`**: in addition, the module is [`Closed`](../../logic/wasm/src/Module.antt), so none of its memories is imported. The linkers and lowerings promise this of the bytes they return, and the compiler's output checker of a module that it accepts.
- **`export`**: the result is `Some(index)` exactly when the first matching name denotes that function. On a validated module, [`validated-lookup`](../../logic/wasm/src/CoreValid.antt) combines both directions of the lookup contract with name uniqueness, so a function export at any position can be found by name.
- **`instantiate`**: if it returns an instance, its globals, tables, memory and dropped data segments match the model's store after instantiation. If present, the start function runs once after segment placement with the default instruction budget. A trap prevents the instance from being returned.
- **`get_global`**: a returned value is the current contents of the global at the exported index.
- **`write_memory`, `read_memory`, `grow_memory`**: a successful copy writes or reads the specified bytes. A failed read leaves the output unchanged. A failed write or growth leaves the entire instance unchanged. `NoMemory` requires an absent memory and `HostBounds` requires an out-of-bounds range. A successful growth returns the previous page count and appends zeroed pages within the declared maximum.
- **`invoke_many`, `invoke_with_budget`, `invoke`**: from the instance's store, with the arguments' bits,
  - a successful call is the model's `Invocation` to the returned bits and the new store, in at most `budget` steps. The model lists the top of the stack first, so the contract reverses the result vector's bits;
  - `Unreachable`, `DivideByZero`, `IntegerOverflow`, `InvalidConversion`, `MemoryBounds` or `TableBounds` is a model run that faults with the new store, which keeps the writes made before the trap;
  - `Exception` is a model run ending in `thrown` with the reported tag and the store at the throw;
  - `Budget` is a prefix of a model run;
  - `InvalidState` never happens if the store fits the model (each global and table entry fits its type, table lengths fit in 32 bits, memory bytes are below 256 and pages stay within the maximum), the maximum page count fits the memory's address type (`i32` or `i64`), and the arguments' bits fit the export's parameter types.

For a valid module, [`invocation-results`](proofs/Preserved.antt) proves that a successful model invocation preserves the store invariant and returns exactly the declared number of values. The host proof uses `check64 = true` to track 32-, 64- and 128-bit bounds through instructions, branches and nested calls. Starting globals and arguments must fit their declared widths. The final globals and results then fit theirs. The model relates raw bits, so it does not distinguish an integer result from a float of the same width.

[`instantiated-history`](proofs/Preserved.antt) chains each call's final store to the next one's start. It assumes a decoded, valid model module, successful instantiation, bounds on initial globals and tables, byte-valued data segments and arguments that fit their signatures. [`memory-bounds-of`](proofs/Bridge.antt) derives the memory limits from decoding. Allocation, segment placement and a successful start establish the store invariant. Each return, trap, uncaught exception, host copy and host growth preserves it. A successful write also gives readback and leaves bytes outside the range unchanged.

For two stores that fit their respective models, `sync-store` proves that copying equal-length memories between them preserves the destination's store invariant. `sync-entry` preserves the conditions needed to invoke the next export.

For trapping conversions, the [numeric model](../../logic/wasm/src/Numeric.antt) decodes the IEEE value, truncates toward zero and checks the target integer range. The interpreter compares the input bits with a cutoff. [`trunc-correct`](proofs/Numbers.antt) proves that the two checks agree for every input to all eight conversions. The proof uses monotonicity of the decoded magnitude and checks the values on both sides of each cutoff. The interpreter also distinguishes NaNs from infinities and finite overflows.

For integer SIMD operations, the [lane proofs](../../logic/wasm/src/Lanes.antt) show that widening preserves the integer value, narrowing clamps each signed input to the destination range, and saturating addition and subtraction clamp the mathematical result for all 8- and 16-bit operands. At all four integer widths, `shr_s` divides the signed lane by a power of two and rounds toward negative infinity. `q15-correct` proves that every pair of signed 16-bit operands gives the rounded, saturated product, including the case where both are −32,768.

**Not proved**: that a valid module with enough resources is never refused. The contracts do not justify every `Results`, `FrameLimit`, `OperandLimit` or `MemoryLimit` error. The model also lets `memory.grow` fail at any time, as the specification does.

No operation of the library is restricted to experimental builds: the crate has no `unproved` code, axioms or unchecked cases. The command's `main` and the functions that read the file and parse the arguments are `#[unconfined]`, since they do IO, so they promise nothing themselves.

## Check the Core proof inventory

Run from `rattle/` with `SPEC` pointing to the pinned WebAssembly/spec checkout.
The first command needs only Node and Git. For the second, build the test
driver and set `ANTT` to the path of the AnTT checker.

```sh
node tools/wasm/tests/obligations.mjs "$SPEC" --json
bazel build //tools/wasm/tests:core_driver
ANTT="$ANTT" node tools/wasm/tests/obligations.mjs "$SPEC" --i31 bazel-bin/tools/wasm/tests/core_driver
```

[`obligations.mjs`](tests/obligations.mjs) compares all 37 SpecTec files with
the pinned Git tree, including rule premises. It indexes 2,811 declarations
and maps all 566 active named rules. The two commented-out load and store
rules are excluded. Each JSON entry links to obligations by ID. Follow the
IDs to find the proof direction, assumptions, dependencies, implementation
and supporting declarations. `harness` lists decisions made by the test
driver and runner and the claims that depend on them.

The inventory tracks 19 end-to-end obligations: one i31 fragment, five
syntax and validation claims, five execution claims, three for references,
GC and exceptions, two for linking, two for resources and progress, and one
for public histories. Mappings and declaration locations alone close none.
`--i31` checks one obligation for the supplied driver. Add `--json` last to
include its result in the index. The other 18 remain open. These counts are
independent of the Core assertion totals.

The `Core*.antt` modules in [`logic/wasm/src`](../../logic/wasm/src) prove
parts of those 18 obligations. For a validated provider, the [lookup proofs](proofs/Bridge.antt)
connect successful memory selection to the named export in the model.
`resolved-slot-unique` shows that two successful resolutions of the same
name select the same memory. `CoreImports.reexports-share-write` shows
that two routes from one address observe the same write. Proving that
the linker constructs those routes for arbitrary re-exports remains open.

`CorePublic.history31` covers repeated calls to the
five i31 modules with an empty store. `history-runs31` bounds their model
steps, including a trap followed by another call. The interpreter also
charges for work outside those steps.

For valid model modules with fitted inputs, the [control proofs](proofs/Preserved.antt)
reconstruct traces for successful calls, traps, throws and budget stops.
They preserve the endpoints and step bound of the given machine run.
A budget stop only gives a prefix, which may be empty. `control-prefix`
also covers any finite prefix of a supplied infinite typed execution.
The proofs use the typed frame to show that the outer `end` has no suffix.
[`ControlRun`](../../logic/wasm/src/CoreControl.antt)
checks calls, returns, branches, labels and locals. It retains machine
steps for faults, throws and transitions that preserve the caller stack,
frame arity, locals and labels. Those steps still need separate proofs
for their causes, values and store effects.

`ControlHistory` covers finite sequences on one instance when each event
satisfies `CallContracts`. This includes rejected host reads, writes and
growth. For a fitted store with decoded limits, host growth can fail only
with `NoMemory` or `MemoryLimit`. A `MemoryLimit` result does not establish
which resource ran out. The history also covers successful global reads,
memory snapshots and equal-length replacements. A replacement leaves every
other memory slot unchanged. Budget stops and other call errors remain outside
the history.
The proof still needs a correspondence between those model traces and
the pinned Core semantics, including shared instances and exception payloads.

[`CoreStorage`](../../logic/wasm/src/CoreStorage.antt) relates the growth
contracts to successful extension or permitted refusal at both address
widths. On success, memory gains zero-filled pages and tables gain copies of the
given reference. On refusal, storage is unchanged and the guest receives
all ones. The runtime contracts also check the `I32` or `I64` result
constructor. The memory proof needs a page bound from the declaration. The
table proof needs an existing table, related stores and a related entry.
The implementation's 32-bit bound on successful table growth also fits
the 64-bit limit.

Three examples show why the full claims remain open:

- [`CoreBinary.MemoryImportModule`](../../logic/wasm/src/CoreBinary.antt)
  transcribes a subset of the binary and validation rules: one memory
  import, one ASCII character per name, no maximum, no other sections.
  `imported-memory-valid` checks the pinned assembler's bytes for
  `(module (import "m" "x" (memory 0)))` against this subset.
  `single-import-decoded` and `single-import-validated` prove that every
  module in the subset satisfies `Module.Decodes` and `ValidWithNames`,
  and `imported-memory-accepted` applies both to those bytes.
  `Module::validate` accepts modules whose imports are all memories,
  before a provider is supplied. It reports `Unsupported` for any other
  import, and nothing yet proves that it accepts every such module.
- [`CoreValid.valid-insufficient`](../../logic/wasm/src/CoreValid.antt)
  exhibits a binary with two memory exports named `f`. It decodes and
  satisfies `Module.Valid`. The library rejects the duplicate in
  `read_exports`. `check-names` decides the additional condition in
  `ValidWithNames` for a valid module.
- [`CoreExceptions.no-payload-recovery`](../../logic/wasm/src/CoreExceptions.antt)
  shows that the tag in `Machine.thrown` cannot recover the payload.
  For `(module (tag (param i32)) (func (export "f") (param i32) local.get 0 throw 0))`,
  the CLI reports `uncaught exception with tag 0` for both `f(1)` and `f(2)`.
  `lift-throw-tag` uses the typed stack before the throw to construct a
  fresh exception in a separate heap. Execution of handlers and the
  identity of imported tags still need a simulation.

## Run the Core assertions

From `rattle/`, with Node, Git and WABT's `wast2json` on `PATH`, run:

```sh
bazel run //tools/wasm/tests:core -- /absolute/path/to/WebAssembly/spec
```

For typed reference tests, pass the absolute path to a trusted build of the
pinned reference interpreter as a second argument:

```sh
bazel run //tools/wasm/tests:core -- /absolute/path/to/WebAssembly/spec /absolute/path/to/interpreter/wasm
```

WABT 1.0.36 omits the `64` prefix when encoding `(ref 1)`. The optional
assembler converts typed modules to binary with `-d -u`, which disables
execution and validation. It also handles selected cases where WABT rejects
Core syntax, alignments or large limits. Rattle validates the resulting bytes
and executes supported modules. Without this argument the runner skips those groups.

`lower_references` can translate read-only, unexported tables of nullable
function references, inline block results, indexed `ref.null` instructions
and selected function results to `funcref`. It checks the original element
types and affected function bodies, including every `br_table` target.
The linker can also translate consumers with function imports whose results
need no translation. When result types change, the translator checks that
signature comparisons at indirect calls give the same answer for every
possible active element target. It rejects ambiguous cases and table writes.

`lower_reference_calls` also handles `call_ref` and `return_call_ref` when
the target comes directly from `ref.func`, an immutable function-reference
global, `ref.null` or a local. For local targets it requires a module with
no imported functions or existing tables. It adds a private one-slot table
for indirect calls and rejects references to that table in the original
module. Indexed parameters are restricted to private functions. The returned
offsets let the driver distinguish a null function call from a failing
`ref.as_non_null`. Translation can consume extra steps from the execution budget.

The translation also handles `br_on_null` and `br_on_non_null` on function
and external references. It checks the target's stack types before replacing the branch
with a null test and a conditional jump.

For modules with local tags and numeric payloads, `lower_reference_calls`
can translate `try_table` and `throw_ref`. The linker also resolves imported
tags by provider and tag index, so aliases refer to the same exception.
The translation saves the payload in locals and
uses the throw site to identify the exception on a rethrow. A matching handler
receives control through a branch. Traps still propagate to the caller.
Private exception globals and one private 32-bit `exnref` table can store
references for null checks, tests and casts. The translation rejects rethrows
in functions that read this storage or use loops. It also excludes general
calls across handlers and exported exception references.

`lower_null_results` handles closed functions that return a single nullable
reference from `ref.null` or an immutable global. It checks the original
reference types and records each export's family so the driver can distinguish
null function, external, exception and GC references.

`lower_i31` handles straight-line functions with `i32` parameters, `i31`
construction, signed and unsigned reads, and private globals holding null or
`i31` values. It reserves zero for null and stores each 31-bit payload plus
one. `Machine.ref-i31-run` proves the packing instruction sequence produces
that encoding. Given a valid temporary local and matching local indices,
`i31-get-u-run` and `i31-get-s-run` prove that the read sequences recover
the unsigned and signed values. `i31-null-run` proves a null read traps
without changing the store. The driver reports it as `null i31 reference`.

`Machine.i31-sequence-run` composes these results for sequences of i31
construction, null creation and testing, equality, and signed or unsigned
reads. Given an `I31Eval` derivation and a temporary local at index 0 through
128, the modeled bytecode `code31` reaches the corresponding stack or trap
in at most ten steps per source operation. Successful runs preserve all
other locals. The proof covers both encodings of the local index.

The `emit31_*` helpers in [`subtyping.rt`](src/subtyping.rt) specify the bytes
each operation appends to the existing buffer. `Machine.emitted31-code`
composes those appends. Given a well-typed sequence and input stack,
`Machine.i31-eval-total` proves source evaluation produces a well-typed
stack or traps on a null read. `Machine.i31-typed-run` proves that the
bytes described by `Emitted31` reach that same result within the step bound.
The proof does not establish that `lower_i31` selects the right operations
for every source module.

[`I31.end-to-end31`](../../logic/wasm/src/I31.antt) covers five exact binaries
exporting `f : i32 → i32` with no imports. Two pack the argument and read it
signed or unsigned, two test the packed value for null or compare it with
null, and one reads a null i31. For every 32-bit argument, `Model31` relates
the original bytes, source export and typing, selected operations, emitted
bytes, target validation and instantiation, and execution from an empty store.
Successful calls produce the specified result and preserve the store. The
null read faults in function 0 at body offset 9 (binary offset 43), with
the same store. The translated function keeps its temporary locals private.

The inventory links the relevant Core 3.0 rules to `Machine.Valid31`
(validation §2.3), `SourceEval31` (execution §4.3) and `encode31` (binary
§5.3). Their interpretation of SpecTec is a manual transcription. The
`--i31` check calls `lower_i31` on each original binary, then asks AnTT to
typecheck `end-to-end31` against the **actual input and output bytes**.
It trusts the supplied driver to capture those bytes unchanged. It also
invokes `f` through the library at `0x40000000`, where the signed and unsigned
results differ, and checks the trap location. This finite check leaves the
general selection algorithm and the correspondence to SpecTec open.

The translation supports one private 32-bit `i31ref` or `anyref` table with a
declared maximum of at most 16,384 entries. Table operations check bounds and
growth; a private memory page stores the packed values at four bytes per slot.
Active and passive element segments supply the initial values and the source
of `table.init`. `link_i31` also accepts immutable `i32` globals from one
provider for use in initializers.

For `ref.eq`, a private `eqref` table can hold nulls, packed `i31` values,
default-initialized structs and empty arrays. A new aggregate must go directly
into a table slot. Its identity is the slot number encoded above the packed
`i31` range. Functions cannot both read and write this table, copy entries,
or return aggregate references. These restrictions prevent an old identity
from remaining observable after a slot is overwritten.

`lower_reference_tests` checks abstract and indexed `ref.test`, `ref.cast`
and cast branches. It uses eight bytes per entry for a reference's type and
payload, with at most 65,536 entries across private 32-bit tables. For an
immutable function table with a known target, it checks the original type
before translating an indirect call. The driver uses instruction offsets to
distinguish failed casts and bounds checks from explicit `unreachable` traps.
The model proves the tag comparison agrees with abstract subtyping and
nullability. This translation excludes table growth and general object identity.

`lower_extern` records export signatures so the driver can pass external
references through integer locals. `host_reference` encodes a host identifier
in the upper 32 bits of a nonzero word. Zero represents null. Functions with
non-null external parameters check them on entry.

`lower_packed_arrays` lays out private arrays and structs in one memory page.
It supports packed fields, `f32` arrays and selected calls to private leaf
functions. It rejects exported parameters that would expose private addresses.
It checks array ranges before writes and uses `memory.copy` for overlapping
copies. The translation supports packed integer reads, fills, copies and
initialization from passive data segments, plus copies between arrays of
non-null `i31` references. Passive element segments can supply function,
array or `i31` references. A private table checks segment bounds and preserves
function targets. Repeated reads of an array reference from one segment
entry preserve its identity. The driver distinguishes a null array, an
out-of-bounds array access and an out-of-bounds data segment read.
For an exported function returning a new array from a passive segment, the
translation reserves space for the segment and checks the requested slice
at runtime. The driver checks that the result is a non-null array. Its
private address cannot be passed back as a reference or used to compare
the results of successive calls.

The proof establishes that successful output decodes and validates in the
model. Equivalence to the original typed module remains open.
WABT reads the translated module to parse the actions. The driver receives the
original bytes and repeats the checks before execution.

The [runner](tests/core.mjs) reads every `.wast` file under `test/core/` from commit
`c92c47aa986f7e88a1bf355a17aaeeaa401f23ca` in that repository, regardless of
the checked-out branch. Before WABT converts the scripts, the runner rewrites
`(ref null func)` and `(ref null extern)` as `funcref` and `externref` in text
syntax. It preserves strings and comments. For text modules using
`memory.init` or `data.drop` without data segments, the runner supplies the
zero data count omitted by WABT 1.0.36. Binary fixtures are passed through unchanged.
For quoted `assert_malformed` modules, the driver checks the source bytes with
`check_module_tokens`. It detects malformed UTF-8 and escapes, unbalanced
delimiters, invalid integer and SIMD literals, and some invalid instruction
immediates. For floating-point literals it checks syntax and rejects finite
numerals that would round to infinity. It compares the magnitude with the
overflow midpoint (2¹²⁸ − 2¹⁰³ for `f32`, 2¹⁰²⁴ − 2⁹⁷⁰ for `f64`).
The module checks also cover instruction names, labels, duplicate declarations,
and inline function signatures on type uses. They cover part of the text grammar.
The runner skips quoted `assert_malformed` cases where it finds no error.
For quoted `assert_invalid` cases, it assembles the text without validation and
passes the binary to the interpreter. If WABT rejects a standalone table's
limits during assembly, the runner encodes them as unsigned 64-bit integers
so the interpreter can check the bounds for the declared address width.

For `assert_unlinkable`, `check_imports_from` validates the consumer, including
its function bodies, before reporting a missing export or a type mismatch.
It resolves each import by namespace against registered providers and the
standard `spectest` descriptors. `check_imports` accepts a single provider.
Both report the first mismatch in import order. This can differ from the
reference interpreter's script runner, which resolves all names first.
The runner skips providers with start functions. When an earlier call could
have grown a table or memory, it can still report a missing export.

With the reference assembler, `check_typed_imports` can compare an import-only
consumer with a closed provider whose declarations and initializers the checker
understands. The comparison accounts for recursive group boundaries, member
positions and declared supertypes across modules. `check_reexports` also
checks one intermediate module that imports and re-exports these bindings.
It compares the consumer's requirements with the original exported types,
which can be more specific than the intermediate module's declarations.
These checks inspect descriptors without instantiating the modules.
For execution, the runner supplies the standard `spectest` globals and
no-op print functions. It can also supply a fresh `spectest` memory or table
on first use. For a consumer that imports only storage from a single provider,
`check_segment_bounds` checks active element segments before active data
segments. Neither module may have a start function. If imported storage may
have grown, the check uses the declared minimum and maximum. A segment
ending at or below the minimum always fits; one ending beyond the maximum
always traps. If the first possible trap depends on the current size, the
check returns `Unsupported`. This check does not apply segment writes.
For one consumer that imports only memories from closed providers, the driver
can replay earlier provider calls, apply the consumer's active segments in
order, and copy memory changes between instances after each call, including
calls that trap. This path excludes start functions, growth and repeated
imports from the same provider. A separate six-assertion test checks writes
before traps in both directions and overlapping active segments.

For shared globals, the runner groups a fresh provider and one consumer
into one linked instance. Calls and reads addressed to the provider use
the consumer's re-exports in the original action order. This requires an
unambiguous route for each provider action and excludes earlier calls,
additional consumers and start functions.

For scripts with several connected modules, `link_state` can combine up to
128 modules into one instance. Imports and re-exports share storage. The
runner invokes each module's initializer in script order, applying active
segments before the start function. This lets later calls observe earlier
writes, including writes before a trap. When a new import depends on memory
growth, the initializer checks the live size. The runner counts previously
skipped calls only when the entire replay of the connected modules passes.

The [driver](tests/src/core_driver.rt)
validates the bytes and runs each sequence of calls on the same instance.
The driver passes `f32` and `f64` values as raw bits. The runner compares those bits
exactly unless the assertion specifies a canonical or arithmetic NaN.

The runner also reads the Core 3.0 text, binary and validation rules in `specification/wasm-3.0/` at the same commit. It checks the scanner against 163 scalar and 256 SIMD spellings and checks that the validator accepts all 140 scalar numeric signatures and 256 SIMD signatures. It rejects 4,132 variants, each with one argument or result changed to another supported value type. It checks the error kind and offset for all 59 reserved primary bytes and 26 unassigned subopcodes across `fb`, `fc` and `fd`. These generated checks run separately from the official assertion counts.

The driver gives each call a budget of 16,000,000 to cover the million-step
tail recursion tests. The library's default budget stays at 1,000,000. An `assert_exhaustion`
for `call stack exhausted` passes only when the interpreter reports `FrameLimit`.

The runner checks totals for the top-level files and each of the seven
subdirectories, including SIMD, GC and bulk memory. Each file gets pass,
failure and skip counts. Every skip includes its line
and reason, such as an unsupported instruction, a linking requirement or a
host limit. Skips do not count as passes. A failed assertion, a missing
assertion or an unexpected conversion error fails the run. The runner also
fails if it skips any of the 61,359 assertions that passed with WABT 1.0.36
at the pinned revision. `requiredLines` lists their inclusive source line
ranges. With the reference assembler, every skip fails the run. The runner
requires all 62,804 assertions, including 1,996 `assert_malformed`,
2,765 `assert_invalid`, 206 `assert_unlinkable` and 55 `assert_uninstantiable`
cases. These tests cover the pinned scripts. The formal claims remain limited
to the model and contracts described above.

## What is trusted

The claim is about native code, so it has the limits of [the compiler's theorem](../../compiler/backend/refinement/README.md#limits) and [its trusted base](../../docs/THREAT_MODEL.md#what-is-trusted). The interpreter may abort for lack of stack or memory, and nothing bounds its time.

The linker checks the output with the same validator. The proof of output validity does not establish that replacing the imports preserves the semantics of two linked instances.

It also trusts the model itself: that `logic/wasm` says what the Core specification says for this profile. No proof connects the two. Browsers, Node and Wasmtime are different implementations, and [`tests/compare.mjs`](tests/compare.mjs) only compares this interpreter with Node and Wasmtime on its own calls.

## With the compiler's checker

The compiler's [output checker](../../logic/wasm-output/README.md) relates the emitted zlib module to returning MIR runs in this same model. Its claim and the interpreter's compose only when all of these agree:

- **The byte list.** Both are about one exact list. The checker calls `validate` on the bytes the compiler is about to write. The host must load those same bytes.
- **The model's revision.** Both libraries are built against the same `logic/wasm`. A change to a rule or a signature there is a change to both claims.
- **Export identities.** An export is a name, and the model's `Exported` finds its function through the module's export list. The interpreter runs whatever the bytes map a name to. Two exports with one signature can be swapped and stay valid, so the checker has to compare each name's function with the one the compiler meant, and reject a mismatch. That test belongs to the checker's library and is not in this crate.
- **The ABI.** Arguments and results are the bits of `i32` and `i64` values. What a pointer, a length or a status means is the checker's claim, with the layout of the stack, the heap and the statics.
- **Host assumptions.** The checker's claim assumes what the host wrote before a call and how much memory it grew. Those have to be the `write_memory` and `grow_memory` calls actually made, within the limits above. The checker's claim is that a run exists, and this interpreter may still stop early at a limit or its budget.
