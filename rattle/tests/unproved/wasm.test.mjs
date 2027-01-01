// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import test from "node:test";
import { runInNewContext } from "node:vm";
import { constants, deflateSync, inflateSync } from "node:zlib";

const compiler = resolve(process.env.RATTLE ?? "build/rattle");

function compareNative(t, source, call, expected, name, extraCore = "", options = []) {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-compare-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const app = join(cwd, "app.rt");
    const output = join(cwd, "native");
    writeFileSync(app, source + `fn main() -> u8 { (${call}) as u8 }\n`);
    const native = spawnSync(compiler, [
        "build", "--unproved", "--crate-name", "app", "--library-crates", "core",
        "--output", output, `core=${resolve("library/core/src/lib.rt")}`, "app=app.rt,core",
    ], { cwd, encoding: "utf8" });
    assert.ifError(native.error);
    assert.equal(native.status, 0, native.stderr);
    assert.equal(spawnSync(output).status, expected);
    writeFileSync(app, `#![targets("wasm-js")]\n${source}`);
    writeFileSync(join(cwd, "core.rt"), readFileSync("examples/zlib/wasm/core.rt", "utf8") + extraCore);
    const wasm = spawnSync(compiler, [
        "build", "--unproved", "--target", "wasm-js", ...options, "--wasm-export", name,
        "--crate-name", "app", "--library-crates", "core", "--output", "out.wasm",
        "core=core.rt", "app=app.rt,core",
    ], { cwd, encoding: "utf8" });
    assert.ifError(wasm.error);
    assert.equal(wasm.status, 0, wasm.stderr);
    const module = new WebAssembly.Module(readFileSync(join(cwd, "out.wasm")));
    return new WebAssembly.Instance(module).exports[name];
}

test("generic tuple swaps preserve both layouts across native and Wasm calls", t => {
    const swapped = compareNative(t, `
fn swap<A, B>(pair: (A, B)) -> (B, A) { (pair.1, pair.0) }
pub fn swapped(x: u32, y: u32) -> u32 {
    let (a, b) = swap((x as u8, y));
    let (c, d) = swap((x, y as u64));
    a * 10 + b as u32 + c as u32 * 2 + d
}
`, "swapped(3, 7)", 90, "swapped");
    assert.equal(swapped(3, 7), 90);
    assert.equal(swapped(255, 65536), 786942);
});

test("generic alignment follows the concrete element type", t => {
    const alignment = compareNative(t, `
pub fn alignment() -> usize {
    core::mem::align_of::<u8>() * 10 + core::mem::align_of::<u32>()
}
`, "alignment()", 14, "alignment", `
pub mod mem {
    #[intrinsic = "align_of"]
    pub fn align_of<T>() -> usize;
}
`);
    assert.equal(alignment(), 14);
});

test("word rotations wrap the amount and bit counts include zero", t => {
    const bits = compareNative(t, `
pub fn bits(x: u32, n: u32) -> u32 {
    x.rotate_left(n).trailing_zeros() + x.rotate_right(n).leading_zeros() * 2 + x.count_ones()
}
`, "bits(1, 33)", 2, "bits", `
#[intrinsic = "rotate_left"]
fn rotate_left<T>(value: T, amount: u32) -> T;
#[intrinsic = "rotate_right"]
fn rotate_right<T>(value: T, amount: u32) -> T;
#[intrinsic = "count_ones"]
fn count_ones<T>(value: T) -> T;
#[intrinsic = "trailing_zeros"]
fn trailing_zeros<T>(value: T) -> T;
impl u32 {
    pub fn rotate_left(self, n: u32) -> u32 { rotate_left(self, n) }
    pub fn rotate_right(self, n: u32) -> u32 { rotate_right(self, n) }
    pub fn leading_zeros(self) -> u32 { leading_zeros(self) }
    pub fn trailing_zeros(self) -> u32 { trailing_zeros(self) }
    pub fn count_ones(self) -> u32 { count_ones(self) }
}
`);
    assert.equal(bits(1, 33), 2);
    assert.equal(bits(0, 0), 96);
    assert.equal(bits(-1, 32), 32);
    assert.equal(bits(0x80000000, 1), 3);
});

test("bit reversal moves both endpoints and the middle pair", t => {
    const reverse = compareNative(t, `
pub fn reverse(x: u32) -> u32 { x.reverse_bits() }
`, "reverse(2147483648)", 1, "reverse", `
#[intrinsic = "reverse_bits"]
fn reverse_bits<T>(x: T) -> T;
impl u32 {
    pub fn reverse_bits(self) -> u32 { reverse_bits(self) }
}
`);
    assert.equal(reverse(0x80000000), 1);
    assert.equal(reverse(1), -2147483648);
    assert.equal(reverse(0x8000), 0x10000);
    assert.equal(reverse(0x01234567) >>> 0, 0xe6a2c480);
});

test("byte swaps retain the high bit of every byte", t => {
    const swap = compareNative(t, `
pub fn swap(x: u32) -> u32 { x.swap_bytes() }
`, "swap(2147483648)", 128, "swap", `
#[intrinsic = "swap_bytes"]
fn swap_bytes<T>(x: T) -> T;
impl u32 {
    pub fn swap_bytes(self) -> u32 { swap_bytes(self) }
}
`);
    assert.equal(swap(0x80000000), 128);
    assert.equal(swap(0x1280feff) >>> 0, 0xfffe8012);
    assert.equal(swap(0), 0);
});

test("saturating word arithmetic clamps before narrowing", t => {
    const sat = compareNative(t, `
pub fn sat(x: u32, y: u32, op: u32) -> u32 {
    if op == 0 { x.saturating_add(y) }
    else if op == 1 { x.saturating_sub(y) }
    else { x.saturating_mul(y) }
}
`, "sat(4294967295, 2, 2) >> 24", 255, "sat", `
#[intrinsic = "saturating_add"]
fn saturating_add<T>(x: T, y: T) -> T;
#[intrinsic = "saturating_sub"]
fn saturating_sub<T>(x: T, y: T) -> T;
#[intrinsic = "saturating_mul"]
fn saturating_mul<T>(x: T, y: T) -> T;
impl u32 {
    pub fn saturating_add(self, y: u32) -> u32 { saturating_add(self, y) }
    pub fn saturating_sub(self, y: u32) -> u32 { saturating_sub(self, y) }
    pub fn saturating_mul(self, y: u32) -> u32 { saturating_mul(self, y) }
}
`);
    assert.equal(sat(-1, 2, 2), -1);
    assert.equal(sat(-1, -1, 2), -1);
    assert.equal(sat(-1, 1, 0), -1);
    assert.equal(sat(1, 2, 1), 0);
    assert.equal(sat(7, 6, 2), 42);
    assert.equal(sat(-1, 1, 1), -2);
});

test("signed min and max compare before taking a wrapping magnitude", t => {
    const magnitude = compareNative(t, `
pub fn magnitude(x: i32, low: i32, high: i32) -> i32 {
    x.max(low).min(high).wrapping_abs()
}
`, "magnitude(-100, -42, 10)", 42, "magnitude", `
#[intrinsic = "min"]
fn min<T>(x: T, y: T) -> T;
#[intrinsic = "max"]
fn max<T>(x: T, y: T) -> T;
#[intrinsic = "wrapping_abs"]
fn wrapping_abs<T>(x: T) -> T;
impl i32 {
    pub fn min(self, y: i32) -> i32 { min(self, y) }
    pub fn max(self, y: i32) -> i32 { max(self, y) }
    pub fn wrapping_abs(self) -> i32 { wrapping_abs(self) }
}
`);
    assert.equal(magnitude(-100, -42, 10), 42);
    assert.equal(magnitude(30, -42, 10), 10);
    assert.equal(magnitude(-2147483648, -2147483648, 10), -2147483648);
});

test("signed saturation follows the sign of the wide result", t => {
    const sat = compareNative(t, `
pub fn sat(x: i32, y: i32, op: u32) -> i32 {
    if op == 0 { x.saturating_add(y) }
    else if op == 1 { x.saturating_sub(y) }
    else { x.saturating_mul(y) }
}
`, "sat(-2147483648, -1, 2) >> 24", 127, "sat", `
#[intrinsic = "saturating_add"]
fn saturating_add<T>(x: T, y: T) -> T;
#[intrinsic = "saturating_sub"]
fn saturating_sub<T>(x: T, y: T) -> T;
#[intrinsic = "saturating_mul"]
fn saturating_mul<T>(x: T, y: T) -> T;
impl i32 {
    pub fn saturating_add(self, y: i32) -> i32 { saturating_add(self, y) }
    pub fn saturating_sub(self, y: i32) -> i32 { saturating_sub(self, y) }
    pub fn saturating_mul(self, y: i32) -> i32 { saturating_mul(self, y) }
}
`);
    assert.equal(sat(-2147483648, -1, 2), 2147483647);
    assert.equal(sat(-2147483648, 2, 2), -2147483648);
    assert.equal(sat(2147483647, 1, 0), 2147483647);
    assert.equal(sat(-2147483648, 1, 1), -2147483648);
    assert.equal(sat(-7, 6, 2), -42);
});

