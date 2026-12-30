#!/usr/bin/env node
// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { isAbsolute, join } from "node:path";

const [, , driverPath, repo, assembler] = process.argv;
if (assembler) assert.ok(isAbsolute(assembler), "provide an absolute path to the reference assembler");
assert.ok(repo, "usage: bazel run //tools/wasm/tests:core -- /absolute/path/to/WebAssembly/spec [/absolute/path/to/interpreter/wasm]");
const driver = isAbsolute(driverPath) ? driverPath : join(process.cwd(), driverPath);
const revision = "c92c47aa986f7e88a1bf355a17aaeeaa401f23ca";
const tree = `${revision}:test/core`;
const requiredLines = {
    "type.wast": [[43, 43], [47, 47]],
    "gc/struct.wast": [[15, 15], [142, 142]],
    "gc/binary-gc.wast": [[1, 1]],
    "gc/array.wast": [[329, 329]],
    "exceptions/try_table.wast": [[457, 457], [462, 462]],
    "annotations.wast": [[23, 68], [70, 70], [72, 93], [95, 97]],
    "id.wast": [[26, 31]],
    "obsolete-keywords.wast": [[2, 2], [10, 10], [19, 19], [26, 26], [33, 33], [40, 40], [47, 47], [55, 55], [63, 77]],
    "token.wast": [[3, 91], [101, 101], [107, 107], [117, 117], [123, 308]],
    "utf8-invalid-encoding.wast": [[1, 210]],
    "left-to-right.wast": [[181, 233]],
    "memory64/call_indirect64.wast": [[26, 26]],
    "type-equivalence.wast": [[102, 102]],
    "unreachable.wast": [[221, 303]],
    "memory64/table_init64.wast": [[43, 2431]],
    "bulk-memory/table_init.wast": [[43, 2246]],
    "return_call_indirect.wast": [[309, 309], [321, 321], [333, 333], [345, 345], [357, 357], [369, 369], [381, 381], [388, 388], [398, 398], [408, 408], [420, 420], [435, 451], [470, 548], [558, 558], [569, 569], [580, 580], [593, 593], [615, 633]],
    "memory64/table_set64.wast": [[29, 49]],
    "memory64/table_get64.wast": [[26, 36]],
    "memory64/table_copy64.wast": [[46, 3082]],
    "call_indirect.wast": [[471, 663], [668, 668], [680, 680], [692, 692], [704, 704], [716, 716], [728, 728], [738, 738], [745, 745], [755, 755], [765, 765], [775, 775], [790, 994], [1016, 1048]],
    "bulk-memory/table_copy.wast": [[46, 3082]],
    "elem.wast": [[95, 95], [99, 99], [103, 103], [107, 107], [111, 111], [177, 197], [614, 707], [727, 769], [777, 777], [785, 785], [794, 794], [804, 804], [812, 820], [828, 828], [836, 836], [845, 845], [853, 853], [862, 862], [874, 874], [882, 929], [967, 969], [999, 1004], [1028, 1063], [1105, 1106], [1116, 1117], [1127, 1128], [1149, 1150], [1166, 1166]],
    "table_get.wast": [[25, 78]],
    "table_set.wast": [[29, 111]],
    "relaxed-simd/i16x8_relaxed_q15mulr_s.wast": [[13, 22]],
    "relaxed-simd/i8x16_relaxed_swizzle.wast": [[12, 41]],
    "relaxed-simd/relaxed_dot_product.wast": [[18, 131]],
    "relaxed-simd/relaxed_laneselect.wast": [[27, 98]],
    "relaxed-simd/relaxed_madd_nmadd.wast": [[33, 226]],
    "relaxed-simd/relaxed_min_max.wast": [[27, 180]],
    "address.wast": [[104, 211], [213, 213], [362, 610]],
    "align.wast": [[27, 1004]],
    "binary-leb128.wast": [[217, 317], [332, 332], [347, 642], [657, 657], [672, 984], [1067, 1067]],
    "binary.wast": [[6, 142], [159, 175], [209, 373], [458, 469], [488, 553], [572, 572], [603, 758], [792, 891], [922, 922], [969, 969], [986, 1160], [1172, 1246]],
    "block.wast": [[353, 419], [421, 421], [428, 428], [435, 435], [442, 442], [449, 449], [456, 456], [463, 463], [467, 467], [474, 474], [481, 481], [488, 488], [496, 1467], [1474, 1474], [1478, 1478], [1484, 1484], [1488, 1488]],
    "br.wast": [[372, 654], [661, 661]],
    "br_if.wast": [[372, 661]],
    "br_table.wast": [[1266, 1460], [1467, 1467], [1471, 1471]],
    "bulk-memory/bulk.wast": [[28, 350]],
    "bulk-memory/memory_copy.wast": [[17, 5577]],
    "bulk-memory/memory_fill.wast": [[24, 685]],
    "bulk-memory/memory_init.wast": [[19, 990]],
    "call.wast": [[285, 520], [527, 527], [531, 531]],
    "comments.wast": [[104, 127]],
    "const.wast": [[7, 1061]],
    "conversions.wast": [[37, 702]],
    "custom.wast": [[60, 92], [101, 101], [114, 122]],
    "data.wast": [[38, 38], [215, 245], [262, 262], [271, 324], [334, 435], [443, 443], [451, 451], [460, 460], [469, 469], [477, 485], [493, 493], [501, 501], [510, 510], [518, 518], [527, 527], [548, 548]],
    "endianness.wast": [[133, 217]],
    "exceptions/tag.wast": [[18, 18], [22, 22]],
    "exceptions/throw.wast": [[51, 54]],
    "exports.wast": [[22, 42], [46, 46], [50, 66], [70, 70], [75, 75], [98, 102], [104, 108], [112, 112], [116, 132], [159, 163], [167, 167], [171, 187], [215, 219], [223, 223], [227, 244]],
    "f32.wast": [[19, 2540]],
    "bulk-memory/table-sub.wast": [[12, 12], [23, 23]],
    "bulk-memory/table_fill.wast": [[17, 148]],
    "memory64/table64.wast": [[15, 19]],
    "memory64/table_copy_mixed.wast": [[20, 40]],
    "memory64/table_fill64.wast": [[27, 214]],
    "memory64/table_grow64.wast": [[12, 49]],
    "memory64/table_size64.wast": [[26, 64]],
    "table_grow.wast": [[17, 39], [51, 51], [61, 82], [107, 109], [117, 117], [135, 209]],
    "table_size.wast": [[26, 78]],
    "table.wast": [[23, 30], [35, 35], [39, 39], [43, 43], [51, 52], [146, 146], [153, 153], [160, 160]],
    "f32_bitwise.wast": [[10, 376]],
    "f32_cmp.wast": [[13, 2422]],
    "f64.wast": [[19, 2540]],
    "f64_bitwise.wast": [[10, 376]],
    "f64_cmp.wast": [[13, 2422]],
    "fac.wast": [[102, 109]],
    "float_exprs.wast": [[11, 2624]],
    "float_literals.wast": [[121, 544]],
    "float_memory.wast": [[15, 157]],
    "float_misc.wast": [[50, 722]],
    "forward.wast": [[17, 20]],
    "func.wast": [[241, 417], [435, 435], [447, 447], [483, 554], [559, 559], [566, 566], [573, 573], [580, 580], [587, 587], [594, 594], [601, 601], [608, 608], [615, 615], [622, 622], [630, 630], [634, 634], [638, 638], [642, 642], [647, 671], [687, 944], [954, 954], [958, 958], [962, 962], [966, 966], [970, 970], [974, 974], [979, 979], [983, 983], [987, 987], [991, 991], [995, 995], [999, 999], [1003, 1003], [1007, 1007], [1014, 1014], [1018, 1018], [1022, 1022], [1027, 1027], [1031, 1031], [1035, 1035]],
    "func_ptrs.wast": [[27, 29], [32, 35], [39, 39], [43, 48], [49, 49], [71, 106]],
    "global.wast": [[204, 284], [289, 289], [298, 298], [303, 303], [308, 308], [313, 313], [318, 318], [323, 328], [333, 333], [338, 338], [343, 343], [348, 348], [353, 353], [358, 358], [363, 363], [368, 368], [376, 376], [384, 384], [397, 397], [414, 445], [453, 453], [461, 461], [471, 476], [484, 484], [492, 492], [502, 609], [666, 666], [685, 685], [692, 692], [699, 699]],
    "imports.wast": [[100, 100], [116, 116], [126, 126], [136, 255], [283, 373], [393, 397], [440, 486], [501, 504], [538, 657], [675, 675], [679, 679], [683, 683], [687, 687], [692, 692], [696, 696], [700, 700], [704, 704], [709, 709], [713, 713], [717, 717], [721, 721], [726, 726], [730, 730], [734, 734], [738, 738], [743, 743], [747, 747], [751, 751], [761, 761]],
    "memory64/memory64-imports.wast": [[36, 166]],
    "multi-memory/imports0.wast": [[20, 42]],
    "multi-memory/imports1.wast": [[12, 15]],
    "multi-memory/imports2.wast": [[17, 20], [48, 69]],
    "multi-memory/imports3.wast": [[19, 69]],
    "multi-memory/linking0.wast": [[16, 16], [27, 30]],
    "multi-memory/linking1.wast": [[50, 58]],
    "multi-memory/linking2.wast": [[22, 29]],
    "multi-memory/linking3.wast": [[14, 14], [23, 27], [39, 39], [65, 65]],
    "linking.wast": [[17, 20], [67, 83], [86, 90], [376, 378], [387, 387], [401, 401], [413, 413], [426, 426], [533, 533], [558, 558], [571, 571], [583, 583], [609, 609]],
    "i32.wast": [[37, 982]],
    "i64.wast": [[38, 491]],
    "if.wast": [[537, 733], [735, 735], [744, 744], [753, 753], [762, 762], [771, 771], [780, 780], [787, 787], [795, 795], [805, 805], [815, 815], [825, 825], [835, 1505], [1512, 1512], [1516, 1516], [1521, 1521], [1525, 1525], [1529, 1529], [1533, 1533], [1537, 1537], [1541, 1541], [1545, 1545], [1549, 1549], [1553, 1553], [1557, 1557], [1561, 1561], [1566, 1566], [1570, 1570], [1574, 1574], [1578, 1578]],
    "int_exprs.wast": [[18, 350]],
    "int_literals.wast": [[37, 148]],
    "labels.wast": [[291, 315], [317, 325]],
    "load.wast": [[161, 559]],
    "local_get.wast": [[109, 138], [148, 222]],
    "local_set.wast": [[107, 358]],
    "local_tee.wast": [[280, 606], [629, 651]],
    "loop.wast": [[441, 536], [538, 538], [545, 545], [552, 552], [559, 559], [566, 566], [573, 573], [580, 580], [584, 584], [591, 591], [598, 598], [605, 605], [613, 775], [782, 782], [786, 786], [791, 791], [795, 795]],
    "memory.wast": [[12, 72], [191, 238], [242, 242], [246, 246], [250, 250], [271, 278]],
    "memory64/address64.wast": [[104, 582]],
    "memory64/align64.wast": [[27, 866]],
    "memory64/binary_leb128_64.wast": [[16, 16]],
    "memory64/bulk64.wast": [[22, 153]],
    "memory64/endianness64.wast": [[133, 217]],
    "memory64/float_memory64.wast": [[15, 157]],
    "memory64/load64.wast": [[161, 559], [571, 571]],
    "memory64/memory64.wast": [[12, 66], [159, 206]],
    "memory64/memory_copy64.wast": [[17, 5577]],
    "memory64/memory_copy_mixed.wast": [[25, 139]],
    "memory64/memory_fill64.wast": [[24, 685]],
    "memory64/memory_grow64.wast": [[14, 108]],
    "memory64/memory_init64.wast": [[19, 990]],
    "memory64/memory_redundancy64.wast": [[59, 65]],
    "memory64/memory_trap64.wast": [[21, 269]],
    "memory_grow.wast": [[6, 323], [341, 435]],
    "skip-stack-guard-page.wast": [[2275, 2284]],
    "memory_redundancy.wast": [[59, 65]],
    "memory_size.wast": [[7, 77]],
    "memory_trap.wast": [[21, 282]],
    "multi-memory/address0.wast": [[105, 212]],
    "multi-memory/address1.wast": [[146, 294]],
    "multi-memory/align0.wast": [[39, 42]],
    "multi-memory/binary0.wast": [[47, 58]],
    "multi-memory/data1.wast": [[3, 136]],
    "multi-memory/data_drop0.wast": [[21, 26]],
    "multi-memory/float_exprs0.wast": [[29, 37]],
    "multi-memory/float_exprs1.wast": [[103, 104]],
    "multi-memory/float_memory0.wast": [[20, 59]],
    "multi-memory/imports4.wast": [[13, 17], [26, 26]],
    "multi-memory/load0.wast": [[18, 19]],
    "multi-memory/load2.wast": [[162, 212]],
    "multi-memory/memory-multi.wast": [[22, 42]],
    "multi-memory/memory_copy0.wast": [[21, 58]],
    "multi-memory/memory_copy1.wast": [[21, 39]],
    "multi-memory/memory_fill0.wast": [[19, 43]],
    "multi-memory/load1.wast": [[25, 41]],
    "multi-memory/memory_grow.wast": [[32, 78], [96, 102]],
    "multi-memory/memory_size_import.wast": [[19, 22]],
    "multi-memory/store2.wast": [[43, 65]],
    "multi-memory/memory_init0.wast": [[20, 40]],
    "multi-memory/memory_size0.wast": [[12, 18]],
    "multi-memory/memory_size1.wast": [[15, 29]],
    "multi-memory/memory_size2.wast": [[14, 34]],
    "multi-memory/memory_size3.wast": [[3, 14]],
    "multi-memory/memory_trap0.wast": [[23, 35]],
    "multi-memory/memory_trap1.wast": [[79, 250]],
    "multi-memory/store0.wast": [[24, 25]],
    "multi-memory/store1.wast": [[27, 28], [51, 52]],
    "multi-memory/traps0.wast": [[22, 35]],
    "names.wast": [[8, 1104]],
    "nop.wast": [[306, 423]],
    "return.wast": [[224, 475]],
    "return_call.wast": [[160, 167], [183, 270]],
    "multi-memory/start0.wast": [[32, 41]],
    "ref_func.wast": [[56, 66], [68, 68], [108, 112], [116, 116]],
    "start.wast": [[1, 97], [102, 102]],
    "ref_is_null.wast": [[78, 85]],
    "select.wast": [[219, 371], [391, 402], [407, 571]],
    "simd/simd_address.wast": [[53, 130], [143, 143], [151, 151]],
    "simd/simd_align.wast": [[53, 355]],
    "simd/simd_bit_shift.wast": [[44, 1097]],
    "simd/simd_bitwise.wast": [[15, 805]],
    "simd/simd_boolean.wast": [[21, 1051]],
    "simd/simd_const.wast": [[1, 1668]],
    "simd/simd_conversions.wast": [[35, 892]],
    "simd/simd_f32x4.wast": [[1, 2406]],
    "simd/simd_f32x4_arith.wast": [[1, 5475]],
    "simd/simd_f32x4_cmp.wast": [[1, 8068], [8072, 8160]],
    "simd/simd_f32x4_pmin_pmax.wast": [[1, 11668]],
    "simd/simd_f32x4_rounding.wast": [[1, 424]],
    "simd/simd_f64x2.wast": [[1, 2458]],
    "simd/simd_f64x2_arith.wast": [[1, 5482]],
    "simd/simd_f64x2_cmp.wast": [[1, 8337]],
    "simd/simd_f64x2_pmin_pmax.wast": [[1, 11668]],
    "simd/simd_f64x2_rounding.wast": [[1, 424]],
    "simd/simd_i16x8_arith.wast": [[1, 633]],
    "simd/simd_i16x8_arith2.wast": [[1, 610]],
    "simd/simd_i16x8_cmp.wast": [[1, 1900]],
    "simd/simd_i16x8_extadd_pairwise_i8x16.wast": [[11, 60]],
    "simd/simd_i16x8_extmul_i8x16.wast": [[13, 396]],
    "simd/simd_i16x8_q15mulr_sat_s.wast": [[10, 102]],
    "simd/simd_i16x8_sat_arith.wast": [[1, 741]],
    "simd/simd_i32x4_arith.wast": [[1, 633]],
    "simd/simd_i32x4_arith2.wast": [[1, 494]],
    "simd/simd_i32x4_cmp.wast": [[1, 1919]],
    "simd/simd_i32x4_dot_i16x8.wast": [[10, 111]],
    "simd/simd_i32x4_extadd_pairwise_i16x8.wast": [[11, 60]],
    "simd/simd_i32x4_extmul_i16x8.wast": [[13, 396]],
    "simd/simd_i32x4_trunc_sat_f32x4.wast": [[10, 231]],
    "simd/simd_i32x4_trunc_sat_f64x2.wast": [[10, 231]],
    "simd/simd_i64x2_arith.wast": [[1, 651]],
    "simd/simd_i64x2_arith2.wast": [[1, 78]],
    "simd/simd_i64x2_cmp.wast": [[1, 419]],
    "simd/simd_i64x2_extmul_i32x4.wast": [[13, 396]],
    "simd/simd_i8x16_arith.wast": [[1, 425]],
    "simd/simd_i8x16_arith2.wast": [[1, 713]],
    "simd/simd_i8x16_cmp.wast": [[1, 1846]],
    "simd/simd_i8x16_sat_arith.wast": [[1, 717]],
    "simd/simd_int_to_int_extend.wast": [[18, 591]],
    "simd/simd_lane.wast": [[81, 549], [555, 555], [559, 559], [570, 1258]],
    "simd/simd_load.wast": [[11, 185]],
    "simd/simd_load8_lane.wast": [[153, 295]],
    "simd/simd_load16_lane.wast": [[105, 207]],
    "simd/simd_load32_lane.wast": [[69, 139]],
    "simd/simd_load64_lane.wast": [[45, 93]],
    "simd/simd_load_extend.wast": [[163, 384]],
    "simd/simd_load_splat.wast": [[43, 254]],
    "simd/simd_load_zero.wast": [[62, 154]],
    "simd/simd_select.wast": [[1, 100]],
    "simd/simd_splat.wast": [[12, 423]],
    "simd/simd_store.wast": [[40, 159]],
    "simd/simd_store8_lane.wast": [[281, 423], [431, 440]],
    "simd/simd_store16_lane.wast": [[193, 295], [303, 312]],
    "simd/simd_store32_lane.wast": [[125, 195], [203, 212]],
    "simd/simd_store64_lane.wast": [[79, 127], [135, 144]],
    "stack.wast": [[146, 151]],
    "store.wast": [[44, 417]],
    "switch.wast": [[120, 150]],
    "traps.wast": [[16, 91]],
    "unreached-invalid.wast": [[3, 506], [514, 538], [553, 700], [775, 814]],
    "unreached-valid.wast": [[90, 91]],
    "unwind.wast": [[212, 267]],
    "utf8-custom-section-id.wast": [[6, 1784]],
    "utf8-import-field.wast": [[6, 2659]],
    "utf8-import-module.wast": [[6, 2659]],
};

