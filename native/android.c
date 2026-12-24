// Android owns application lifecycle and the thread that calls OpenXR.
#include "host.h"
#include <android/keycodes.h>

static void lifecycle(struct android_app *app,int32_t cmd) {
    Host *x=app->userData;
    if (cmd==APP_CMD_RESUME) x->resumed=true;
    if (cmd==APP_CMD_PAUSE || cmd==APP_CMD_STOP) x->resumed=false;
    if (x->ready) host_focus(x);
}

static int32_t key(struct android_app *app,AInputEvent *event) {
    Host *x=app->userData;
    if (AInputEvent_getType(event)!=AINPUT_EVENT_TYPE_KEY || AKeyEvent_getKeyCode(event)!=AKEYCODE_BACK) return 0;
    if (!x->ready || x->game.status[0]==0) return 0;
    if (AKeyEvent_getAction(event)==AKEY_EVENT_ACTION_UP)
        engine_action(&x->game,x->game.status[0]==1?PAUSE_GAME:4,0);
    return 1;
}

static bool android_events(Host *x,int timeout) {
    struct android_poll_source *source=NULL;
    int events;
    while (ALooper_pollOnce(timeout,NULL,&events,(void **)&source)>=0) {
        if (source) source->process(x->app,source);
        if (x->app->destroyRequested) return false;
        timeout=0;
    }
    return !x->app->destroyRequested;
}

void android_main(struct android_app *app) {
    JavaVM *vm=app->activity->vm;
    JNIEnv *env=NULL;
    if ((*vm)->AttachCurrentThread(vm,&env,NULL)!=JNI_OK) {
        WARN("Cannot attach the OpenXR thread");
        ANativeActivity_finish(app->activity);
        return;
    }
    Host x={.app=app,.assets=app->activity->assetManager,.save_dir=app->activity->internalDataPath};
    app->userData=&x;
    app->onAppCmd=lifecycle;
    app->onInputEvent=key;
    while (!x.resumed && android_events(&x,-1)) {}
    if (!app->destroyRequested) {
        if (host_open(&x)) {
            while (android_events(&x,x.running?0:20) && host_poll(&x) && !x.exit) {
                if (x.running && !host_frame(&x)) break;
            }
        } else WARN("OpenXR initialization failed");
        host_close(&x);
    }
    if (!app->destroyRequested) {
        ANativeActivity_finish(app->activity);
        while (android_events(&x,-1)) {}
    }
    (*vm)->DetachCurrentThread(vm);
}