test("a borrowed array element updates only its own word", t => {
    const update = compareNative(t, `
fn change(x: &mut u32) { *x = *x + 1; }
pub fn update(x: u32, i: u32) -> u32 {
    let mut words = [x, 7u32];
    change(&mut words[i as usize]);
    words[0] * 10 + words[1]
}
`, "update(3, 0)", 47, "update");
    assert.equal(update(3, 0), 47);
    assert.equal(update(3, 1), 38);
    assert.throws(() => update(3, 2), WebAssembly.RuntimeError);
});

test("an internal word slice indexes in elements and checks its length", t => {
    const update = compareNative(t, `
fn change(words: &mut [u32], i: usize) { words[i] = 11; }
pub fn update(i: u32) -> u32 {
    let mut words = [3u32, 7u32];
    change(&mut words, i as usize);
    words[0] * 10 + words[1]
}
`, "update(1)", 41, "update");
    assert.equal(update(0), 117);
    assert.equal(update(1), 41);
    assert.throws(() => update(2), WebAssembly.RuntimeError);
});

test("repeated words fill a non-power-of-two array without aliasing", t => {
    const repeat = compareNative(t, `
pub fn repeat(x: u32) -> u32 {
    let mut words = [x; 7];
    words[1] = 2;
    words[0] ^ words[1] ^ words[3] ^ words[6]
}
`, "repeat(40)", 42, "repeat");
    assert.equal(repeat(40), 42);
    assert.equal(repeat(0x12345678), 0x1234567a);
});

test("word arithmetic returns both halves and propagates carries and borrows", t => {
    const limbs = compareNative(t, `
pub fn limbs(x: u32, y: u32) -> u32 {
    let (low, high) = x.carrying_mul_add(y, x, y);
    let (sum, carry) = low.carrying_add(y, true);
    let (diff, borrow) = high.borrowing_sub(x, carry);
    sum ^ diff ^ (borrow as u32)
}
`, "limbs(4, 7) & 255", 210, "limbs", `
#[intrinsic = "overflowing_add"]
fn add<T, Pair>(x: T, y: T, carry: bool) -> Pair;
#[intrinsic = "overflowing_sub"]
fn sub<T, Pair>(x: T, y: T, borrow: bool) -> Pair;
#[intrinsic = "widening_mul"]
fn mul<T, Pair>(x: T, y: T, carry: T, term: T) -> Pair;
impl u32 {
    pub fn carrying_add(self, y: u32, carry: bool) -> (u32, bool) { add(self, y, carry) }
    pub fn borrowing_sub(self, y: u32, borrow: bool) -> (u32, bool) { sub(self, y, borrow) }
    pub fn carrying_mul_add(self, y: u32, carry: u32, term: u32) -> (u32, u32) {
        mul(self, y, carry, term)
    }
}
`);
    assert.equal(limbs(4, 7), -46);
    assert.equal(limbs(-1, -1), 1);
    assert.equal(limbs(0, 0), 1);
});

test("word selection and transmutation preserve the sign bit", t => {
    const choose = compareNative(t, `
pub fn choose(x: u32, y: u32) -> i32 {
    unsafe {
        let picked = core::operations::select(x > y, x, y);
        core::operations::transmute(picked)
    }
}
`, "choose(42, 7)", 42, "choose", `
pub mod operations {
    #[intrinsic = "select"]
    pub unsafe fn select<T>(condition: bool, if_true: T, if_false: T) -> T;
    #[intrinsic = "transmute"]
    pub unsafe fn transmute<From, To>(value: From) -> To;
}
`);
    assert.equal(choose(42, 7), 42);
    assert.equal(choose(0, 0x80000000), -2147483648);
    assert.equal(choose(-1, 0), -1);
});

test("a MaybeUninit word can be written before its first read", t => {
    const read = compareNative(t, `
pub fn read(x: u32) -> u32 {
    let mut room = core::mem::MaybeUninit::<u32>::uninit();
    let p = room.as_mut_ptr();
    unsafe { *p = x; *p }
}
`, "read(42)", 42, "read", `
#[lang = "maybe_uninit"]
pub struct Room<T>;
#[intrinsic = "uninit"]
unsafe fn uninit<T>() -> T;
pub mod mem {
    #[derive_where(Drop)]
    #[repr(transparent)]
    pub struct MaybeUninit<T>(crate::Room<T>);
    impl<T> MaybeUninit<T> {
        pub fn uninit() -> Self { MaybeUninit(unsafe { crate::uninit() }) }
        pub fn as_mut_ptr(&mut self) -> *mut T { self as *mut Self as *mut T }
    }
}
`);
    assert.equal(read(42), 42);
    assert.equal(read(-1), -1);
});

test("unaligned raw word accesses preserve adjacent bytes", t => {
    const load = compareNative(t, `
pub fn load(x: u32) -> u32 {
    let mut bytes = [1u8; 6];
    let p = (&raw mut bytes[1]) as *mut u32;
    unsafe { core::operations::store_unaligned(p, x); }
    let word = unsafe { core::operations::load_unaligned(p as *const u32) };
    word ^ (bytes[0] as u32 + bytes[5] as u32)
}
`, "load(40)", 42, "load", `
pub mod operations {
    #[intrinsic = "load_unaligned"]
    pub unsafe fn load_unaligned<T>(source: *const T) -> T;
    #[intrinsic = "store_unaligned"]
    pub unsafe fn store_unaligned<T>(target: *mut T, value: T);
}
`);
    assert.equal(load(40), 42);
    assert.equal(load(0x81234567), 0x81234567 ^ 2);
});

test("a nonoverlapping copy stays independent of subsequent writes", t => {
    const copy = compareNative(t, `
pub fn copy(x: u32) -> u32 {
    let mut src = x;
    let mut dst = 0u32;
    unsafe { core::operations::copy_nonoverlapping(&mut dst, &src, 4); }
    src = 1;
    dst ^ src
}
`, "copy(43)", 42, "copy", `
pub mod operations {
    #[intrinsic = "copy_nonoverlapping"]
    pub unsafe fn copy_nonoverlapping<T>(target: *mut T, source: *const T, bytes: usize);
}
`);
    assert.equal(copy(43), 42);
    assert.equal(copy(-1), -2);
});

test("a nonreturning allocation failure traps only on the failing branch", t => {
    const probe = compareNative(t, `
fn fail() -> ! { core::process::abort() }
pub fn probe(n: u32) -> u32 {
    if n == 0 { fail() } else { n }
}
`, "probe(42)", 42, "probe", `
pub mod process {
    pub fn abort() -> ! { super::abort() }
}
`);
    assert.equal(probe(42), 42);
    assert.throws(() => probe(0), WebAssembly.RuntimeError);
});

test("a generic allocation result carries a pointer or an empty error", t => {
    const probe = compareNative(t, `
struct Failed;
enum Outcome<T, E> { Ok(T), Err(E) }
fn resize(p: *mut u32, n: u32) -> Outcome<*mut u32, Failed> {
    if n == 0 { Outcome::Err(Failed) } else { Outcome::Ok(p) }
}
pub fn probe(n: u32) -> u32 {
    let mut x = 42u32;
    match resize(&raw mut x, n) {
        Outcome::Ok(p) => unsafe { *p },
        Outcome::Err(Failed) => 7,
    }
}
`, "probe(1)", 42, "probe");
    assert.equal(probe(0), 7);
    assert.equal(probe(1), 42);
});

test("nested enum payloads retain their discriminants across calls", t => {
    const score = compareNative(t, `
enum Value { Empty, Pair(u32, u32) }
enum ResultValue { Error(u32), Ok(Value) }
fn make(x: u32) -> ResultValue {
    if x == 0 { ResultValue::Error(5) }
    else if x == 1 { ResultValue::Ok(Value::Empty) }
    else { ResultValue::Ok(Value::Pair(x, 2)) }
}
pub fn score(x: u32) -> u32 {
    match make(x) {
        ResultValue::Error(n) => n,
        ResultValue::Ok(Value::Empty) => 7,
        ResultValue::Ok(Value::Pair(a, b)) => a * 10 + b,
    }
}
`, "score(4)", 42, "score");
    assert.deepEqual([score(0), score(1), score(4)], [5, 7, 42]);
});

