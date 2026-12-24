// Host-side storage for the Blood XR frame contract. Only the game thread
// enters Blood. Audio receives a queue of immutable sound events.
#pragma once
#include <stdint.h>
#include <stddef.h>
#include <stdbool.h>
#include <stdio.h>
#include "abi.h"

#ifdef __ANDROID__
#include <android/log.h>
#define LOG(...) __android_log_print(ANDROID_LOG_INFO, "Veinshot", __VA_ARGS__)
#define WARN(...) __android_log_print(ANDROID_LOG_ERROR, "Veinshot", __VA_ARGS__)
#else
#define LOG(...) do { fprintf(stderr, __VA_ARGS__); fputc('\n',stderr); } while (0)
#define WARN(...) LOG(__VA_ARGS__)
#endif

enum { SAVE_SIZE=128, STATUS_SIZE=72, PAUSE_GAME=3, AGAIN=6, UPDATE_DAY=15, RECENTER=20 };
typedef struct {
    uint64_t handle;
    uint32_t cfg[BXR_CFG_WORDS], out[BXR_OUT_WORDS], *draws, *events, save[SAVE_SIZE];
    float in[BXR_IN_WORDS], env[BXR_ENV_WORDS], status[STATUS_SIZE], *instances;
    uint32_t revision, day;
    bool attached;
} Engine;

bool engine_start(Engine *g, const char *save_dir);
void engine_load(Engine *g, const uint32_t *profile);
bool engine_tick(Engine *g, const char *save_dir);
bool engine_check(void);
void engine_close(Engine *g);
void engine_action(Engine *g, uint32_t action, uint32_t value);
void bxr_mesh_info(uint64_t, uint32_t, uint32_t *, size_t);
void bxr_copy_mesh(uint64_t, uint32_t, float *, size_t, uint32_t *, size_t);
void bxr_copy_materials(uint64_t, float *, size_t);
static inline float as_float(uint32_t u) { union {uint32_t u; float f;} word={.u=u}; return word.f; }
