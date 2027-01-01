// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

export function linkHost(module, host, budget = 1024) {
    if (!Number.isSafeInteger(budget) || budget < 0) throw new RangeError("invalid host budget");
    const imports = WebAssembly.Module.imports(module);
    const signatures = WebAssembly.Module.customSections(module, "rattle.import.v1");
    if (!imports.length || imports.length !== signatures.length) {
        throw new TypeError("missing Rattle import signatures");
    }
    let busy = false, discarded = false, remaining = 0;
    const bindings = Object.create(null);
    for (const [i, { module: namespace, name, kind }] of imports.entries()) {
        const group = Object.hasOwn(host, namespace) && host[namespace];
        const entry = group && Object.hasOwn(group, name) && group[name];
        if (kind !== "function" || typeof entry?.call !== "function") {
            throw new TypeError(`missing host function ${namespace}.${name}`);
        }
        const { parameters, result, call } = entry;
        if (signatures[i].byteLength !== 4 || result !== "i32" || !Array.isArray(parameters)
            || parameters.length !== new DataView(signatures[i]).getUint32(0, true)
            || Array.from(parameters).some(type => type !== "i32")) {
            throw new TypeError(`wrong host signature for ${namespace}.${name}`);
        }
        const table = bindings[namespace] ??= Object.create(null);
        table[name] = (...args) => {
            if (!busy || remaining === 0) throw new RangeError("host call budget exhausted");
            remaining--;
            const value = call(...args);
            if (!Number.isInteger(value) || value < -2147483648 || value > 4294967295) {
                throw new TypeError("expected synchronous i32 host result");
            }
            return value;
        };
    }
    const { exports } = new WebAssembly.Instance(module, bindings);
    return (name, ...args) => {
        if (discarded) throw new Error("instance discarded");
        if (busy) throw new Error("host re-entry");
        if (typeof name !== "string" || typeof exports[name] !== "function") {
            throw new TypeError("unknown guest function");
        }
        remaining = budget;
        busy = true;
        try {
            return exports[name](...args);
        } catch (error) {
            discarded = true;
            throw error;
        } finally {
            busy = false;
        }
    };
}