test("nested word records survive a call and a borrowed field write", t => {
    const score = compareNative(t, `
struct Pair { x: u32, y: u32 }
struct Entry { pair: Pair, count: u32 }
fn change(entry: &mut Entry) { entry.pair.y = entry.count; }
fn make(x: u32) -> Entry { Entry { pair: Pair { x, y: 0 }, count: 2 } }
pub fn score(x: u32) -> u32 {
    let mut entry = make(x);
    change(&mut entry);
    let Entry { pair: Pair { x, y }, count: _ } = entry;
    x * 10 + y
}
`, "score(4)", 42, "score");
    assert.equal(score(4), 42);
    assert.equal(score(0), 2);
});

test("a zero-sized allocator keeps a generic header at offset zero", t => {
    const count = compareNative(t, `
trait Allocator {}
struct Global;
impl Allocator for Global {}
struct Header<T> { capacity: usize, value: T }
#[repr(C)]
struct Buffer<T, A: Allocator> { header: Header<T>, alloc: A }
fn marker<A: Allocator>(_a: &A) -> u32 { 1 }
fn read<A: Allocator>(b: &Buffer<u32, A>) -> u32 {
    b.header.value + b.header.capacity as u32 * marker(&b.alloc)
}
pub fn count(x: u32) -> u32 {
    let b = Buffer { header: Header { capacity: 5, value: x }, alloc: Global };
    let result = read(&b);
    let Buffer { header: Header { capacity: _, value: _ }, alloc: Global } = b;
    result
}
`, "count(37)", 42, "count");
    assert.equal(count(37), 42);
});

test("static trait calls select the method by its declared index", t => {
    const score = compareNative(t, `
trait Score {
    fn base(&self) -> u32;
    fn bonus(&self, n: u32) -> u32;
}
impl Score for u32 {
    fn base(&self) -> u32 { *self }
    fn bonus(&self, n: u32) -> u32 { *self * n }
}
fn compute<T: Score>(x: &T) -> u32 { x.base() + x.bonus(5) }
pub fn score(x: u32) -> u32 { compute(&x) }
`, "score(7)", 42, "score");
    assert.equal(score(7), 42);
    assert.equal(score(0), 0);
});

test("moving owners runs each destructor once on the borrowed counter", t => {
    const trace = compareNative(t, `
struct Owner<'a> { trace: &'a mut u32, value: u32 }
impl Drop for Owner<'_> {
    fn drop(&mut self) { *self.trace = *self.trace * 10 + self.value; }
}
fn consume(_owner: Owner<'_>) {}
pub fn trace(x: u32, y: u32) -> u32 {
    let mut n = 0;
    let first = Owner { trace: &mut n, value: x };
    consume(first);
    consume(Owner { trace: &mut n, value: y });
    n
}
`, "trace(4, 2)", 42, "trace");
    assert.equal(trace(4, 2), 42);
    assert.equal(trace(1, 9), 19);
});

test("the allocator can take the address of a read-only byte record", t => {
    const read = compareNative(t, `
struct Ledger(u8);
unsafe impl core::marker::Sync for Ledger {}
static LEDGER: Ledger = Ledger(42);
pub fn read() -> u32 {
    let ledger = &LEDGER;
    unsafe { *((ledger as *const Ledger) as *const u8) as u32 }
}
`, "read()", 42, "read", `
pub mod marker {
    #[lang = "sync"]
    pub unsafe trait Sync {}
}
`, ["--wasm-persistent"]);
    assert.equal(read(), 42);
});

test("a writable static starts once and survives exported calls", t => {
    const add = compareNative(t, `
use core::cell::UnsafeCell;
struct Counter(UnsafeCell<u32>);
unsafe impl core::marker::Sync for Counter {}
static STATE: Counter = Counter(UnsafeCell::new(37));
pub fn add(x: u32) -> u32 {
    let p = STATE.0.get();
    unsafe { *p = *p + x; *p }
}
`, "add(5)", 42, "add", `
pub mod marker {
    #[lang = "sync"]
    pub unsafe trait Sync {}
}
pub mod cell {
    #[lang = "unsafe_cell"]
    pub struct UnsafeCell<T>(T);
    impl<T> UnsafeCell<T> {
        pub const fn new(x: T) -> Self { UnsafeCell(x) }
        pub fn get(&self) -> *mut T { (&raw const self.0) as *mut T }
    }
}
`, ["--wasm-persistent"]);
    assert.equal(add(5), 42);
    assert.equal(add(7), 49);
});

test("source-only Wasm exports without main", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-wasm-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const output = join(cwd, "library.wasm");
    writeFileSync(join(cwd, "core.rt"), `#![targets("wasm-js")]
#[lang = "prelude"] pub mod prelude {}
pub fn plus_one(n: u32) -> u32 { n + 1 }
`);
    writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]