requiredLines["elem.wast"].push([545, 545], [942, 942], [980, 982], [993, 995], [1069, 1070], [1093, 1093]);
requiredLines["table_grow.wast"].push([124, 130]);

function run(program, args, cwd) {
    const result = spawnSync(program, args, { cwd, encoding: "utf8", maxBuffer: 16 << 20 });
    if (result.error) throw result.error;
    assert.equal(result.status, 0, `${program}: ${result.signal ?? result.stderr}`);
    return result.stdout;
}

function* commands(source) {
    if (source.startsWith("(func")) {
        yield { text: source, line: 1, type: "module" };
        return;
    }
    let depth = 0;
    let comment = 0;
    let line = 1;
    let start, index, original, syntaxIndex;
    let syntax = "";
    let prefix = "";
    const nullable = /\(ref\s+null\s+(func|extern)\s*\)/y;
    for (let i = 0; i < source.length; i++) {
        const ch = source[i];
        if (ch === "\n") line++;
        if (source.startsWith("(;", i)) {
            if (depth && !comment) syntax += source.slice(syntaxIndex, i) + " ";
            comment++;
            i++;
        } else if (comment) {
            if (source.startsWith(";)", i)) {
                comment--;
                i++;
                if (!comment) syntaxIndex = i + 1;
            }
        } else if (source.startsWith(";;", i)) {
            if (depth) syntax += source.slice(syntaxIndex, i);
            while (i + 1 < source.length && source[i + 1] !== "\n") i++;
            syntaxIndex = i + 1;
        } else if (ch === '"') {
            const begin = i;
            while (++i < source.length && source[i] !== '"') {
                if (source[i] === "\\") i++;
            }
            if (depth && /[()\\]/.test(source.slice(begin, i))) {
                syntax += source.slice(syntaxIndex, begin) + '"\\unknown"';
                syntaxIndex = i + 1;
            }
        } else if (ch === "(") {
            nullable.lastIndex = i;
            const alias = depth && nullable.exec(source);
            if (alias) {
                prefix += source.slice(index, i) + alias[1] + "ref";
                line += alias[0].split("\n").length - 1;
                index = nullable.lastIndex;
                i = index - 1;
            } else if (depth++ === 0) {
                start = line;
                original = index = syntaxIndex = i;
            }
        } else if (ch === ")" && --depth === 0) {
            let text = prefix + source.slice(index, i + 1);
            prefix = "";
            syntax += source.slice(syntaxIndex, i + 1);
            const type = syntax.match(/\b(module|assert_\w+|register|invoke)\b/)[1];
            const wildcard = type === "assert_return" && text.match(/\(ref\.(func|null|i31|array|struct|extern|eq)\)\s*\)$/)?.[1];
            if (["i31", "array", "struct", "extern", "eq"].includes(wildcard)) text = text.replace(/\(ref\.(?:i31|array|struct|extern|eq)\)\s*\)$/, "(i32.const 0))");
            if (wildcard === "null") text = text.replace(/\(ref\.null\)\s*\)$/, "(ref.null func))");
            const family = type === "assert_return" && text.match(/\(ref\.null\s+(any|none|noexn|exn|nofunc|noextern)\s*\)\s*\)$/)?.[1];
            if (family) text = text.replace(/\(ref\.null\s+\w+\s*\)\s*\)$/, "(ref.null extern))");
            const references = [];
            if (type === "invoke" || type === "assert_return") {
                text = text.replace(/"(?:\\.|[^"\\])*"|\(ref\.(host|extern|null)\s+([^\s()]+)\s*\)/g, (token, kind, value) => {
                    if (kind === "host" || kind === "extern") {
                        references.push(`${kind}ref`);
                        return `(ref.extern ${value})`;
                    }
                    if (kind === "null" && (value === "extern" || value === "any")) {
                        references.push(`${value}ref`);
                        return "(ref.null extern)";
                    }
                    return token;
                });
            }
            yield { text, syntax, original: source.slice(original, i + 1), position: original, line: start, type, wildcard, family, references };
            syntax = "";
        }
    }
    assert.equal(comment, 0);
    assert.equal(depth, 0);
}

