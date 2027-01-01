// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

#include "../../benchmark/drivers/codec.h"

#define EXPORT(name) __attribute__((export_name(#name))) name

typedef struct block {
    struct block *next;
    size_t size;
} block;

static block *freed;

void *allocate(size_t size) {
    static byte *next, *end;
    for (block **link = &freed; *link; link = &(*link)->next) {
        block *found = *link;
        if (found->size != size) continue;
        *link = found->next;
        return memset((byte *)found + 64, 0, size);
    }
    size_t room = (size / 64 + 2) * 64;
    if (room > (size_t)(end - next)) {
        size_t pages = room / 65536 + 1, old = __builtin_wasm_memory_grow(0, pages);
        CHECK(old != (size_t)-1);
        next = (byte *)(old * 65536);
        end = next + pages * 65536;
    }
    block *made = (block *)next;
    next += room;
    made->size = size;
    return (byte *)made + 64;
}

void free(void *memory) {
    if (!memory) return;
    block *it = (block *)((byte *)memory - 64);
    it->next = freed;
    freed = it;
}

int EXPORT(compress_level)(byte *input, size_t length, byte *output, size_t room, int level) {
    static int last = -1;
    if (level != last) start_compressing(true, last = level);
    return compress_buffer(input, length, output, room);
}

int EXPORT(decompress)(byte *input, size_t length, byte *output, size_t room) {
    static bool started;
    if (!started) start_decompressing(started = true);
    return decompress_buffer(input, length, output, room);
}

// The compiler turns the first three into WebAssembly's instructions for a range of memory.
void *memcpy(void *to, const void *from, size_t size) {
    return __builtin_memcpy(to, from, size);
}

void *memmove(void *to, const void *from, size_t size) {
    return __builtin_memmove(to, from, size);
}

void *memset(void *to, int value, size_t size) {
    return __builtin_memset(to, value, size);
}

int memcmp(const void *left, const void *right, size_t size) {
    const byte *a = left, *b = right;
    for (size_t at = 0; at < size; at++)
        if (a[at] != b[at]) return a[at] - b[at];
    return 0;
}