fn twice(n: u32) -> u32 { n * 2 }
pub fn add(a: i32, b: i32) -> i32 { a + b }
pub fn odd(n: u32) -> u32 { core::plus_one(twice(n)) }
pub fn unused(n: u64) -> u64 { n }
pub fn high() -> usize { 4294967295 }
pub fn low() -> isize { -2147483648 }
const fn width() -> usize { if !0usize == 0xffff_ffff { 4 } else { 8 } }
const BYTES: usize = width();
pub fn word_bytes() -> usize { BYTES }
static COUNTER: u32 = 123;
pub fn read_counter() -> u32 { COUNTER }
pub fn difference(a: u32, b: u32) -> u32 { a - b }
pub fn sum(a: u32, b: u32) -> u32 { a + b }
pub fn safe(n: u32) -> u32 { twice(n & 0x7fffffff) }
pub fn risk(n: u32) -> u32 { twice(n | 0x7fffffff) }
pub fn carry(mut n: u32) -> u32 {
    let mut x = 1;
    while n != 0 { x = twice(x); n -= 1; }
    x
}
fn select(n: u32) -> u32 {
    if n == 0 { return 9; }
    if n == 1 { return 7; }
    n + 1
}
pub fn pair(n: u32) -> u32 { select(n) + select(0) }
pub fn product(a: i32, b: i32) -> i32 { a * b }
pub fn unsigned_product(a: u32, b: u32) -> u32 { a * b }
pub fn square_next(n: u32) -> u32 {
    let x = n as u64 + 1;
    (x * x) as u32
}
pub fn mask(n: i32) -> i32 { (n & 255) ^ 128 }
pub fn signed(n: usize) -> i32 { n as i32 }
pub fn shift(n: i32) -> i32 { n >> 8 }
pub fn bit(n: i32) -> u32 { 1u32 << n }
pub fn high_byte(n: u32) -> u32 { n >> 24 }
pub fn quotient(a: i32, b: i32) -> i32 { a / b }
pub fn unsigned_quotient(a: u32, b: u32) -> u32 { a / b }
pub fn remaining(length: usize, index: usize) -> usize { length - index - 1 }
pub fn chunks(x: u32) -> u32 { x / 1 + (x / 2147483648) }
pub fn shared(x: u32, y: u32) -> u32 { (x ^ y) / 8 + (x ^ y) / 4 }
pub fn scan(mut x: u32, scale: u32, mut n: u32) -> u32 {
    let mut sum = 0;
    while n != 0 {
        sum += (scale / 16) ^ (x / 4);
        if x == 0 { break; }
        x -= 1;
        sum += x / 4;
        n -= 1;
    }
    sum
}
pub fn maybe_divide(x: u32, d: u32, mut n: u32) -> u32 {
    let mut result = 0;
    while n != 0 { result += x / d; n -= 1; }
    result
}
pub fn unsupported(n: u32) -> u32 { n % 2 }
pub fn reachable(n: u32) -> u32 { unsupported(n) }
unsafe extern "Rattle" { pub safe fn platform() -> i32; }
pub fn indirect_user() -> i32 { platform() }
fn increment(x: i32) -> i32 { x + 1 }
fn apply(f: fn(i32) -> i32, x: i32) -> i32 { f(x) }
pub fn callback(x: i32) -> i32 { apply(increment, x) }
pub fn choose(x: i32) -> i32 { if x < 0 { increment(x) } else { x } }
pub fn order(x: u32, y: u32) -> u32 {
    if x > y { 2 } else if x == y { 1 } else { 0 }
}
pub fn countdown(mut n: u32) -> u32 {
    let mut count = 0;
    while n > 0 { n -= 1; count += 1; }
    count
}
pub fn route(mut x: u32) -> u32 {
    loop {
        if x <= 2 {
            match x {
                0 => { x = 1; continue; }
                1 => { x = 42; break; }
                _ => return 17,
            }
        }
        return 99;
    }
    x
}
pub fn classify(x: i32) -> i32 {
    match x {
        -1 | 3 => increment(x),
        -2147483648 => 7,
        _ => x,
    }
}
pub fn nested(x: u32, y: u32) -> u32 {
    let n = match x {
        0 => match y { 1 => 40, _ => 20 },
        1 => 10,
        _ => return 0,
    };
    n + 2
}
pub fn is_zero(n: u32) -> bool { n == 0 }
pub fn check(skip: bool, n: u32) {
    if skip { return; }
    let _ = n - 1;
}
pub fn guarded(n: u32) -> u32 {
    check(is_zero(n), n);
    if is_zero(n) || (n - 1 == 0 && n + 1 == 2) { 42 } else { 17 }
}
pub fn joined(n: i32) -> i32 {
    let value;
    'done: {
        if n >= 0 { value = 10; break 'done; }
        value = n;
    }
    value + 32
}
pub const fn labeled(mut n: u32) -> u32 {
    let value = 'outer: loop {
        let mut left = 2u32;
        while left > 0 {
            match n {
                0 => break 'outer 10,
                1 => { n = 0; left = 0; continue 'outer; }
                2 => break,
                _ => { left -= 1; continue; }
            }
        }
        break left;
    };
    value + 32
}
const OUTER: u32 = labeled(1);
pub fn interpreted() -> u32 { OUTER }
pub fn nested_unsupported(x: u32) -> u32 { if x != 0 { unsupported(x) } else { 0 } }
pub fn distance(a: u32, b: u32) -> u32 { if a < b { b - a } else { a - b } }
pub fn backward(a: u32, b: u32) -> u32 { if a < b { a - b } else { b - a } }
pub fn restated(mut a: u32, b: u32) -> u32 {
    if a < b { a = b + 1; b - a } else { 0 }
}
pub fn raised(a: u32, b: u32) -> u32 { if a < b { a + 1 } else { 0 } }
pub fn bumped(a: u32, b: u32) -> u32 { if a <= b { a + 1 } else { 0 } }
pub fn counted(limit: u32) -> u32 {
    let mut i = 0;
    while i < limit { i += 1; }
    i
}
pub fn scaled(n: u32) -> u32 {
    if n > 1000 { return 0; }
    n * 4096 + 7
}
pub fn spread(n: u32) -> u32 {
    if n > 2000000 { return 0; }
    n * 4096 + 7
}
pub fn packed(n: u32) -> u32 { 10 * n + 5 }
pub fn beyond(n: u32) -> u32 { 10 * n + 6 }
pub fn summed(limit: u32) -> u32 {
    if limit > 1000 { return 0; }
    let mut total = 0;
    let mut i = 0;
    while i < limit { total += i; i += 1; }
    total
}
pub fn doubled(rounds: u32) -> u32 {
    let mut n = 1;
    let mut i = 0;
    while i < rounds { n *= 2; i += 1; }
    n
}
pub fn scaled_product(u: u32, v: u32) -> u32 {
    let xx = u * u;
    let yy = v * v;
    if xx + yy > 67108864 { return 0; }
    (u * v) >> 11
}
pub fn repeated(mut a: u32, b: u32) -> u32 {
    if b <= a {
        let mut n = 0;
        while n < 2 { a = a - b; n += 1; }
    }
    a
}
`);

    function build(names, failure, threads = 4, options = []) {
        const result = spawnSync(compiler, [
            "build", "--unproved", "--target", "wasm-js", "--threads", String(threads),
            "--crate-name", "app", "--library-crates", "core", "--output", output,
            ...options, ...names.flatMap(name => ["--wasm-export", name]),
            "core=core.rt", "app=app.rt,core",
        ], { cwd, encoding: "utf8" });
        assert.ifError(result.error);
        if (failure) {
            assert.notEqual(result.status, 0);
            assert.match(result.stderr, failure);
            assert.equal(existsSync(output), false);
            return;
        }
        assert.equal(result.status, 0, result.stderr);
        assert.match(result.stderr, /no theorem covers it/);
        const bytes = readFileSync(output);
        assert(WebAssembly.validate(bytes));
        const module = new WebAssembly.Module(bytes);
        assert.deepEqual(WebAssembly.Module.imports(module), []);
        assert.deepEqual(WebAssembly.Module.exports(module), names.map(name => ({ name, kind: "function" })));
        return new WebAssembly.Instance(module).exports;
    }

    const both = build(["add", "odd"]);
    assert.equal(both.add(-7, 49), 42);
    assert.equal(both.odd(20), 41);
    assert.equal(both.odd(0x7fffffff) >>> 0, 0xffffffff);
    assert.throws(() => both.add(0x7fffffff, 1), WebAssembly.RuntimeError);
    assert.throws(() => both.add(-0x80000000, -1), WebAssembly.RuntimeError);
    assert.throws(() => both.odd(0x80000000), WebAssembly.RuntimeError);
    const parallel = readFileSync(output);
    build(["add", "odd"], undefined, 1);
    assert.deepEqual(readFileSync(output), parallel);
    assert.equal(build(["odd"]).odd(3), 7);
    const limits = build(["high", "low", "word_bytes", "difference", "mask"]);
    assert.equal(limits.high() >>> 0, 0xffffffff);
    assert.equal(limits.low(), -0x80000000);
    assert.equal(limits.word_bytes(), 4);
    assert.equal(limits.difference(100, 58), 42);
    assert.throws(() => limits.difference(0, 1), WebAssembly.RuntimeError);
    assert.equal(limits.mask(0x1aa), 42);
    const { signed, shift, bit, high_byte } = build(["signed", "shift", "bit", "high_byte"]);
    assert.equal(signed(0x7fffffff), 0x7fffffff);
    assert.throws(() => signed(0x80000000), WebAssembly.RuntimeError);
    assert.equal(shift(-257), -2);
    assert.equal(bit(31) >>> 0, 0x80000000);
    assert.throws(() => bit(-1), WebAssembly.RuntimeError);
    assert.throws(() => bit(32), WebAssembly.RuntimeError);
    assert.equal(high_byte(0xff000000), 255);
    const { product, unsigned_product } = build(["product", "unsigned_product"]);
    assert.equal(product(-0x40000000, 2), -0x80000000);
    assert.throws(() => product(-0x80000000, -1), WebAssembly.RuntimeError);
    assert.throws(() => product(-0x40000001, 2), WebAssembly.RuntimeError);
    assert.equal(unsigned_product(65535, 65537) >>> 0, 0xffffffff);
    assert.throws(() => unsigned_product(65536, 65536), WebAssembly.RuntimeError);
    const { square_next } = build(["square_next"]);
    assert.equal(square_next(65534) >>> 0, 65535 ** 2);
    assert.throws(() => square_next(65535), WebAssembly.RuntimeError);
    assert.throws(() => square_next(0xffffffff), WebAssembly.RuntimeError);
    const { quotient, unsigned_quotient } = build(["quotient", "unsigned_quotient"]);
    assert.equal(quotient(-7, 2), -3);
    assert.equal(quotient(-0x80000000, 1), -0x80000000);
    assert.equal(unsigned_quotient(0xffffffff, 65535), 65537);
    assert.throws(() => quotient(-0x80000000, -1), WebAssembly.RuntimeError);
    assert.throws(() => quotient(1, 0), WebAssembly.RuntimeError);
    assert.throws(() => unsigned_quotient(1, 0), WebAssembly.RuntimeError);
    const { distance } = build(["distance"]);
    const unchecked = readFileSync(output).length;
    assert.equal(distance(3, 10), 7);
    assert.equal(distance(10, 3), 7);
    assert.equal(distance(0, 0xffffffff) >>> 0, 0xffffffff);
    assert.equal(distance(0xffffffff, 0) >>> 0, 0xffffffff);
    const { backward } = build(["backward"]);
    assert(unchecked < readFileSync(output).length);
    assert.equal(backward(5, 5), 0);
    assert.throws(() => backward(3, 10), WebAssembly.RuntimeError);
    assert.throws(() => backward(10, 3), WebAssembly.RuntimeError);
    const { restated, repeated } = build(["restated", "repeated"]);
    assert.equal(restated(9, 4), 0);
    assert.throws(() => restated(3, 10), WebAssembly.RuntimeError);
    assert.equal(repeated(8, 3), 2);
    assert.equal(repeated(1, 3), 1);
    assert.throws(() => repeated(5, 3), WebAssembly.RuntimeError);
    const { raised } = build(["raised"]);
    const unguarded = readFileSync(output).length;
    assert.equal(raised(0xfffffffe, 0xffffffff) >>> 0, 0xffffffff);
    assert.equal(raised(7, 7), 0);
    const { bumped } = build(["bumped"]);
    assert(unguarded < readFileSync(output).length);
    assert.equal(bumped(7, 7), 8);
    assert.throws(() => bumped(0xffffffff, 0xffffffff), WebAssembly.RuntimeError);
    assert.equal(build(["counted"]).counted(1000), 1000);
    const { scaled } = build(["scaled"]);
    const ranged = readFileSync(output).length;
    assert.equal(scaled(1000), 4096007);
    assert.equal(scaled(1001), 0);
    const { spread } = build(["spread"]);
    assert(ranged < readFileSync(output).length);
    assert.equal(spread(1048575) >>> 0, 4294963207);
    assert.throws(() => spread(1048576), WebAssembly.RuntimeError);
    const { packed } = build(["packed"]);
    const packedSize = readFileSync(output).length;
    assert.equal(packed(429496729) >>> 0, 0xffffffff);
    assert.throws(() => packed(429496730), WebAssembly.RuntimeError);
    const { beyond } = build(["beyond"]);
    assert(packedSize < readFileSync(output).length);
    assert.equal(beyond(429496728) >>> 0, 4294967286);
    assert.throws(() => beyond(429496729), WebAssembly.RuntimeError);
    const loops = build(["summed", "doubled", "scaled_product"]);
    assert.equal(loops.summed(1000), 499500);
    assert.equal(loops.doubled(31) >>> 0, 0x80000000);
    assert.throws(() => loops.doubled(32), WebAssembly.RuntimeError);
    assert.equal(loops.scaled_product(5000, 5000), 12207);
    assert.equal(loops.scaled_product(8192, 1), 0);
    assert.throws(() => loops.scaled_product(65536, 0), WebAssembly.RuntimeError);
    const names = [
        "choose", "order", "countdown", "route", "classify", "nested",
        "guarded", "joined", "labeled", "interpreted",
    ];
    const flow = build(names);
    assert.equal(flow.choose(-2), -1);
    assert.equal(flow.choose(0), 0);
    assert.equal(flow.choose(0x7fffffff), 0x7fffffff);
    assert.equal(flow.order(0, 0xffffffff), 0);
    assert.equal(flow.order(0x80000000, 0x80000000), 1);
    assert.equal(flow.order(0xffffffff, 0), 2);
    assert.equal(flow.classify(-1), 0);
    assert.equal(flow.classify(3), 4);
    assert.equal(flow.classify(-0x80000000), 7);
    assert.equal(flow.classify(0x7fffffff), 0x7fffffff);
    assert.equal(flow.nested(0, 1), 42);
    assert.equal(flow.nested(0, 2), 22);
    assert.equal(flow.nested(1, 0), 12);
    assert.equal(flow.nested(2, 1), 0);
    assert.equal(flow.guarded(0), 42);
    assert.equal(flow.guarded(1), 42);
    assert.equal(flow.guarded(2), 17);
    assert.equal(flow.guarded(0xffffffff), 17);
    assert.equal(flow.joined(-1), 31);
    assert.equal(flow.joined(0), 42);
    runInNewContext("check()", {
        check() {
            assert.equal(flow.labeled(0), 42);
            assert.equal(flow.labeled(1), 42);
            assert.equal(flow.labeled(1), flow.interpreted());
            assert.equal(flow.labeled(2), 34);
            assert.equal(flow.labeled(3), 32);
            for (const n of [0, 1, 7, 10000]) assert.equal(flow.countdown(n), n);
            for (let i = 0; i < 100; i++) {
                assert.equal(flow.route(0), 42);
                assert.equal(flow.route(1), 42);
                assert.equal(flow.route(2), 17);
                assert.equal(flow.route(3), 99);
            }
        },
    }, { timeout: 3000 });
    const flowBytes = readFileSync(output);
    build(names, undefined, 1);
    assert.deepEqual(readFileSync(output), flowBytes);
    const release = names => build(names, undefined, 4, ["-O3"]);
    const kernels = ["remaining", "chunks", "shared", "scan", "maybe_divide"];
    const baseline = build(kernels);
    const fast = release(kernels);
    for (const n of [0, 1, 2, 8]) {
        for (const x of [0, 1, 4, 31, 101]) {
            assert.equal(fast.scan(x, 0xfedcba98, n), baseline.scan(x, 0xfedcba98, n));
            assert.equal(fast.shared(x, 0xffffffff), baseline.shared(x, 0xffffffff));
        }
    }
    assert.equal(fast.maybe_divide(7, 0, 0), 0);
    assert.throws(() => fast.maybe_divide(7, 0, 1), WebAssembly.RuntimeError);
    assert.equal(fast.chunks(0x80000000) >>> 0, 0x80000001);
    assert.throws(() => fast.chunks(0xffffffff), WebAssembly.RuntimeError);
    for (const length of [0, 1, 42, 0xffffffff]) {
        if (length) assert.equal(fast.remaining(length, length - 1), 0);
        assert.throws(() => fast.remaining(length, length), WebAssembly.RuntimeError);
        if (length < 0xffffffff) assert.throws(() => fast.remaining(length, length + 1), WebAssembly.RuntimeError);
    }
    const optimized = release([...names, "sum", "difference", "pair", "carry", "odd", "packed", "beyond"]);
    for (const n of [0, 1, 2, 3, 7, 100]) {
        for (const name of names) assert.equal(optimized[name](n, 1), flow[name](n, 1));
    }
    assert.equal(optimized.pair(0), 18);
    assert.equal(optimized.pair(1), 16);
    assert.equal(optimized.pair(5), 15);
    assert.throws(() => optimized.pair(0xffffffff), WebAssembly.RuntimeError);
    assert.equal(optimized.odd(20), 41);
    assert.equal(optimized.packed(429496729) >>> 0, 0xffffffff);
    assert.throws(() => optimized.packed(429496730), WebAssembly.RuntimeError);
    assert.throws(() => optimized.beyond(429496729), WebAssembly.RuntimeError);
    assert.equal(optimized.carry(31) >>> 0, 0x80000000);
    assert.throws(() => optimized.carry(32), WebAssembly.RuntimeError);
    for (const a of [0, 1, 0x7fffffff, 0x80000000, 0xfffffffe, 0xffffffff]) {
        for (const b of [0, 1, 0x80000000, 0xffffffff]) {
            for (const [op, expected] of [[optimized.sum, a + b], [optimized.difference, a - b]]) {
                if (expected < 0 || expected > 0xffffffff) assert.throws(() => op(a, b), WebAssembly.RuntimeError);
                else assert.equal(op(a, b) >>> 0, expected);
            }
        }
    }
    assert.equal(release(["safe"]).safe(0xffffffff) >>> 0, 0xfffffffe);
    const specialized = readFileSync(output).length;
    assert.throws(() => release(["risk"]).risk(0x80000000), WebAssembly.RuntimeError);
    assert(specialized < readFileSync(output).length);
    build(["indirect_user"], /foreign/, 4, ["-O3"]);
    build(["guarded", "is_zero"], /unsupported result Bool/);
    build(["check"], /unsupported parameter Bool/);
    build(["nested_unsupported"], /unsupported.*Rem/);
    build(["unused"], /unsupported parameter/);
    build(["reachable"], /unsupported.*Rem/);
    build(["read_counter"], /memory access/);
    build(["indirect_user"], /foreign/);
    build(["callback"], /indirect/);
    build(["add", "add"], /duplicate Wasm export/);
    build(["twice"], /no public root function/);
    build(["missing"], /no public root function/);
    build([], /at least one/);
    assert.equal(build(["add"]).add(20, 22), 42);
});

test("Wasm sessions use their own exports, features and limits", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-session-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, "core.rt"), `#![targets("wasm-js")]
#[lang = "prelude"] pub mod prelude {}`);
    writeFileSync(join(cwd, "app.rs"), `#![targets("wasm-js")]
macro_rules! seven { () => { 7 }; }
macro_rules! pick { () => { seven!() }; }
#[cfg(feature = "alt")]
pub fn value() -> usize { pick!() }
#[cfg(not(feature = "alt"))]
pub fn value() -> usize { 9 }
pub fn other() -> usize { 10 }`);
    const output = join(cwd, "module.wasm");
    const alt = ["--feature", "app/alt"];
    for (const [name, options, expected] of [
        ["value", [], 9], ["value", alt, 7], ["other", alt, 10],
        ["value", [...alt, "--max-macro-depth", "1"], null], ["value", [], 9],
    ]) {
        const args = ["build", "--unproved", "--target", "wasm-js", "--library-crates", "core",
            "--crate-name", "app", "--output", output, "--wasm-export", name, ...options,
            "core=core.rt", "app=app.rs,core"];
        const fresh = spawnSync(compiler, args, { cwd, encoding: "utf8" });
        assert.ifError(fresh.error);
        assert.equal(fresh.status, expected === null ? 1 : 0, fresh.stderr);
        const bytes = existsSync(output) ? readFileSync(output) : null;
        const reused = spawnSync(compiler, [...args, "--incremental"], { cwd, encoding: "utf8", input: "\n" });
        assert.ifError(reused.error);
        assert.equal(reused.status, fresh.status, reused.stderr);
        if (expected === null) {
            assert.match(fresh.stderr, /--max-macro-depth/);
            assert.equal(reused.stdout, "failed\nfailed\n");
            assert.equal(reused.stderr, fresh.stderr.repeat(2) + "error: the last build failed\n");
            assert.equal(bytes, null);
            assert.equal(existsSync(output), false);
        } else {
            assert.equal(reused.stdout, "ok\nok\n");
            assert.deepEqual(readFileSync(output), bytes);
            const { exports } = new WebAssembly.Instance(new WebAssembly.Module(bytes));
            assert.deepEqual(Object.keys(exports), [name]);
            assert.equal(exports[name](), expected);
        }
    }
});

