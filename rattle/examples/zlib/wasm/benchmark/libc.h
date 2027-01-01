// Copyright 2026 Anthropic PBC
// SPDX-License-Identifier: Apache-2.0

#pragma once
#include <stddef.h>

void *memcpy(void *to, const void *from, size_t size);
void *memmove(void *to, const void *from, size_t size);
void *memset(void *to, int value, size_t size);
int memcmp(const void *left, const void *right, size_t size);
void free(void *memory);

#define fprintf(...) ((void)0)
#define exit(status) __builtin_trap()
