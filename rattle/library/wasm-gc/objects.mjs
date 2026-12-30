// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

export function bindObjects(module) {
    const { object_create, object_read, object_edit, object_release, object_batch } =
        new WebAssembly.Instance(module).exports;
    if (![object_create, object_read, object_edit, object_release].every(fn => typeof fn === "function")) {
        throw new TypeError("missing managed object exports");
    }
    const owners = new WeakMap();

    function word(value) {
        if (!Number.isInteger(value) || value < 0 || value > 0xffffffff) {
            throw new RangeError("expected a u32");
        }
        return value;
    }

    function exclusive(handle, operation) {
        const entry = owners.get(handle);
        if (!entry) throw new TypeError("stale or foreign handle");
        if (entry.busy) throw new TypeError("managed object is busy");
        entry.busy = true;
        try {
            return operation(entry);
        } finally {
            entry.busy = false;
            if (entry.owner === null) owners.delete(handle);
        }
    }

    function take(entry) {
        const owner = entry.owner;
        entry.owner = null;
        return owner;
    }

    function restore(entry, result) {
        entry.owner = result[0];
        return result[1] >>> 0;
    }

    function read(entry) {
        return restore(entry, object_read(take(entry)));
    }

    const api = {
        create(value) {
            const handle = Object.freeze(Object.create(null));
            owners.set(handle, { owner: object_create(word(value)), busy: false });
            return handle;
        },
        read(handle) {
            return exclusive(handle, read);
        },
        edit(handle, value) {
            exclusive(handle, entry => {
                const next = word(typeof value === "function" ? value(read(entry)) : value);
                entry.owner = object_edit(take(entry), next);
            });
        },
        release(handle) {
            return exclusive(handle, entry => object_release(take(entry)) >>> 0);
        },
    };
    if (typeof object_batch === "function") {
        api.batch = (handle, seed, count) => exclusive(handle, entry => {
            word(seed);
            word(count);
            return restore(entry, object_batch(take(entry), seed, count));
        });
    }
    return Object.freeze(api);
}