test("zlib compress_bound at stored block boundaries", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-zlib-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const source = resolve(import.meta.dirname, "../../examples/zlib/zip/src/wasm.rt");
    const output = join(cwd, "bound.wasm");
    const args = [
        "build", "--unproved", "--target", "wasm-js", "--crate-name", "zip",
        "--wasm-export", "compress_bound", "--output", output, `zip=${source}`,
    ];
    const result = spawnSync(compiler, args, { cwd, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const module = new WebAssembly.Module(readFileSync(output));
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    assert.deepEqual(WebAssembly.Module.exports(module), [{ name: "compress_bound", kind: "function" }]);
    const { compress_bound } = new WebAssembly.Instance(module).exports;
    assert.equal(compress_bound(0), 11);
    assert.equal(compress_bound(65534), 65545);
    assert.equal(compress_bound(65535), 65551);
    assert.equal(compress_bound(65536), 65552);
    assert.equal(compress_bound(131070), 131091);
    assert.equal(compress_bound(0x7fffffff) >>> 0, 2147647498);
    const checked = spawnSync(compiler, [...args, "-O3", "--wasm-check", "compress_bound"], { cwd, encoding: "utf8" });
    assert.equal(checked.status, 1);
    assert.match(checked.stderr, /omit -O3/);
    assert.equal(existsSync(output), false);
});

const stackTop = 16 * 1024 * 1024;

function buildWithMemory(cwd, source, names, dependencies = {}, check = []) {
    const output = join(cwd, "module.wasm");
    const core = resolve(import.meta.dirname, "../../examples/zlib/wasm/core.rt");
    const args = [
        "build", "--unproved", "--target", "wasm-js", "--library-crates", "core",
        "--crate-name", "app", "--output", output,
        ...names.flatMap(name => ["--wasm-export", name]),
        `core=${core}`, ...Object.entries(dependencies).map(([name, path]) => `${name}=${path}`),
        [`app=${source}`, "core", ...Object.keys(dependencies)].join(","),
    ];
    const result = spawnSync(compiler, args, { cwd, encoding: "utf8" });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    const bytes = readFileSync(output);
    const checkedCwd = check.length ? resolve(import.meta.dirname, "../..") : cwd;
    const rebuilt = spawnSync(compiler, [...args, ...check, "--incremental"], { cwd: checkedCwd, encoding: "utf8", input: "\n" });
    assert.ifError(rebuilt.error);
    assert.equal(rebuilt.status, 0, rebuilt.stderr);
    assert.equal(rebuilt.stdout, "ok\nok\n");
    assert.deepEqual(readFileSync(output), bytes);
    const module = new WebAssembly.Module(bytes);
    assert.deepEqual(WebAssembly.Module.imports(module), []);
    assert.deepEqual(WebAssembly.Module.exports(module), [
        ...names.map(name => ({ name, kind: "function" })),
        { name: "memory", kind: "memory" },
    ]);
    if (check.length) {
        const app = join(cwd, "app.rt");
        const appArgs = args.map(arg => arg.replace(`app=${source}`, `app=${app}`));
        const decoder = join(cwd, "decode.rt");
        const decode = dependencies.decode.split(",")[0];
        const decoderArgs = args.map(arg => arg.replace(`decode=${decode}`, `decode=${decoder}`));
        const changedCore = join(cwd, "core.rt");
        const coreArgs = args.map(arg => arg === `core=${core}` ? `core=${changedCore}` : arg);
        for (const [original, file, changedArgs, before, after] of [
            [source, app, appArgs, "pub fn compress(", "pub fn compress(extra: u32, "],
            [source, app, appArgs, "compress_level(data, out, 0)", "compress_level(data, out, 1)"],
            [decode, decoder, decoderArgs, "if stream.len() < 8 {", "if stream.len() < 7 {"],
            [decode, decoder, decoderArgs, "let flg = stream[1]", "let flg = stream[0]"],
            [decode, decoder, decoderArgs, "(cmf * 256 + flg) % 31", "(cmf * 256 + flg) % 30"],
            [decode, decoder, decoderArgs, "let trailer = stream.len() - 4", "let trailer = stream.len() - 3"],
            [decode, decoder, decoderArgs, "&stream[2..trailer]", "&stream[1..trailer]"],
            [decode, decoder, decoderArgs, "pos: 0,", "pos: 1,"],
            [decode, decoder, decoderArgs, "failed: false,", "failed: true,"],
            [decode, decoder, decoderArgs, "Window { out, end: 0 }", "Window { out, end: 1 }"],
            [decode, decoder, decoderArgs, "core::zeros(320)", "core::zeros(319)"],
            [decode, decoder, decoderArgs, "SYMBOLS + 288", "SYMBOLS + 287"],
            [decode, decoder, decoderArgs, "SYMBOLS + 32", "SYMBOLS + 31"],
            [decode, decoder, decoderArgs, "let mut have_fixed = false", "let mut have_fixed = true"],
            [decode, decoder, decoderArgs, "let head = bits.take(3)", "let head = bits.take(2)"],
            [decode, decoder, decoderArgs, "let kind = head >> 1", "let kind = head >> 2"],
            [decode, decoder, decoderArgs, "bits.failed || kind == 3", "bits.failed || kind == 2"],
            [decode, decoder, decoderArgs, "bits.failed || kind == 3", "bits.failed && kind == 3"],
            [decode, decoder, decoderArgs, "let status = if kind == 0", "let status = if kind == 1"],
            [decode, decoder, decoderArgs, "if kind == 2 {", "if kind == 1 {"],
            [decode, decoder, decoderArgs, "else if !have_fixed", "else if have_fixed"],
            [decode, decoder, decoderArgs, "fixed(lengths, main, back)", "fixed(lengths, back, main)"],
            [decode, decoder, decoderArgs, "window.compressed(&mut bits, main, back)", "window.compressed(&mut bits, back, main)"],
            [decode, decoder, decoderArgs, "if status != 0 {", "if status == 0 {"],
            [decode, decoder, decoderArgs, "if head & 1 == 1", "if head & 1 == 0"],
            [decode, decoder, decoderArgs, "count > self.input.len()", "count >= self.input.len()"],
            [decode, decoder, decoderArgs, "self.failed = true;", "self.failed = false;"],
            [decode, decoder, decoderArgs, "self.pos & 7", "self.pos & 3"],
            [decode, decoder, decoderArgs, "self.input[self.pos >> 3]", "self.input[self.pos >> 2]"],
            [decode, decoder, decoderArgs, "byte >> skip", "byte >> read"],
            [decode, decoder, decoderArgs, "self.pos += n;", "self.pos += count;"],
            [core, changedCore, coreArgs, "        self.len\n", "        0\n"],
            [core, changedCore, coreArgs, "if len != 0 {", "if len == 0 {"],
            [core, changedCore, coreArgs, "let start = if len == 0", "let start = if len == 1"],
            [core, changedCore, coreArgs, "bytes + 65535", "bytes + 65534"],
            [core, changedCore, coreArgs, "if addr(block) == 0", "if addr(block) == 1"],
            [core, changedCore, coreArgs, "if self > other { self } else { other }", "if self < other { self } else { other }"],
            [core, changedCore, coreArgs, "if self < other { self } else { other }", "if self < other { other } else { self }"],
        ]) {
            const text = readFileSync(original, "utf8");
            assert(text.includes(before));
            writeFileSync(file, text.replace(before, after));
            const built = spawnSync(compiler, changedArgs, { cwd, encoding: "utf8" });
            assert.equal(built.status, 0, built.stderr);
            assert(WebAssembly.validate(readFileSync(output)));
            const checked = spawnSync(compiler, [...changedArgs, ...check], { cwd: checkedCwd, encoding: "utf8" });
            assert.equal(checked.status, 1, checked.stderr);
            assert.match(checked.stderr, /Wasm checker rejected/);
            assert.equal(existsSync(output), false);
        }
        const additions = Array.from({ length: 130 }, (_, i) => `let n${i + 1} = n${i} + 1;`);
        const manyLocals = ["let n0 = self.len;", ...additions, "n130 == 130"].join("\n");
        writeFileSync(changedCore, readFileSync(core, "utf8").replace("self.len == 0", manyLocals));
        const large = spawnSync(compiler, [...coreArgs, ...check], { cwd: checkedCwd, encoding: "utf8" });
        assert.equal(large.status, 0, large.stderr);
        assert(WebAssembly.validate(readFileSync(output)));
        const zip = join(cwd, "wasm.rt");
        writeFileSync(zip, readFileSync(dependencies.zip));
        const bound = readFileSync(join(dirname(dependencies.zip), "bound.rt"), "utf8");
        writeFileSync(join(cwd, "bound.rt"), bound.replace("5 *", "4 *"));
        const changed = args.map(arg => arg === `zip=${dependencies.zip}` ? `zip=${zip}` : arg);
        for (const name of ["codec", "compress_bound"]) {
            const rejected = spawnSync(compiler, [...changed, "--wasm-check", name], { cwd: checkedCwd, encoding: "utf8" });
            assert.ifError(rejected.error);
            assert.equal(rejected.status, 1);
            assert(rejected.stderr.includes(`Wasm checker rejected \`${name}\``), rejected.stderr);
            assert.equal(existsSync(output), false);
        }
    }
    return () => new WebAssembly.Instance(module).exports;
}

test("little-endian slice words preserve partial writes and checked offsets", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-words-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const read = `pub fn unpack(buf: &[u8], i: usize) -> usize {
    let p = 4 * i;
    (buf[p] as usize) | ((buf[p + 1] as usize) << 8)
        | ((buf[p + 2] as usize) << 16) | ((buf[p + 3] as usize) << 24)
}`;
    const write = `fn pack(buf: &mut [u8], i: usize, x: usize) {
    let p = 4 * i;
    buf[p] = (x & 255) as u8;
    buf[p + 1] = ((x >> 8) & 255) as u8;
    buf[p + 2] = ((x >> 16) & 255) as u8;
    buf[p + 3] = (x >> 24) as u8;
}`;
    writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]
${read}
${write}
${read.replace("unpack", "repeat").replace("<< 16", "<< 8")}
${write.replace("pack", "duplicate").replace(">> 16", ">> 8")}
pub fn put(buf: &mut [u8], i: usize, x: usize) -> usize { pack(buf, i, x); 0 }
pub fn other(buf: &mut [u8], i: usize, x: usize) -> usize { duplicate(buf, i, x); 0 }
`);
    const wasm = buildWithMemory(cwd, "app.rt", ["unpack", "put", "repeat", "other"])();
    const code = readFileSync(join(cwd, "module.wasm"));
    assert(code.includes(Buffer.from([0x28, 0, 0, 0x0b])));
    assert(code.includes(Buffer.from([0x36, 0, 0, 0x41, 0, 0x0f])));
    const p = stackTop + 1;
    const bytes = new Uint8Array(wasm.memory.buffer, p, 9);
    const x = 0x89abcdef;
    for (let n = 0; n < 4; n++) {
        bytes.fill(0);
        assert.throws(() => wasm.put(p, 4 + n, 1, x), WebAssembly.RuntimeError);
        assert.deepEqual([...bytes], [0, 0, 0, 0, ...[239, 205, 171, 137].slice(0, n), ...Array(5 - n).fill(0)]);
        assert.throws(() => wasm.unpack(p, 4 + n, 1), WebAssembly.RuntimeError);
    }
    wasm.put(p, 8, 1, x);
    assert.equal(wasm.unpack(p, 8, 1) >>> 0, x);
    assert.equal(wasm.repeat(p, 8, 1) >>> 0, 0x8900efef);
    wasm.other(p, 8, 1, x);
    assert.equal(wasm.unpack(p, 8, 1) >>> 0, 0x89cdcdef);
    for (const i of [0x40000000, 0xffffffff]) {
        assert.throws(() => wasm.put(p, 8, i, x), WebAssembly.RuntimeError);
        assert.throws(() => wasm.unpack(p, 8, i), WebAssembly.RuntimeError);
    }
    assert.deepEqual([...bytes.slice(0, 4)], [0, 0, 0, 0]);
});

test("byte slices, fixed arrays and stack cleanup", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-memory-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]
pub fn read(bytes: &[u8], i: usize) -> u32 { bytes[i] as u32 }
pub fn write(dst: &mut [u8], i: usize, src: &[u8]) -> u32 {
    dst[i] = src[0];
    dst[i] as u32
}
pub fn sum(a: &[u8], b: &[u8]) -> u32 { read(a, 0) + read(b, 0) }
pub fn copy(dst: &mut [u8], start: usize, end: usize, src: &[u8]) -> usize {
    dst[start..end].copy_from_slice(src);
    end - start
}
pub fn local(i: usize) -> u32 {
    let mut bytes = [1u8, 2, 3, 4];
    let copy = bytes;
    bytes[1] = 40;
    bytes[i] as u32 + read(&copy, i)
}
fn bump(n: &mut u32) { *n += 1; }
pub fn stack(mut n: u32) -> u32 {
    let mut value = 0;
    bump(&mut value);
    loop {
        let mut x = value;
        bump(&mut x);
        match n {
            0 => break,
            1 => return x,
            _ => { n -= 2; value = x; continue; }
        }
    }
    value
}
pub fn full(i: usize) -> u32 {
    let mut bytes = [0u8; ${stackTop - 64}];
    bytes[0] = 42;
    read(&bytes, i)
}
pub fn overflow() -> u32 {
    let mut n = 0;
    bump(&mut n);
    n + full(0)
}
`);
    const fresh = buildWithMemory(cwd, "app.rt", ["read", "write", "sum", "copy", "local", "stack", "full", "overflow"]);
    const wasm = fresh();
    const p = stackTop;
    const bytes = new Uint8Array(wasm.memory.buffer, p);
    bytes.set([1, 2, 255, 4]);
    assert.equal(wasm.write(p, 2, 1, p + 2, 2), 255);
    assert.deepEqual([...bytes.slice(0, 4)], [1, 255, 255, 4]);
    assert.equal(wasm.sum(p + 1, 2, p + 1, 1), 510);
    assert.equal(wasm.local(1), 42);
    assert.equal(wasm.stack(1000), 501);
    assert.equal(wasm.stack(999), 501);
    assert.equal(wasm.full(0), 42);
    assert.equal(wasm.full(stackTop - 65), 0);
    assert.equal(bytes[1], 255);
    assert.equal(wasm.copy(p + 4, 4, 1, 3, p, 2), 2);
    assert.equal(wasm.copy(p + 4, 4, 4, 4, p, 0), 0);
    assert.deepEqual([...bytes.slice(4, 8)], [0, 1, 255, 0]);
    assert.throws(() => fresh().copy(p + 4, 4, 1, 3, p, 1), WebAssembly.RuntimeError);
    assert.throws(() => fresh().copy(p + 4, 4, 3, 5, p, 2), WebAssembly.RuntimeError);
    assert.throws(() => fresh().copy(p + 4, 4, 3, 1, p, 2), WebAssembly.RuntimeError);
    assert.throws(() => fresh().overflow(), WebAssembly.RuntimeError);
    assert.throws(() => fresh().local(4), WebAssembly.RuntimeError);
    assert.throws(() => fresh().read(p, 1, 1), WebAssembly.RuntimeError);
    assert.throws(() => fresh().write(p, 2, 2, p + 2, 1), WebAssembly.RuntimeError);
    assert.throws(() => fresh().write(p, 2, 0, p + 1, 2), WebAssembly.RuntimeError);
    assert.throws(() => fresh().write(p + 1, 2, 0, p, 2), WebAssembly.RuntimeError);
});

