#include "engine.h"
#include <stdlib.h>
#include <string.h>
#include <time.h>
#include <unistd.h>

extern uint64_t bxr_boot(uint32_t *, size_t);
extern void bxr_frame(uint64_t, float *, size_t, uint32_t *, size_t, float *, size_t,
                      uint32_t *, size_t, uint32_t *, size_t, float *, size_t);
extern void bxr_action(uint64_t, uint32_t, uint32_t);
extern void bxr_status(uint64_t, float *, size_t);
extern void bxr_save(uint64_t, uint32_t *, size_t);
extern void bxr_load(uint64_t, const uint32_t *, size_t);
extern void bxr_free(uint64_t);
extern int32_t blood_thread_enter(void);
extern void blood_thread_leave(void);
extern int32_t blood_cdylib_last_trap(void);
extern const char *blood_last_trap_msg(void);

bool engine_check(void) {
    if (blood_cdylib_last_trap()==0) return true;
    WARN("Blood trap: %s",blood_last_trap_msg());
    return false;
}

void engine_action(Engine *g,uint32_t action,uint32_t value) {
    bxr_action(g->handle,action,value);
    engine_check();
}

void engine_load(Engine *g,const uint32_t *profile) {
    bxr_load(g->handle,profile,SAVE_SIZE);
    engine_check();
    g->revision=0;
}

static void set_day(Engine *g) {
    uint32_t today=(uint32_t)(time(NULL)/86400);
    if (today!=g->day) {
        g->day=today;
        engine_action(g,UPDATE_DAY,today);
    }
}

bool engine_start(Engine *g,const char *save_dir) {
    memset(g,0,sizeof *g);
    blood_thread_enter();
    g->attached=true;
    g->handle=bxr_boot(g->cfg,BXR_CFG_WORDS);
    if (!engine_check() || g->cfg[BXR_CFG_VERSION]!=BXR_VERSION) return false;
    g->instances=calloc(g->cfg[BXR_CFG_MAX_INSTANCES]*BXR_INSTANCE_STRIDE,sizeof(float));
    g->draws=calloc(g->cfg[BXR_CFG_MAX_DRAWS]*BXR_DRAW_STRIDE,sizeof(uint32_t));
    g->events=calloc(g->cfg[BXR_CFG_MAX_EVENTS]*BXR_EVENT_STRIDE,sizeof(uint32_t));
    if (!g->instances || !g->draws || !g->events) return false;
    if (save_dir) {
        char path[1024];
        snprintf(path,sizeof path,"%s/veinshot.v1",save_dir);
        FILE *f=fopen(path,"rb");
        if (f) {
            if (fread(g->save,sizeof g->save,1,f)==1 && fgetc(f)==EOF)
                bxr_load(g->handle,g->save,SAVE_SIZE);
            fclose(f);
        }
    }
    set_day(g);
    bxr_save(g->handle,g->save,SAVE_SIZE);
    g->revision=1;
    return engine_check();
}

static bool persist(Engine *g,const char *dir) {
    if (!dir) return true;
    char path[1024],temp[1024];
    snprintf(path,sizeof path,"%s/veinshot.v1",dir);
    snprintf(temp,sizeof temp,"%s/veinshot.tmp",dir);
    FILE *f=fopen(temp,"wb");
    if (!f) return false;
    bool ok=fwrite(g->save,sizeof g->save,1,f)==1 && fflush(f)==0 && fsync(fileno(f))==0;
    if (fclose(f)==0 && ok && rename(temp,path)==0) return true;
    unlink(temp);
    return false;
}

bool engine_tick(Engine *g,const char *save_dir) {
    if (g->status[0]!=1) set_day(g);
    bxr_frame(g->handle,g->in,BXR_IN_WORDS,g->out,BXR_OUT_WORDS,
        g->instances,g->cfg[BXR_CFG_MAX_INSTANCES]*BXR_INSTANCE_STRIDE,
        g->draws,g->cfg[BXR_CFG_MAX_DRAWS]*BXR_DRAW_STRIDE,
        g->events,g->cfg[BXR_CFG_MAX_EVENTS]*BXR_EVENT_STRIDE,g->env,BXR_ENV_WORDS);
    if (!engine_check()) return false;
    bxr_status(g->handle,g->status,STATUS_SIZE);
    if (!engine_check()) return false;
    if ((uint32_t)g->status[29]!=g->revision) {
        bxr_save(g->handle,g->save,SAVE_SIZE);
        if (!engine_check()) return false;
        if (!persist(g,save_dir)) WARN("Could not commit local progress");
        g->revision=(uint32_t)g->status[29];
    }
    return true;
}

void engine_close(Engine *g) {
    if (g->handle) bxr_free(g->handle);
    if (g->attached) blood_thread_leave();
    free(g->draws);
    free(g->instances);
    free(g->events);
    memset(g,0,sizeof *g);
}