const spectest = {
    type: "module",
    keepBinary: true,
    text: `(module
        (global (export "global_i32") i32 (i32.const 666))
        (global (export "global_i64") i64 (i64.const 666))
        (global (export "global_f32") f32 (f32.const 666.6))
        (global (export "global_f64") f64 (f64.const 666.6))
        (table (export "table") 10 20 funcref)
        (table (export "table64") i64 10 20 funcref)
        (memory (export "memory") 1 2))`,
};

const spectestTypes = {
    type: "module",
    keepBinary: true,
    text: `${spectest.text.slice(0, -1)}
        (func (export "print"))
        (func (export "print_i32") (param i32))
        (func (export "print_i64") (param i64))
        (func (export "print_f32") (param f32))
        (func (export "print_f64") (param f64))
        (func (export "print_i32_f32") (param i32 f32))
        (func (export "print_f64_f64") (param f64 f64)))`,
};

function sharedMemoryGroups(source) {
    const chunks = [];
    const named = new Map();
    const registered = new Map();
    const before = [];
    let current, consumer;
    let invoked = false;
    for (const part of commands(source)) {
        const { syntax, type } = part;
        if (!syntax || syntax.includes('$"')) return;
        if (type === "module") {
            if (consumer || /\(\s*start\b|\b(?:memory\.grow|table\.grow|binary|quote|definition|instance)\b/.test(syntax)) return;
            const module = /^\(\s*module(?:\s+(\$[^\s()]+))?\s*(?=[()])/.exec(syntax);
            if (!module || named.has(module[1])) return;
            const imports = syntax.match(/\(\s*import\b/g) ?? [];
            if (imports.length) {
                const providers = [];
                const memory = /(\(\s*memory(?:\s+\$[^\s()]+)?\s*)?\(\s*import\s*"([^"\\]+)"\s*"[^"\\]*"\s*(\)|\(\s*memory\b)/g;
                for (const [, inline, namespace, end] of syntax.matchAll(memory)) {
                    if (Boolean(inline) !== (end === ")")) return;
                    const provider = registered.get(namespace);
                    if (!provider || provider.slot || namespace === "spectest") return;
                    provider.slot = providers.push({ namespace, provider });
                }
                if (providers.length !== imports.length || providers.length !== chunks.length) return;
                part.link = { providers, before };
                consumer = part;
            }
            current = [part];
            chunks.push(current);
            if (module[1]) named.set(module[1], current);
        } else if (type === "register") {
            const match = /^\(\s*register\s*"([^"\\]+)"(?:\s*(\$[^\s()]+))?\s*\)$/.exec(syntax);
            if (consumer || !match || registered.has(match[1])) return;
            const provider = (match[2] ? named.get(match[2]) : current)?.[0];
            if (!provider || provider.keepBinary) return;
            provider.keepBinary = true;
            registered.set(match[1], provider);
        } else {
            const action = /^\(\s*(?:assert_\w+\s*\(\s*)?(invoke|get)(?:\s+(\$[^\s()]+))?\s*"/.exec(syntax);
            if (!action) return;
            const target = action[2] ? named.get(action[2]) : current;
            if (!target) return;
            if (target[0] !== consumer && action[1] === "invoke") invoked = true;
            if (!consumer) {
                target.push(part);
                before.push({ provider: target[0], part });
            } else {
                part.slot = target[0] === consumer ? 0 : target[0].slot;
                if (part.slot) {
                    const text = part.text.replace(/^(\(\s*(?:assert_\w+\s*\(\s*)?(?:invoke|get))\s+\$[^\s()]+/, "$1 ");
                    if (text === part.text) return;
                    part.text = text;
                }
                current.push(part);
            }
        }
    }
    if (consumer && invoked) return chunks;
}

function importsSharedGlobals(text) {
    const reexports = new Set();
    for (const [, target] of text.matchAll(/\(\s*export\s*"[^"]*"\s*\(\s*func\s+([^\s()]+)\s*\)\s*\)/g)) {
        reexports.add(target);
    }
    if (!reexports.size) return false;
    const descriptors = text.replace(/\(\s*(func|global)(\s+\$[^\s()]+)?\s*(\(\s*import\s*"[^"]*"\s*"[^"]*")\s*\)/g,
        "$3 ($1$2");
    const imports = descriptors.split(/\(\s*import\b/).slice(1);
    let mutable = false;
    let functions = 0;
    for (const entry of imports) {
        const descriptor = /^\s*"[^"]*"\s*"[^"]*"\s*\(\s*(func|global)\b(?:\s+(\$[^\s()]+))?\s*/.exec(entry);
        if (!descriptor) return false;
        if (descriptor[1] === "func") {
            if (!reexports.has(descriptor[2]) && !reexports.has(String(functions))) return false;
            functions++;
        } else {
            const type = entry.slice(descriptor[0].length);
            if (/^\(\s*mut\s+[if](?:32|64)\s*\)\s*\)/.test(type)) mutable = true;
            else if (!/^[if](?:32|64)\s*\)/.test(type)) return false;
        }
    }
    return mutable && functions > 0;
}

function tableChain(parts, start) {
    const root = parts[start];
    const name = /^\(\s*module\s+(\$[^\s()]+)\s/.exec(root.syntax)?.[1];
    if (!name || !/\(\s*table\b/.test(root.syntax) || /\(\s*import\b/.test(root.syntax) ||
        parts[start + 1]?.type !== "register") return;
    const names = new Map([[name, ""]]);
    const registrations = new Map();
    const actions = [];
    const steps = [];
    let current = "";
    let end = start + 1;
    for (; end < parts.length; end++) {
        const part = parts[end];
        if (part.type === "register") {
            const registration = /^\(\s*register\s+"([^"\\]+)"(?:\s+(\$[^\s()]+))?\s*\)$/.exec(part.syntax);
            if (!registration || registrations.has(registration[1]) || registration[1] === "spectest") return;
            const owner = registration[2] ? names.get(registration[2]) : current;
            if (owner === undefined) return;
            registrations.set(registration[1], owner);
        } else if (part.type === "module") {
            const namespace = /\(\s*import\s+"([^"\\]+)"/.exec(part.syntax)?.[1];
            if (!registrations.has(namespace)) break;
            if (!/\(\s*table\b/.test(part.syntax)) return;
            current = `@table${steps.length}:`;
            const id = /^\(\s*module\s+(\$[^\s()]+)\s/.exec(part.syntax)?.[1];
            if (id && names.has(id)) return;
            if (id) names.set(id, current);
            steps.push({ part, namespace, from: registrations.get(namespace), prefix: current });
            actions.push({ type: "invoke", line: part.line, text: `(invoke "${current}")` });
        } else {
            const action = /^(\(\s*(?:assert_\w+\s*\(\s*)?invoke)\s+(?:(\$[^\s()]+)\s+)?"/.exec(part.text);
            if (!action) break;
            const prefix = action[2] ? names.get(action[2]) : current;
            if (prefix === undefined) return;
            actions.push({ ...part, text: `${action[1]} "${prefix}${part.text.slice(action[0].length)}` });
        }
    }
    if (!steps.length || steps.length > 64) return;
    for (let i = end; i < parts.length && parts[i].type !== "module"; i++) {
        if (parts[i].type === "register" || /\(\s*(?:invoke|get)\s/.test(parts[i].syntax)) return;
    }
    for (let i = 0; i < parts.length; i++) {
        if (i >= start && i < end) continue;
        const text = parts[i].syntax;
        if (text.split(/[\s()]+/).some(id => names.has(id)) ||
            [...registrations.keys()].some(key => text.includes(`"${key}"`))) return;
    }
    const cwd = mkdtempSync(join(dir, "tables-"));
    const modules = [root, ...steps.map(step => step.part)];
    writeFileSync(join(cwd, "tables.wast"), modules.map(p => p.text).join("\n"));
    const result = spawnSync("wast2json", ["--enable-all", "--no-check", "tables.wast", "-o", "tables.json"], { cwd });
    if (result.error) throw result.error;
    if (result.status !== 0) {
        assert.equal(result.status, 1, result.stderr.toString());
        return;
    }
    const { commands } = JSON.parse(readFileSync(join(cwd, "tables.json")));
    if (commands.length !== modules.length || commands.some(c => c.type !== "module")) return;
    let binary = commands[0].filename;
    for (const [i, { namespace, from, prefix }] of steps.entries()) {
        const next = `linked-${i}.wasm`;
        const status = run(driver, ["--table-step", binary, commands[i + 1].filename, namespace, from, prefix, next], cwd);
        if (status.trim() !== "linked") return;
        binary = next;
    }
    const bytes = readFileSync(join(cwd, binary)).toString("hex").replace(/../g, "\\$&");
    return { end, group: [{ type: "module", line: root.line, text: `(module binary "${bytes}")` }, ...actions] };
}

function groups(source, report) {
    if (source.includes("register") && source.includes("memory")) {
        const linked = sharedMemoryGroups(source);
        if (linked) return linked;
    }
    const chunks = [];
    const named = new Map();
    const registered = new Map();
    const shared = new Set();
    const used = new Set();
    const closed = new Set();
    const relays = new Set();
    const freshStorage = new Set(["memory", "table", "table64"]);
    const owners = new Map();
    const globals = new Map();
    const deferred = [];
    let registrationsKnown = true;
    let spectestSizeKnown = true;
    let canGrow = false;
    let current;
    const parts = [...commands(source)];
    for (let index = 0; index < parts.length; index++) {
        const part = parts[index];
        if (part.type === "module" && part.syntax && registrationsKnown) {
            const chain = tableChain(parts, index);
            if (chain) {
                chunks.push(chain.group);
                index = chain.end - 1;
                current = undefined;
                continue;
            }
        }
        const { syntax: text = part.text, type } = part;
        if (type === "register") {
            const [, key, name] = text.match(/^\(\s*register\s*"([^"]*)"(?:\s*(\$[^\s()]+))?/);
            if (key.includes("\\")) {
                registrationsKnown = false;
                registered.set("spectest", undefined);
            } else {
                const group = name ? named.get(name) : current;
                if (group) {
                    const provider = group[0];
                    if (provider.registeredAs !== undefined && provider.registeredAs !== key) closed.delete(group);
                    provider.registeredAs = key;
                }
                registered.set(key, group);
            }
            continue;
        }
        const namespaces = new Set();
        const instantiates = type === "module" || (type === "assert_trap" && /^\(\s*assert_trap\s*\(\s*module\b/.test(text));
        const storage = new Set();
        let unknown = /\(\s*module\s+(?:\$[^\s()]+\s+)?(?:binary|quote|definition|instance)\b/.test(text);
        let fresh = true;
        for (const [, key, field] of text.matchAll(/\(\s*import\b(?:\s*"([^"]*)"(?:\s*"([^"]*)")?)?/g)) {
            if (key === undefined) {
                unknown = true;
                continue;
            }
            if (field === undefined || key.includes("\\") || field.includes("\\")) unknown = true;
            namespaces.add(key);
            if (key === "spectest" && !registered.has(key)) {
                if (/^(?:memory|table|table64)$/.test(field)) storage.add(field);
                else if (!/^(?:global_[if](?:32|64)|print(?:_i32_f32|_f64_f64|_[if](?:32|64))?)$/.test(field)) unknown = true;
            } else if (!registered.get(key)) unknown = true;
            if (registered.has(key)) {
                const provider = registered.get(key);
                if (key === "spectest" || shared.has(provider) || provider?.length !== 1) fresh = false;
            }
        }
        const usesSpectestStorage = storage.size > 0;
        const starts = /\(\s*start\b/.test(text);
        if (instantiates) {
            if (unknown) {
                closed.clear();
                relays.clear();
                freshStorage.clear();
            }
            for (const field of unknown ? owners.keys() : storage) {
                if (!freshStorage.delete(field)) fresh = false;
                if (owners.has(field)) shared.add(owners.get(field));
            }
        }
        if (type === "assert_unlinkable" && namespaces.size) {
            if (assembler && registrationsKnown && !unknown && namespaces.size === 1 && !starts && !/\(\s*export\b/.test(text)) {
                const [namespace] = namespaces;
                const group = registered.get(namespace);
                if (relays.has(group) && !used.has(group) && group[0].providers.every(p => closed.has(p) && !used.has(p))) {
                    part.reexport = { namespace, relay: group[0] };
                }
            }
            const providers = [];
            let usedImports = false;
            for (const namespace of namespaces) {
                const group = registered.get(namespace);
                const builtin = namespace === "spectest" && !registered.has(namespace);
                const provider = builtin ? spectestTypes : group?.[0];
                if (!provider || provider.link) break;
                if (builtin ? !spectestSizeKnown && (namespaces.size > 1 || canGrow) : used.has(group) && canGrow) usedImports = true;
                providers.push({ namespace, provider });
            }
            if (providers.length === namespaces.size) {
                for (const { provider } of providers) provider.keepBinary = true;
                part.imports = { providers, usedImports };
                if (assembler && providers.length === 1 && registrationsKnown && (fresh || !canGrow) && !unknown && !usedImports &&
                    !/\(\s*export\b/.test(text) && closed.has(registered.get(providers[0].namespace))) {
                    providers[0].provider.keepTypedBinary = true;
                    part.imports.typed = true;
                }
            }
        } else if (type === "module" || type === "assert_trap") {
            if (/\b(?:memory\.grow|table\.grow|binary|quote)\b/.test(text)) canGrow = true;
            for (const key of namespaces) {
                if (registered.has(key)) {
                    const group = registered.get(key);
                    globals.delete(group);
                    if (starts || namespaces.size > 1 || /\(\s*export\b|\b(?:memory|table)\.grow\b/.test(text)) {
                        relays.delete(group);
                        relays.delete(owners.get(group));
                    }
                    if (!group?.[0].stateless) shared.add(group);
                    if (owners.has(group)) shared.add(owners.get(group));
                    if (starts) used.add(group);
                }
            }
        }
        if (namespaces.size === 1 && instantiates) {
            const [namespace] = namespaces;
            const boundsOnly = type === "assert_trap" && usesSpectestStorage &&
                spectestSizeKnown && !starts;
            let provider = registered.get(namespace)?.[0];
            if (namespace === "spectest" && !registered.has(namespace) && !unknown) {
                if (!usesSpectestStorage || fresh) {
                    provider = spectestTypes;
                    fresh = usesSpectestStorage;
                } else if (boundsOnly) {
                    provider = spectest;
                    fresh = true;
                } else if (type === "module" && spectestSizeKnown && !starts && storage.size === 1 && !storage.has("memory")) {
                    provider = spectest;
                    part.overwrite = true;
                } else if (type === "assert_trap" && !starts) {
                    provider = spectest;
                }
            }
            if (provider) {
                provider.keepBinary = true;
                part.link = { providers: [{ namespace, provider }], fresh, canGrow,
                    bounds: type === "assert_trap" && registrationsKnown && !unknown && !starts };
            }
        } else if (namespaces.size > 1 && instantiates && fresh && !unknown && !starts && registrationsKnown) {
            const providers = [...namespaces].map(namespace => ({
                namespace, provider: namespace === "spectest" ? spectestTypes : registered.get(namespace)[0],
            }));
            if (new Set(providers.map(p => p.provider)).size === providers.length &&
                providers.every(({ provider }) => provider === spectestTypes || provider.independent)) {
                for (const { provider } of providers) provider.keepBinary = true;
                part.link = { providers, fresh: true };
            }
        }
        if (usesSpectestStorage && starts) spectestSizeKnown = false;
        if (type === "module") {
            current = [part];
            part.independent = !unknown && !starts && !namespaces.size;
            part.stateless = part.independent && !/\(\s*(?:memory|table|global|data|elem)\b/.test(text);
            if (part.independent) closed.add(current);
            for (const field of storage) owners.set(field, current);
            part.usesSpectestStorage = usesSpectestStorage;
            part.providers = [...namespaces].map(key => registered.get(key)).filter(Boolean);
            if (registrationsKnown && !unknown && !starts && part.link?.fresh && namespaces.size === 1 &&
                closed.has(part.providers[0]) && !used.has(part.providers[0]) && importsSharedGlobals(text)) {
                globals.set(part.providers[0], current);
            }
            if (assembler && registrationsKnown && !unknown && !starts && part.link?.providers.length === 1 &&
                /\(\s*export\b/.test(text) && (part.link.providers[0].provider === spectestTypes
                    ? !usesSpectestStorage : part.link.fresh && closed.has(part.providers[0]) && !used.has(part.providers[0]))) {
                relays.add(current);
            }
            if (part.link?.fresh) {
                for (const provider of part.providers) owners.set(provider, current);
            }
            chunks.push(current);
            const name = text.match(/^\(\s*module\s+(\$[^\s()]+)/)?.[1];
            if (name) named.set(name, current);
        } else if (/^\(\s*assert_\w+\s*\(\s*module\b/.test(text)) {
            chunks.push([part]);
        } else {
            const name = text.match(/\(\s*(?:invoke|get)\s+(\$[^\s()]+)/)?.[1];
            const group = name ? named.get(name) : current;
            assert.ok(group, `missing module at line ${part.line}`);
            if (/\(\s*invoke\b/.test(text)) {
                const owner = owners.get(group);
                if (owner?.[0].link.providers.length > 1) shared.add(owner);
                if (group[0].usesSpectestStorage) spectestSizeKnown = false;
                used.add(group);
                for (const provider of group[0].providers) used.add(provider);
            }
            const consumer = globals.get(group);
            if (consumer) {
                const action = part.text.replace(/^(\(\s*(?:assert_\w+\s*\(\s*)?(?:invoke|get))\s+\$[^\s()]+(?=\s*")/, "$1 ");
                if (action === part.text) globals.delete(group);
                deferred.push({ group, consumer, index: consumer.length, part, action });
            } else if (shared.has(group)) report(part, "skipped", "state shared by linked modules");
            else group.push(part);
        }
    }
    for (const { group, consumer, index, part, action } of deferred.reverse()) {
        if (globals.get(group) !== consumer || !closed.has(group) || shared.has(consumer)) {
            report(part, "skipped", "state shared by linked modules");
        } else {
            consumer[0].link.globals = true;
            consumer.splice(index, 0, { ...part, text: action, slot: 1 });
        }
    }
    return chunks;
}

function replayState(source, pending) {
    const definitions = new Map();
    const named = new Map();
    const host = { binary: spectestTypes.binary, namespace: "spectest", dependencies: [] };
    const registered = new Map([["spectest", host]]);
    const events = [{ module: host }];
    let current;
    for (const part of commands(source)) {
        const { syntax, type } = part;
        if (!syntax || syntax.replace(/"[^"]*"/g, '""').includes('$"')) return;
        if (type === "register") {
            const match = /^\(\s*register\s*"([^"\\]+)"(?:\s*(\$[^\s()]+))?\s*\)$/.exec(syntax);
            if (!match || registered.has(match[1])) return;
            const module = match[2] ? named.get(match[2]) : current;
            if (!module || module.namespace) return;
            module.namespace = match[1];
            registered.set(match[1], module);
            continue;
        }
        const trap = type === "assert_trap" && /^\(\s*assert_trap\s*\(\s*module\b/.test(syntax);
        if (type === "module" || trap) {
            const definition = /^\(\s*module\s+definition\s+(\$[^\s()]+)/.exec(syntax);
            if (definition) {
                definitions.set(definition[1], part.original.replace(/^\(\s*module\s+definition/, "(module"));
                continue;
            }
            const instance = /^\(\s*module\s+instance\s+(\$[^\s()]+)\s+(\$[^\s()]+)\s*\)$/.exec(syntax);
            const failure = trap && /^\(\s*assert_trap\s*(\(\s*module\b[\s\S]*\))\s*("[^"\\]*")\s*\)$/.exec(part.original);
            if (failure?.[2] === '"unreachable"' && !/\(\s*start\b/.test(syntax.replace(/"(?:[^"\\]|\\.)*"/g, '""'))) return;
            const text = instance ? definitions.get(instance[2]) : trap ? failure?.[1] : part.original;
            if (!text || /^\(\s*module(?:\s+\$[^\s()]+)?\s+(?:instance|definition|binary|quote)\b/.test(text)) return;
            const descriptor = instance ? [...commands(text)][0].syntax : syntax;
            const dependencies = [];
            for (const [, key] of descriptor.matchAll(/\(\s*import\b(?:\s*"([^"\\]+)")?/g)) {
                if (!registered.has(key)) return;
                dependencies.push(registered.get(key));
            }
            const module = { text, dependencies };
            events.push({ module, part, trap: failure?.[2] });
            if (!trap) {
                current = module;
                const name = instance?.[1] ?? /^\(\s*module\s+(\$[^\s()]+)/.exec(syntax)?.[1];
                if (name) named.set(name, module);
            }
        } else if (!/^\(\s*assert_\w+\s*\(\s*module\b/.test(syntax)) {
            const action = /^\(\s*(?:assert_\w+\s*\(\s*)?(invoke|get)(?:\s+(\$[^\s()]+))?\s*"/.exec(syntax);
            if (!action) return;
            const target = action[2] ? named.get(action[2]) : current;
            if (!target) return;
            events.push({ target, part });
        }
    }
    const seen = new Set();
    for (const { target, part } of events) {
        if (!target || seen.has(target) || !pending.has(part.position)) continue;
        const component = new Set([target]);
        let previous;
        do {
            previous = component.size;
            for (const { module } of events) {
                if (module && (component.has(module) || module.dependencies.some(p => component.has(p)))) {
                    component.add(module);
                    for (const provider of module.dependencies) component.add(provider);
                }
            }
        } while (component.size !== previous);
        for (const module of component) seen.add(module);
        if (component.size < 2 || component.size > 128) continue;
        const output = join(dir, "state.wasm");
        const args = ["--state", output];
        const trace = [];
        let index = 0;
        for (const event of events) {
            const { module, target, part, trap } = event;
            if (!component.has(module ?? target)) continue;
            if (module) {
                module.prefix = `\\${(index++).toString(16).padStart(2, "0")}`;
                args.push(module.namespace ?? "", module.binary ?? assembleOriginal(module.text));
                const call = `(invoke "${module.prefix}")`;
                trace.push({ line: part?.line ?? 0, type: trap ? "assert_trap" : "assert_return",
                    text: trap ? `(assert_trap ${call} ${trap})` : `(assert_return ${call})` });
            } else {
                const text = part.text.replace(/^(\(\s*(?:assert_\w+\s*\(\s*)?(?:invoke|get))(?:\s+\$[^\s()]+)?\s*"/,
                    `$1 "${target.prefix}:`);
                if (text === part.text || /\(ref\.func\s+[^)]/.test(text)) return;
                trace.push({ ...part, text });
            }
        }
        const result = run(driver, args).trim();
        if (result !== "linked") continue;
        const bytes = readFileSync(output).toString("hex").replace(/../g, "\\$&");
        const results = [];
        check([{ type: "module", text: `(module binary "${bytes}")` }, ...trace], (command, outcome, detail) => {
            assert.notEqual(outcome, "failed", `linked trace line ${command.line}: ${detail}`);
            results.push({ command, outcome, detail });
        });
        if (results.length === trace.length && results.every(result => result.outcome === "passed")) {
            for (const { command, outcome, detail } of results) {
                if (pending.has(command.position)) pending.set(command.position, { c: command, outcome, detail });
            }
        }
    }
}

function word(n) {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(n);
    return bytes;
}

function laneWidth({ lane_type, value }) {
    const width = { i8: 8, i16: 16, i32: 32, i64: 64, f32: 32, f64: 64 }[lane_type];
    assert.ok(Array.isArray(value) && value.length * width === 128, `invalid v128 lanes: ${lane_type}`);
    return width;
}

function supportedReference({ type, value }) {
    return (type === "funcref" || type === "externref" || type === "hostref" || type === "anyref") && (value === "null" ||
        (typeof value === "string" && /^(0|[1-9]\d*)$/.test(value) && Number(value) <= 0xffffffff));
}

function encode({ type, field, args }) {
    const name = Buffer.from(field);
    if (type === "get") return Buffer.concat([word(name.length), name, word(0xffffffff)]);
    const parts = [word(name.length), name, word(args.length)];
    for (const arg of args) {
        const { type, value } = arg;
        if (type === "i32" || type === "f32") {
            parts.push(word(type === "i32" ? 32 : 125), word(Number(value)));
        } else if (supportedReference(arg)) {
            if (type === "funcref") {
                if (value === "null") parts.push(word(112));
                else parts.push(word(0xd2), word(Number(value)));
            } else {
                parts.push(word(type === "externref" ? 111 : 110), word(value === "null" ? 0 : 1));
                if (value !== "null") parts.push(word(Number(value)));
            }
        } else if (type === "v128") {
            const width = laneWidth(arg);
            const bits = value.reduceRight((packed, lane) => {
                const n = BigInt(lane);
                assert.equal(BigInt.asUintN(width, n), n, `out of range ${arg.lane_type} lane: ${lane}`);
                return (packed << BigInt(width)) | n;
            }, 0n);
            const bytes = Buffer.alloc(16);
            bytes.writeBigUInt64LE(BigInt.asUintN(64, bits));
            bytes.writeBigUInt64LE(bits >> 64n, 8);
            parts.push(word(123), bytes);
        } else {
            assert(type === "i64" || type === "f64");
            const bytes = Buffer.alloc(8);
            bytes.writeBigUInt64LE(BigInt(value));
            parts.push(word(type === "i64" ? 64 : 124), bytes);
        }
    }
    return Buffer.concat(parts);
}

function matchesBits(type, got, want) {
    if (type !== "f32" && type !== "f64") return got === want;
    if (want !== "nan:canonical" && want !== "nan:arithmetic") return got === want;
    const wide = type === "f64";
    if (BigInt(got) >= (wide ? 1n << 64n : 1n << 32n)) return false;
    const bits = BigInt(got) & (wide ? 0x7fffffffffffffffn : 0x7fffffffn);
    const canonical = wide ? 0x7ff8000000000000n : 0x7fc00000n;
    return want === "nan:canonical" ? bits === canonical : bits >= canonical;
}

function matches(got, expected) {
    if (expected.wildcard === "extern") return /^externref (?:\d+|wrapped:[1-9]\d*)$/.test(got);
    if (expected.wildcard === "struct") return /^structref [1-9]\d*$/.test(got);
    if (expected.wildcard === "func") return /^funcref \d+$/.test(got);
    if (expected.wildcard === "i31") return /^i31ref \d+$/.test(got);
    if (expected.wildcard === "array") return /^arrayref [1-9]\d*$/.test(got);
    if (expected.wildcard === "eq") return /^(?:(?:array|struct)ref [1-9]\d*|i31ref \d+)$/.test(got);
    if (expected.wildcard === "null") return /^(func|extern|any|exn|i31|array|struct)ref null$/.test(got);
    if (expected.family) {
        const family = expected.family === "none" ? "any" : expected.family.replace(/^no/, "");
        return got === `${family}ref null`;
    }
    const { type, value, lane_type } = expected;
    if (type === "funcref" || type === "externref") {
        return supportedReference(expected) && got === `${type} ${value}`;
    }
    const result = /^(\w+) (\d+)$/.exec(got);
    if (!result || result[1] !== type) return false;
    if (type !== "v128") return matchesBits(type, result[2], value);
    const width = laneWidth(expected);
    const bits = BigInt(result[2]);
    if (bits >= 1n << 128n) return false;
    return value.every((want, i) => {
        const lane = BigInt.asUintN(width, bits >> BigInt(i * width));
        return matchesBits(lane_type, lane.toString(), want);
    });
}

function reason(result) {
    if (result.startsWith("unsupported ")) return `outside profile at byte ${result.split(" ")[1]}`;
    if (/^(limit |MemoryLimit|Budget|OperandLimit)/.test(result)) return `host limit: ${result}`;
}

function assembleTable(body) {
    const field = /^\s*\(table\s+(?:(i32|i64)\s+)?(\S+)(?:\s+(\S+))?\s+(funcref|externref)\s*\)\s*$/.exec(body);
    if (!field) return;
    const [, address, min, max, element] = field;
    const flags = (address === "i64" ? 4 : 0) | (max === undefined ? 0 : 1);
    const section = [1, element === "funcref" ? 0x70 : 0x6f, flags];
    for (const token of max === undefined ? [min] : [min, max]) {
        if (!/^(?:[0-9](?:_?[0-9])*|0x[\da-fA-F](?:_?[\da-fA-F])*)$/.test(token)) return;
        let value = BigInt(token.replaceAll("_", ""));
        if (value >= 1n << 64n) return;
        do {
            const low = Number(value & 127n);
            value >>= 7n;
            section.push(value ? low | 128 : low);
        } while (value);
    }
    return Buffer.from([0, 97, 115, 109, 1, 0, 0, 0, 4, section.length, ...section]);
}

function assembleOriginal(text, cwd = mkdtempSync(join(dir, "module-"))) {
    writeFileSync(join(cwd, "input.wat"), text);
    run(assembler, ["-d", "-u", "input.wat", "-o", "input.wasm"], cwd);
    return join(cwd, "input.wasm");
}

function check(parts, report, retry = false) {
    const link = parts[0].link;
    const providers = [];
    function skipGroup(detail) {
        for (const part of parts) {
            if (part.type.startsWith("assert_")) report(part, "skipped", detail);
        }
    }
    if (link) {
        if (!link.providers.every(p => p.provider.binary)) return skipGroup("linking");
        if (link.before) {
            if (link.before.some(({ part }) => !part.encoded)) return skipGroup("incomplete provider trace");
            providers.push("--shared-from", String(link.before.length));
        } else if (link.globals) providers.push("--globals-from");
        else if (link.providers.length > 1) providers.push("--fresh-from");
        for (const { namespace, provider } of link.providers) providers.push(namespace, provider.binary);
        if (!link.before && !link.fresh) providers.push(parts[0].overwrite ? "overwritten" : "stateless");
    }
    let source = parts.map(p => p.text).join("\n")
        .replace(/\\u\{[\da-fA-F]+(?:_[\da-fA-F]+)+\}/g, s => s.replaceAll("_", ""));
    const first = parts[0];
    if (first.type === "assert_unlinkable" && !first.imports?.providers.every(p => p.provider.binary)) {
        if (first.reexport || first.imports?.typed) {
            const match = /^\(\s*assert_unlinkable\s*(\(\s*module\b[\s\S]*\))\s*"(unknown import|incompatible import type)"\s*\)$/.exec(first.original);
            if (match && (first.reexport || first.imports.providers[0].provider.typedBinary)) {
                const [, consumer, expected] = match;
                const input = assembleOriginal(consumer);
                let status;
                if (first.reexport) {
                    const { namespace, relay } = first.reexport;
                    const [{ namespace: source, provider }] = relay.link.providers;
                    relay.originalBinary ??= assembleOriginal(relay.original);
                    provider.originalBinary ??= assembleOriginal(provider.original ?? provider.text);
                    status = run(driver, ["--reexports", input, namespace, relay.originalBinary, source, provider.originalBinary]).trim();
                } else {
                    const [{ namespace, provider }] = first.imports.providers;
                    status = run(driver, ["--typed-imports", input, namespace, provider.typedBinary]).trim();
                }
                if (reason(status)) return skipGroup(reason(status));
                return report(first, status === expected ? "passed" : "failed", `expected ${expected}, got ${status}`);
            }
        }
        return skipGroup("linking");
    }
    const typed = !/\(module (?:binary|quote)\b/.test(source) && /\(ref\s/.test(source);
    if (typed && !assembler) return skipGroup("typed references");
    const reference = typed || retry || (first.keepTypedBinary && /\(\s*(?:sub|rec)\b/.test(first.syntax));
    if (reference && link?.before) return skipGroup("shared memory reference assembly");
    if (reference && link?.globals) return skipGroup("shared globals reference assembly");
    let referenceInput;
    if (reference) {
        if (parts[0].type === "module") {
            const cwd = first.keepTypedBinary ? mkdtempSync(join(dir, "provider-")) : dir;
            referenceInput = assembleOriginal(first.original ?? first.text, cwd);
            const lowered = join(cwd, "actions.wasm");
            const status = run(driver, providers.length ? [referenceInput, "--linked-actions", lowered, ...providers]
                : ["--validate-actions", referenceInput, lowered]).trim();
            if (first.keepTypedBinary && (status === "lowered" || /^unsupported \d+$/.test(status))) {
                first.typedBinary = referenceInput;
            }
            if (reason(status)) return skipGroup(reason(status));
            if (status !== "valid" && status !== "lowered") {
                report(parts[0], "failed", status);
                return skipGroup(`module failed: ${status}`);
            }
            const name = parts[0].text.match(/^\(module\s+(\$[^\s()]+)/)?.[1] ?? "";
            const bytes = readFileSync(status === "lowered" ? lowered : referenceInput).toString("hex").replace(/../g, "\\$&");
            source = [`(module ${name} binary "${bytes}")`, ...parts.slice(1).map(p => p.text)].join("\n");
        } else {
            writeFileSync(join(dir, "input.wast"), parts[0].original ?? source);
            run(assembler, ["-d", "-u", "input.wast", "-o", "input.bin.wast"], dir);
            source = readFileSync(join(dir, "input.bin.wast"), "utf8");
            assert.match(source, /\(module\s+(?:\$[^\s()]+\s+)?binary\b/);
        }
    }
    writeFileSync(join(dir, "test.wast"), source);
    const wabt = spawnSync("wast2json", ["--enable-all", "--no-check", "test.wast", "-o", "test.json"],
        { cwd: dir, encoding: "utf8" });
    if (wabt.error) throw wabt.error;
    if (wabt.status !== 0) {
        assert.equal(wabt.status, 1, wabt.stderr);
        const error = wabt.stderr.split("\n")[0].split("error: ")[1];
        assert.ok(error, wabt.stderr);
        if (typed) return skipGroup(`typed reference action: ${error}`);
        if (retry) assert.fail(wabt.stderr);
        const hostLimit = /invalid int "0x1_0000_0000"|alignment must be power-of-two/.test(error);
        const exceptions = /\b(?:try_table|throw_ref|exnref|catch_ref)\b/.test(source);
        const gc = /\(array\.|\(struct\.|\(i31\.|\(ref\.(?:i31|test|cast)|\(br_on_cast|\((?:any|extern)\.convert_\w+\b|\b(?:anyref|eqref|i31ref|structref|arrayref)\b/.test(source);
        const references = /\((?:rec|sub|table)\b|\b(?:return_)?call_ref\b|br_on_null|ref\.(?:as_non_null|eq)/.test(source);
        if (assembler && !/\(module\s+(?:\$[^\s()]+\s+)?(?:binary|quote|definition|instance)\b/.test(source) &&
            (hostLimit || (/^unexpected token\b/.test(error) && (exceptions || gc || references)))) {
            return check(parts, report, true);
        }
        if (error.includes("table elem type must be a reference type")) return skipGroup("tables");
        if (/\(import\b|\(module (?:instance|definition)\b/.test(source)) return skipGroup("linking");
        if (/\(table\b|\(rec\b|\b(?:return_)?call_ref\b|br_on_null|ref\.as_non_null|funcref|externref/.test(source)) {
            return skipGroup("tables or references");
        }
        if (hostLimit) {
            return skipGroup(`WABT host limit: ${error}`);
        }
        if (source.includes("(@")) return skipGroup(`WABT annotation syntax: ${error}`);
        if (source.includes('$"')) return skipGroup(`WABT quoted identifier: ${error}`);
        if (/^unexpected token\b/.test(error) && /\(sub\b/.test(source)) {
            return skipGroup(`WABT parser: subtyping syntax (${error})`);
        }
        if (/^unexpected token\b/.test(error) && exceptions) {
            return skipGroup(`WABT parser: exception syntax (${error})`);
        }
        if (/^unexpected token\b/.test(error) && gc) {
            return skipGroup(`WABT parser: GC syntax (${error})`);
        }
        assert.fail(wabt.stderr);
    }
    const { commands } = JSON.parse(readFileSync(join(dir, "test.json")));
    assert.equal(commands.length, parts.length);
    for (const [i, command] of commands.entries()) {
        command.line = parts[i].line;
        command.position = parts[i].position;
        if (link?.before && i) command.slot = parts[i].slot;
        if (link?.globals && i) command.slot = parts[i].slot ?? 0;
        if (parts[i].wildcard) command.expected.at(-1).wildcard = parts[i].wildcard;
        if (parts[i].family) command.expected.at(-1).family = parts[i].family;
        if (parts[i].references?.some(t => t !== "externref")) {
            const refs = [...command.action.args, ...(command.expected ?? [])].filter(v => v.type === "externref");
            assert.equal(refs.length, parts[i].references.length);
            refs.forEach((v, j) => v.type = parts[i].references[j]);
        }
    }
    const [module, ...actions] = commands;
    const { type, filename } = module;
    const args = [reference && type === "module" ? referenceInput : join(dir, filename)];
    if (module.module_type === "text" && type === "assert_invalid") {
        const body = readFileSync(join(dir, filename), "utf8");
        writeFileSync(join(dir, "quoted.wast"), `(module ${body}\n)`);
        const assembled = spawnSync("wast2json", ["--enable-all", "--no-check", "quoted.wast", "-o", "quoted.json"],
            { cwd: dir, encoding: "utf8" });
        if (assembled.error) throw assembled.error;
        if (assembled.status !== 0) {
            assert.equal(assembled.status, 1, assembled.stderr);
            const binary = assembleTable(body);
            if (!binary) return skipGroup("text assembly");
            args[0] = join(dir, "quoted-table.wasm");
            writeFileSync(args[0], binary);
        } else {
            const quoted = JSON.parse(readFileSync(join(dir, "quoted.json"))).commands;
            assert.equal(quoted.length, 1);
            assert.equal(quoted[0].type, "module");
            args[0] = join(dir, quoted[0].filename);
        }
    } else if (module.module_type === "text") {
        if (type !== "assert_malformed") return skipGroup("text module");
        const status = run(driver, ["--text", join(dir, filename)]).trim();
        if (/^malformed \d+$/.test(status)) return report(module, "passed");
        assert.ok(status === "tokens" || reason(status), status);
        return skipGroup(reason(status) ?? "text grammar");
    }
    if (type === "assert_unlinkable") {
        const { providers, usedImports } = parts[0].imports;
        const pairs = providers.flatMap(({ namespace, provider }) => [namespace, provider.binary]);
        const status = run(driver, [usedImports ? "--used-imports" : "--imports", args[0], ...pairs]).trim();
        if (reason(status)) return skipGroup(reason(status));
        return report(module, status === module.text ? "passed" : "failed", `expected ${module.text}, got ${status}`);
    }
    const text = parts[0].text;
    if (!reference && /\b(?:memory\.init|data\.drop)\b/.test(text) && !/\b(?:binary|quote)\b/.test(text)) {
        const bytes = readFileSync(args[0]);
        let code;
        for (let pos = 8; pos < bytes.length;) {
            const id = bytes[pos];
            if (id === 11 || id === 12) {
                code = undefined;
                break;
            }
            if (id === 10) code = pos;
            pos++;
            let size = 0;
            for (let shift = 0; ; shift += 7) {
                assert.ok(pos < bytes.length && shift <= 28);
                const byte = bytes[pos++];
                size += (byte & 127) * 2 ** shift;
                if (byte < 128) break;
            }
            pos += size;
            assert.ok(pos <= bytes.length);
        }
        if (code !== undefined) {
            writeFileSync(args[0], Buffer.concat([bytes.slice(0, code), Buffer.from([12, 1, 0]), bytes.slice(code)]));
        }
    }
    const calls = [];
    if (type === "module" || type === "assert_uninstantiable") {
        let blocked;
        for (const command of actions) {
            const action = command.action;
            if (action.type !== "invoke" && action.type !== "get") {
                report(command, "skipped", `host action: ${action.type}`);
                continue;
            }
            if (action.type === "invoke" && action.args.some(arg =>
                !["i32", "i64", "f32", "f64", "v128"].includes(arg.type) && !supportedReference(arg))) {
                blocked = "unsupported argument type";
            }
            if (blocked) report(command, "skipped", blocked);
            else calls.push(command);
        }
        const path = join(dir, "trace");
        const trace = link?.before
            ? link.before.flatMap(({ provider, part }) => [word(provider.slot), part.encoded])
            : [];
        for (const c of calls) {
            if (link?.before || link?.globals) trace.push(word(c.slot));
            const encoded = encode(c.action);
            if (first.slot) c.encoded = encoded;
            trace.push(encoded);
        }
        writeFileSync(path, Buffer.concat(trace));
        args.push(path, ...providers);
    }
    let [status, ...results] = run(driver, args).trimEnd().split("\n");
    if (type === "assert_uninstantiable" && link?.bounds && reason(status)) {
        const [{ namespace, provider }] = link.providers;
        status = run(driver, [link.canGrow ? "--grown-bounds" : "--segment-bounds",
            args[0], namespace, provider.binary]).trim();
    }
    const skip = reason(status);
    if (type !== "module") {
        assert.equal(actions.length, 0);
        if (skip) return report(module, "skipped", skip);
        const want = type === "assert_uninstantiable" ? module.text : type.slice("assert_".length);
        const got = status.startsWith("Unreachable {") ? "unreachable"
            : status.startsWith("DataBounds(") ? "out of bounds memory access"
            : status.startsWith("ElementBounds(") ? "out of bounds table access" : status.split(" ")[0];
        report(module, got === want ? "passed" : "failed", `expected ${want}, got ${status}`);
        return;
    }
    if (status !== "instance") {
        if (!skip) report(module, "failed", status);
        for (const c of calls) report(c, "skipped", skip ?? `module failed: ${status}`);
        return;
    }
    if (parts[0].keepBinary && !parts[0].link && !parts[0].typedBinary) {
        const binary = join(mkdtempSync(join(dir, "provider-")), "module.wasm");
        writeFileSync(binary, readFileSync(args[0]));
        parts[0].binary = binary;
    }
    let blocked;
    for (const c of calls) {
        if (blocked) {
            report(c, "skipped", blocked);
            continue;
        }
        const got = results.shift();
        assert.ok(got, `missing result for line ${c.line}`);
        if (c.type === "assert_exhaustion") {
            report(c, got === "FrameLimit" && c.text === "call stack exhausted" ? "passed" : "failed",
                `${c.action.field}: expected ${c.text}, got ${got}`);
            continue;
        }
        blocked = reason(got);
        if (blocked) {
            report(c, "skipped", blocked);
            continue;
        }
        let ok;
        let want;
        if (c.type === "assert_return" && c.either !== undefined) {
            assert.equal(c.expected, undefined);
            assert.ok(Array.isArray(c.either) && c.either.length >= 2);
            for (const option of c.either) {
                assert.equal(option.type, c.either[0].type);
                if (option.type === "v128") laneWidth(option);
                else assert.equal(option.type, "i64");
            }
            want = c.either.map(v => v.type === "v128" ? `v128 ${v.lane_type} ${v.value}` : `${v.type} ${v.value}`).join(" or ");
            ok = c.either.some(v => matches(got, v));
        } else if (c.type === "assert_return") {
            want = c.expected.map(v => {
                if (v.wildcard) return `(ref.${v.wildcard})`;
                if (v.family) return `(ref.null ${v.family})`;
                return v.type === "v128" ? `v128 ${v.lane_type} ${v.value}` : `${v.type} ${v.value}`;
            }).join(", ") || "void";
            const values = got === "void" ? [] : got.split(", ");
            ok = values.length === c.expected.length && values.every((v, i) => matches(v, c.expected[i]));
        } else if (c.type === "assert_exception") {
            want = "uncaught exception";
            ok = /^exception \d+$/.test(got);
        } else if (c.type === "assert_trap") {
            want = c.text;
            ok = got === want || (want === "uninitialized element" && /^uninitialized element \d+$/.test(got));
        } else {
            assert.equal(c.type, "action");
            want = "successful invocation";
            ok = got === "void" || got.split(", ").every(v => {
                const [type, value] = v.split(" ");
                return /^(i32|i64|f32|f64|v128) \d+$/.test(v) ||
                    (supportedReference({ type, value }) && v === `${type} ${value}`);
            });
        }
        report(c, ok ? "passed" : "failed", `${c.action.field}: expected ${want}, got ${got}`);
    }
    assert.equal(results.length, 0);
    if (first.slot && !blocked && calls.length === actions.length) {
        for (const [i, c] of calls.entries()) parts[i + 1].encoded = c.encoded;
    }
}

function checkSharedMemory() {
    const source = `(module $P
        (memory (export "mem") 1)
        (func (export "write") (param i32)
            (i32.store8 (i32.const 0) (local.get 0)) unreachable)
        (func (export "read") (result i32) (i32.load16_u (i32.const 0))))
    (register "p" $P)
    (assert_trap (invoke $P "write" (i32.const 7)) "unreachable")
    (module
        (import "p" "mem" (memory 1))
        (data (i32.const 1) "\\01")
        (data (i32.const 1) "\\02")
        (func (export "read") (result i32) (i32.load16_u (i32.const 0)))
        (func (export "write") (i32.store8 (i32.const 0) (i32.const 8)) unreachable))
    (assert_return (invoke "read") (i32.const 519))
    (assert_trap (invoke "write") "unreachable")
    (assert_return (invoke $P "read") (i32.const 520))
    (assert_trap (invoke $P "write" (i32.const 9)) "unreachable")
    (assert_return (invoke "read") (i32.const 521))`;
    let checked = 0;
    function report(command, outcome, detail) {
        assert.equal(outcome, "passed", `shared memory line ${command.line}: ${detail}`);
        checked++;
    }
    for (const parts of groups(source, report)) check(parts, report);
    assert.equal(checked, 6);
    console.log("Generated shared memory assertions", checked);
}

function checkReservedOpcodes(binary) {
    const primary = new Set([0x05, 0x0b]);
    const prefixes = new Map([0xfb, 0xfc, 0xfd].map(byte => [byte, new Set()]));
    for (const grammar of binary.split(/^grammar /m)) {
        if (!grammar.startsWith("Binstr/")) continue;
        for (const [, byte, sub] of grammar.matchAll(/^  \| (0x[0-9A-F]+)(?: (\d+):Bu32)?/gm)) {
            primary.add(Number(byte));
            if (sub !== undefined) prefixes.get(Number(byte)).add(Number(sub));
        }
    }
    assert.deepEqual([primary.size, ...Array.from(prefixes.values(), codes => codes.size)], [197, 31, 18, 256]);
    const cases = [];
    for (let byte = 0; byte < 256; byte++) {
        if (!primary.has(byte)) cases.push([byte]);
    }
    const reserved = cases.length;
    for (const [prefix, codes] of prefixes) {
        const next = Math.max(...codes) + 1;
        for (let code = 0; code <= next; code++) {
            if (codes.has(code)) continue;
            cases.push(code < 128 ? [prefix, code] : [prefix, 128 | (code & 127), code >> 7]);
        }
        cases.push([prefix, 255, 255, 255, 255, 15]);
    }
    const path = join(dir, "reserved.wasm");
    const failures = [];
    for (const instruction of cases) {
        const body = [0, ...instruction, 0x0b];
        writeFileSync(path, Buffer.from([
            0, 97, 115, 109, 1, 0, 0, 0, 1, 4, 1, 0x60, 0, 0, 3, 2, 1, 0,
            10, body.length + 2, 1, body.length, ...body,
        ]));
        const status = run(driver, [path]).trim();
        if (status !== "malformed 23") failures.push(`${Buffer.from(instruction).toString("hex")}: ${status}`);
    }
    console.log("Generated reserved opcodes", { primary: reserved, prefixed: cases.length - reserved, failed: failures.length });
    assert.deepEqual(failures, [], "expected malformed 23 for reserved opcodes");
}

function checkNumericTypes() {
    const spec = file => run("git", ["show", `${revision}:specification/wasm-3.0/${file}.spectec`], repo);
    const text = spec("6.3-text.instructions");
    const scalarNames = new Set();
    const vectorNames = new Set();
    for (const [, name] of text.matchAll(/^  \| "((?:i32|i64|f32|f64|v128|i8x16|i16x8|i32x4|i64x2|f32x4|f64x2)\.[^"]+)"/gm)) {
        (/^[if](?:32|64)\./.test(name) ? scalarNames : vectorNames).add(name);
    }
    assert.equal(scalarNames.size, 163);
    assert.equal(vectorNames.size, 256);
    const tokens = [...scalarNames, ...vectorNames].map(name => {
        if (name === "v128.const") return `${name} i32x4 0 0 0 0`;
        if (name.endsWith(".const")) return `${name} 0`;
        if (name === "i8x16.shuffle") return name + " 0".repeat(16);
        if (/_lane(?:_[su])?$/.test(name)) return `${name} 0`;
        return name;
    });
    const sample = join(dir, "numeric-tokens.wat");
    writeFileSync(sample, `(module (func unreachable ${tokens.join("\n")}))`);
    assert.equal(run(driver, ["--text", sample]).trim(), "tokens");
    const validation = spec("2.3-validation.instructions");
    const binary = spec("5.3-binary.instructions");
    checkReservedOpcodes(binary);
    const rules = new Map();
    for (const [, kind, inputs, result] of validation.matchAll(
        /^  C \|- (V?(?:CONST|UNOP|BINOP|RELOP|CVTOP)|VVUNOP|VVBINOP|VVTERNOP|VTERNOP|VEXTTERNOP|VSHUFFLE|V{0,2}TESTOP|VNARROW|VSWIZZLOP|VEXTUNOP|VEXTBINOP|VSHIFTOP|VSPLAT|VEXTRACT_LANE|VREPLACE_LANE|VBITMASK) [^:\n]+ : (.*) -> (.*)$/gm)) {
        rules.set(kind, inputs === "eps" ? [result] : [...inputs.split(" "), result]);
    }
    assert.equal(rules.size, 28);
    assert.deepEqual(rules.get("VSHUFFLE"), ["V128", "V128", "V128"]);
    for (const kind of ["VVTERNOP", "VTERNOP", "VEXTTERNOP"]) {
        assert.deepEqual(rules.get(kind), ["V128", "V128", "V128", "V128"]);
    }
    assert.deepEqual(rules.get("VBINOP"), ["V128", "V128", "V128"]);
    assert.deepEqual(rules.get("VCVTOP"), ["V128", "V128"]);
    assert.deepEqual(rules.get("VNARROW"), ["V128", "V128", "V128"]);
    assert.deepEqual(rules.get("VSWIZZLOP"), ["V128", "V128", "V128"]);
    assert.deepEqual(rules.get("VEXTUNOP"), ["V128", "V128"]);
    assert.deepEqual(rules.get("VEXTBINOP"), ["V128", "V128", "V128"]);
    assert.deepEqual(rules.get("VSHIFTOP"), ["V128", "I32", "V128"]);
    assert.deepEqual(rules.get("VSPLAT"), ["$unpackshape(sh)", "V128"]);
    assert.deepEqual(rules.get("VEXTRACT_LANE"), ["V128", "$unpackshape(sh)"]);
    assert.deepEqual(rules.get("VREPLACE_LANE"), ["V128", "$unpackshape(sh)", "V128"]);
    for (const kind of ["VVTESTOP", "VTESTOP", "VBITMASK"]) {
        assert.deepEqual(rules.get(kind), ["V128", "I32"]);
    }
    const tags = { I32: 127, I64: 126, F32: 125, F64: 124, V128: 123 };
    const seen = new Set();
    const path = join(dir, "numeric.wasm");
    let rejected = 0;
    function exercise(line, instruction, signature, memory = false, results = 1) {
        assert.ok(signature.every(Number.isInteger), line);
        const key = instruction.join(" ");
        assert.ok(!seen.has(key), line);
        seen.add(key);
        const inputs = signature.slice(0, signature.length - results);
        const body = [0, ...inputs.flatMap((_, i) => [0x20, i]), ...instruction, 0x0b];
        function checkSignature(types, expected) {
            const type = [1, 0x60, inputs.length, ...types.slice(0, inputs.length), results, ...types.slice(inputs.length)];
            writeFileSync(path, Buffer.from([
                0, 97, 115, 109, 1, 0, 0, 0, 1, type.length, ...type, 3, 2, 1, 0,
                ...(memory ? [5, 3, 1, 0, 1] : []),
                10, body.length + 2, 1, body.length, ...body,
            ]));
            const status = run(driver, [path]).trim().split(" ")[0];
            assert.equal(status, expected, `${line} with signature ${types}: ${status}`);
        }
        checkSignature(signature, "valid");
        for (const [i, original] of signature.entries()) {
            for (const replacement of Object.values(tags)) {
                if (replacement === original) continue;
                const changed = signature.slice();
                changed[i] = replacement;
                checkSignature(changed, "invalid");
                rejected++;
            }
        }
    }
    const encoding = /^  \| (0x[0-9A-F]+)(.*?) => (CONST|UNOP|BINOP|TESTOP|RELOP|CVTOP) ([IF]\d+)(?: ([IF]\d+))?/gm;
    for (const [line, byte, immediate, kind, first, second] of binary.matchAll(encoding)) {
        const types = { nt: first, nt_1: first, nt_2: second, I32: "I32" };
        const instruction = [Number(byte)];
        if (kind === "CONST") {
            const size = { I32: 1, I64: 1, F32: 4, F64: 8 }[first];
            instruction.push(...Array(size).fill(0));
        } else if (Number(byte) === 0xfc) {
            const [, sub] = immediate.match(/^ ([0-7]):Bu32$/);
            instruction.push(Number(sub));
        } else assert.equal(immediate, "", line);
        exercise(line, instruction, rules.get(kind).map(name => tags[types[name]]));
    }
    assert.equal(seen.size, 140);
    assert.equal(rejected, 1408);
    const vector = /^  \| 0xFD (\d+):Bu32.* => (VCONST|VRELOP|VUNOP|VBINOP|VVUNOP|VVBINOP|VVTERNOP|VSHUFFLE|VCVTOP|VNARROW|VSWIZZLOP|VEXTUNOP|VEXTBINOP|VSHIFTOP|VSPLAT|VEXTRACT_LANE|VREPLACE_LANE|VVTESTOP|VTESTOP|VBITMASK) (.*)$/gm;
    for (const [line, sub, kind, operands] of binary.matchAll(vector)) {
        if (operands.includes("RELAXED")) continue;
        const code = Number(sub);
        assert.ok(code < 256, line);
        const instruction = code < 128 ? [0xfd, code] : [0xfd, code, 1];
        if (kind === "VCONST") instruction.push(...Array(16).fill(0));
        if (kind === "VSHUFFLE") instruction.push(...Array.from({ length: 16 }, (_, i) => 31 - i));
        if (kind.endsWith("_LANE")) instruction.push(0);
        const signature = rules.get(kind).map(name => {
            if (name !== "$unpackshape(sh)") return tags[name];
            const [, lane] = operands.match(/^\((I8|I16|I32|I64|F32|F64) X `\d+\)(?:(?: [SU])? l)?$/);
            return lane === "I8" || lane === "I16" ? tags.I32 : tags[lane];
        });
        exercise(line, instruction, signature);
    }
    assert.equal(seen.size, 354);
    assert.equal(rejected, 3680);
    const memoryRules = /^  C \|- (V(?:LOAD|STORE)(?:_LANE)?) V128 .* : (.*) -> (.*)\n  -- if C\.MEMS\[x\] = at lim PAGE$/gm;
    const memoryEncodings = /^  \| 0xFD (\d+):Bu32 \(x,ao\):Bmemarg( i:Blaneidx)? => (V(?:LOAD|STORE)(?:_LANE)?) V128 .*$/gm;
    const validationRules = [...validation.matchAll(memoryRules)];
    assert.equal(validationRules.length, 7);
    for (const [, kind, input, result] of validationRules) {
        assert.equal(input, kind === "VLOAD" ? "at" : "at V128");
        assert.equal(result, kind.startsWith("VSTORE") ? "eps" : "V128");
        rules.set(kind, [...input.split(" "), ...(result === "eps" ? [] : [result])]);
    }
    for (const [line, sub, lane, kind] of binary.matchAll(memoryEncodings)) {
        assert.equal(Boolean(lane), kind.endsWith("_LANE"), line);
        const instruction = [0xfd, Number(sub), 0, 0];
        if (lane) instruction.push(0);
        const signature = rules.get(kind).map(name => name === "at" ? tags.I32 : tags[name]);
        exercise(line, instruction, signature, true, kind.startsWith("VSTORE") ? 0 : 1);
    }
    assert.equal(seen.size, 376);
    assert.equal(rejected, 3872);
    const relaxed = /^  \| 0xFD (\d+):Bu32 => (VSWIZZLOP|VCVTOP|VTERNOP|VBINOP|VEXTBINOP|VEXTTERNOP) .* RELAXED_.*$/gm;
    for (const [line, sub, kind] of binary.matchAll(relaxed)) {
        const code = Number(sub);
        assert.ok(256 <= code && code < 276, line);
        exercise(line, [0xfd, 0x80 | (code & 0x7f), code >> 7], rules.get(kind).map(name => tags[name]));
    }
    assert.equal(seen.size, 396);
    assert.equal(rejected, 4132);
    console.log("Generated numeric signatures", { accepted: seen.size, rejected });
}

const files = run("git", ["ls-tree", "-r", "--name-only", tree], repo).split("\n").filter(f => f.endsWith(".wast"));
assert.ok(files.length);
console.log(`WebAssembly/spec ${revision}, wast2json ${run("wast2json", ["--version"]).trim()}`);
const dir = mkdtempSync(join(tmpdir(), "rattle-core-"));
const total = { passed: 0, failed: 0, skipped: 0 };
const directories = {};
const passed = {};
const regressions = [];
try {
    check([spectest], (_, outcome, detail) => assert.fail(`spectest ${outcome}: ${detail}`));
    assert.ok(spectest.binary, "spectest globals provider failed to instantiate");
    check([spectestTypes], (_, outcome, detail) => assert.fail(`spectest types ${outcome}: ${detail}`));
    assert.ok(spectestTypes.binary, "spectest type provider failed to instantiate");
    if (assembler) {
        const source = `(module (type $s (struct (field i32)))
            (func (export "new") (result anyref) (struct.new_default $s)))
            (assert_return (invoke "new") (ref.eq))`;
        const results = [];
        const report = (c, outcome, detail) => {
            assert.equal(outcome, "passed", detail);
            results.push(c.type);
        };
        for (const parts of groups(source, report)) check(parts, report);
        assert.deepEqual(results, ["assert_return"]);
        for (const n of [127, 128]) {
            const params = `(param ${"i32 ".repeat(n)})`;
            const args = `(i32.const 17) ${"(i32.const 0) ".repeat(n - 2)}(i32.const 0xc0000001)`;
            const last = `(ref.i31 (local.get ${n - 1}))`;
            const read = `(assert_return (invoke "read" ${args})
                (i32.const 1073741825) (i32.const -1073741823) (i32.const 1) (i32.const 1) (i32.const 17))`;
            const boundary = `(module
                (func (export "read") ${params} (result i32 i32 i32 i32 i32)
                    (i31.get_u ${last}) (i31.get_s ${last}) (ref.is_null (ref.null i31))
                    (ref.eq ${last} (ref.i31 (i32.const 0x40000001))) (local.get 0))
                (func (export "null") ${params} (result i32) (i31.get_u (ref.null i31))))
                ${read}
                (assert_trap (invoke "null" ${args}) "null i31 reference")
                ${read}`;
            results.length = 0;
            for (const parts of groups(boundary, report)) check(parts, report);
            assert.deepEqual(results, ["assert_return", "assert_trap", "assert_return"]);
        }
    }
    checkSharedMemory();
    checkNumericTypes();
    for (const file of files) {
        const directory = file.includes("/") ? file.split("/")[0] : "core";
        const directoryCounts = directories[directory] ??= { passed: 0, failed: 0, skipped: 0 };
        const counts = { passed: 0, failed: 0, skipped: 0 };
        const source = run("git", ["show", `${tree}/${file}`], repo);
        const remaining = new Map();
        for (const command of commands(source)) {
            if (command.type.startsWith("assert_")) remaining.set(command.position, command.line);
        }
        function report(c, outcome, detail) {
            if (c.type.startsWith("assert_")) {
                assert.ok(remaining.delete(c.position), `${file}:${c.line}: duplicate or unknown assertion`);
            } else if (outcome !== "failed") return;
            if (outcome !== "passed") console.log(`${file}:${c.line}: ${c.type} ${outcome}: ${detail}`);
            else passed[c.type] = (passed[c.type] ?? 0) + 1;
            if (outcome === "skipped" && (assembler || requiredLines[file]?.some(([lo, hi]) => lo <= c.line && c.line <= hi))) {
                regressions.push(`${file}:${c.line}: ${detail}`);
            }
            counts[outcome]++;
            total[outcome]++;
            directoryCounts[outcome]++;
        }
        const pending = new Map();
        function record(c, outcome, detail) {
            if (assembler && outcome === "skipped" && /^assert_(return|trap)$/.test(c.type) && c.position !== undefined) {
                assert.ok(!pending.has(c.position));
                pending.set(c.position, { c, outcome, detail });
            } else report(c, outcome, detail);
        }
        for (const parts of groups(source, record)) check(parts, record);
        if (pending.size && /(?:\(\s*register\b|"spectest")/.test(source)) replayState(source, pending);
        for (const { c, outcome, detail } of pending.values()) report(c, outcome, detail);
        assert.equal(remaining.size, 0, `${file}: missing results for lines ${[...remaining.values()].join(", ")}`);
        console.log(file, counts);
    }
    console.log("Total", total);
    console.log("Assertions by directory", directories);
    console.log("Passed by assertion", passed);
    if (regressions.length) console.error("New skips in required Core assertions:", regressions);
    if (total.failed || regressions.length) process.exitCode = 1;
    else {
        const expected = {
            core: 20113,
            "bulk-memory": 7188,
            "exceptions": 108,
            "gc": 700,
            "memory64": 8333,
            "multi-memory": 768,
            "relaxed-simd": 71,
            "simd": 25523,
        };
        assert.deepEqual(Object.keys(directories).sort(), Object.keys(expected).sort(), "core suite directories");
        for (const [directory, assertions] of Object.entries(expected)) {
            const counts = directories[directory];
            assert.equal(counts.passed + counts.skipped, assertions,
                `assertions in pinned test/core${directory === "core" ? "" : `/${directory}`}`);
        }
        for (const kind of ["assert_return", "assert_trap", "assert_invalid", "assert_malformed"]) {
            assert.ok(passed[kind], `no coverage for ${kind}`);
        }
        assert.equal(passed.assert_malformed, 1996);
        assert.equal(passed.assert_uninstantiable, 55);
        if (assembler) {
            assert.equal(passed.assert_invalid, 2765);
            assert.equal(passed.assert_unlinkable, 206);
        }
    }
} finally {
    rmSync(dir, { recursive: true, force: true });
}