test("Adler-32 on host buffers across block and memory boundaries", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-adler-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const source = resolve(import.meta.dirname, "../../third_party/adler2/checksum/src/wasm.rt");
    const fresh = buildWithMemory(cwd, source, ["adler32"]);
    const { adler32, memory } = fresh();
    const end = memory.buffer.byteLength;
    assert.equal(adler32(end, 0), 1);
    for (const length of [1, 7, 8, 9, 4095, 4096, 4097, 8193, 65536, 65537]) {
        if (length > memory.buffer.byteLength - stackTop) memory.grow(1);
        const start = memory.buffer.byteLength - length;
        const bytes = new Uint8Array(memory.buffer, start, length);
        let a = 1, b = 0;
        for (let i = 0; i < length; i++) {
            bytes[i] = (i * 199 + 13) & 255;
            a = (a + bytes[i]) % 65521;
            b = (b + a) % 65521;
        }
        assert.equal(adler32(start, length) >>> 0, b * 65536 + a, `length ${length}`);
    }
    for (const [start, length] of [[stackTop - 1, 1], [end + 1, 0], [end - 1, 2], [stackTop, -1], [-1, 2]]) {
        assert.throws(() => fresh().adler32(start, length), WebAssembly.RuntimeError);
    }
});

test("specialized tables start zeroed and reuse pages between calls", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-tables-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    writeFileSync(join(cwd, "app.rt"), `#![targets("wasm-js")]
fn at<T>(data: &[T], i: usize) -> &T { &data[i] }
fn width<const N: usize>() -> usize { N }
pub fn reserve(n: usize) -> usize { core::zeros::<u8>(n).len() }
pub fn tables(x: u32) -> u32 {
    let first = core::zeros::<u16>(width::<2>());
    let second = core::zeros::<u32>(width::<3>());
    let old = *at(first, 1) as u32 | *at(second, 2);
    first[1] = x as u16;
    second[2] = 0x8000_0000;
    (*at(first, 1) as u32 | *at(second, 2)) ^ old
}
pub fn read(bytes: &[u8]) -> u32 { bytes[0] as u32 }
`);
    const fresh = buildWithMemory(cwd, "app.rt", ["tables", "read", "reserve"]);
    assert.throws(() => fresh().reserve(432 * 1024 * 1024 + 1), WebAssembly.RuntimeError);
    const { memory, tables, read } = fresh();
    assert.equal(tables(65535) >>> 0, 0x8000ffff);
    const size = memory.buffer.byteLength;
    for (const x of [0, 255, 256, 42]) {
        assert.equal(tables(x) >>> 0, 0x80000000 + x);
        assert.equal(memory.buffer.byteLength, size);
    }
    assert.throws(() => fresh().tables(65536), WebAssembly.RuntimeError);
    const heap = 80 * 1024 * 1024;
    new Uint8Array(memory.buffer)[heap - 1] = 37;
    assert.equal(read(heap - 1, 1), 37);
    assert.throws(() => read(heap, 1), WebAssembly.RuntimeError);
});

test("zlib levels 0–10 interoperate with Node and reuse one Wasm instance", (t) => {
    const cwd = mkdtempSync(join(tmpdir(), "rattle-encode-"));
    t.after(() => rmSync(cwd, { recursive: true, force: true }));
    const root = resolve(import.meta.dirname, "../..");
    const source = join(root, "examples/zlib/wasm/encode.rt");
    const fresh = buildWithMemory(cwd, source, ["compress", "compress_bound", "compress_level", "decompress"], {
        zip: join(root, "examples/zlib/zip/src/wasm.rt"),
        checksum: join(root, "third_party/adler2/checksum/src/wasm.rt,core"),
        bytes: join(root, "examples/zlib/bytes/src/wasm.rt,core"),
        lean_blocks: join(root, "third_party/lean-zip/lean_blocks/src/wasm.rt,core"),
        lean_matches: join(root, "third_party/lean-zip/lean_matches/src/wasm.rt,core,bytes,lean_blocks"),
        lean_optimal: join(root, "third_party/lean-zip/lean_optimal/src/wasm.rt,core,bytes,lean_blocks"),
        decode: join(root, "examples/zlib/wasm/decode.rt,core,checksum"),
    }, ["--wasm-check", "codec"]);
    const { compress, compress_bound, compress_level, decompress, memory } = fresh();
    let seed = 42;
    for (const n of [0, 1, 4096, 4097, 65534, 65535, 65536, 131070, 131071, 262145]) {
        const input = new Uint8Array(n);
        if (n === 262145) {
            for (let i = 0; i < n; i++) input[i] = i % 237;
        } else if (n !== 4096) {
            for (let i = 0; i < n; i++) {
                seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
                input[i] = seed >>> 24;
            }
        }
        const out = stackTop + n + 1;
        const cap = compress_bound(n);
        const extra = out + cap + 1 - memory.buffer.byteLength;
        if (extra > 0) memory.grow(Math.ceil(extra / 65536));
        const bytes = new Uint8Array(memory.buffer);
        bytes.set(input, stackTop);
        bytes.fill(0xa5, out - 1, out + cap + 1);
        assert.equal(compress(stackTop, n, out, cap - 1), -1);
        assert(bytes.subarray(out - 1, out + cap + 1).every(b => b === 0xa5));
        const written = compress(stackTop, n, out, cap);
        assert.equal(written, n + 6 + 5 * Math.max(1, Math.ceil(n / 65535)));
        assert.deepEqual(bytes.subarray(stackTop, stackTop + n), input);
        assert.equal(bytes[out - 1], 0xa5);
        assert(bytes.subarray(out + written, out + cap + 1).every(b => b === 0xa5));
        const stream = bytes.subarray(out, out + written);
        assert.deepEqual([...stream.subarray(0, 2)], [0x78, 0x01]);
        const { buffer, engine } = inflateSync(stream, { info: true });
        assert.equal(engine.bytesWritten, written);
        assert.deepEqual(new Uint8Array(buffer), input);
        const stored = stream.slice();
        for (const level of [-1, 11, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]) {
            const before = new Uint8Array(memory.buffer);
            before.fill(0xa5, out - 1, out + cap + 1);
            if (level < 0 || level > 10) {
                assert.equal(compress_level(stackTop, n, out, cap, level), -2);
                assert(before.subarray(out - 1, out + cap + 1).every(b => b === 0xa5));
                continue;
            }
            assert.equal(compress_level(stackTop, n, out, cap - 1, level), -1);
            assert(before.subarray(out - 1, out + cap + 1).every(b => b === 0xa5));
            const length = compress_level(stackTop, n, out, cap, level);
            assert(length > 0 && length <= cap);
            const after = new Uint8Array(memory.buffer);
            assert.deepEqual(after.subarray(stackTop, stackTop + n), input);
            assert.equal(after[out - 1], 0xa5);
            assert.equal(after[out + cap], 0xa5);
            const encoded = after.subarray(out, out + length);
            if (level === 0) assert.deepEqual(encoded, stored);
            else if (n === 4096 || n === 262145) assert(length < n, `level ${level}, size ${n}`);
            const decoded = inflateSync(encoded, { info: true });
            assert.equal(decoded.engine.bytesWritten, length);
            assert.deepEqual(new Uint8Array(decoded.buffer), input);
            after.fill(0x5a, stackTop, out);
            if (n > 0) assert.equal(decompress(out, length, stackTop, n - 1), -1);
            assert.equal(decompress(out, length, stackTop, n), n);
            assert.deepEqual(new Uint8Array(memory.buffer, stackTop, n), input);
            assert.equal(new Uint8Array(memory.buffer)[out - 1], 0x5a);
        }
    }
    const plain = new TextEncoder().encode("Rattle encodes zlib streams.\n".repeat(4096));
    const dst = stackTop + 2 * plain.length;
    const decode = stream => {
        new Uint8Array(memory.buffer, stackTop, stream.length).set(stream);
        return decompress(stackTop, stream.length, dst, plain.length);
    };
    for (const [kind, settings] of [{ level: 0 }, { strategy: constants.Z_FIXED }, { level: 6 }].entries()) {
        const valid = deflateSync(plain, settings);
        assert.equal((valid[2] >> 1) & 3, kind);
        const corrupt = Uint8Array.from(valid);
        corrupt[corrupt.length - 1] ^= 1;
        for (const bad of [valid.subarray(0, 1), valid.subarray(0, -1), corrupt, Buffer.concat([valid, Buffer.of(0)])]) {
            assert.equal(decode(bad), -2);
        }
        assert.equal(decode(valid), plain.length);
        assert.deepEqual(new Uint8Array(memory.buffer, dst, plain.length), plain);
    }
    for (const body of ["07", "010100000061", "0302", "fdff", "05008004"]) {
        assert.equal(decode(Buffer.from(`7801${body}00000001`, "hex")), -2);
    }
    assert.throws(() => fresh().decompress(stackTop, 8, stackTop + 1, 1), WebAssembly.RuntimeError);
    assert.throws(() => fresh().compress(stackTop, 2, stackTop + 1, 13), WebAssembly.RuntimeError);
    assert.throws(() => fresh().compress_level(stackTop, 2, stackTop + 1, 13, 6), WebAssembly.RuntimeError);
});
