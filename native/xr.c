// A NativeActivity shell. Blood owns the scene, hands, rig, logic and menus.
// Only OpenXR, Android lifecycle, driver and file I/O live on this side.
#include "host.h"
#include <android/keycodes.h>
#include <stdlib.h>
#include <unistd.h>

#ifdef VEINSHOT_QUEST
#define DEVICE BXR_DEVICE_QUEST
#define API XR_MAKE_VERSION(1,0,34)
#else
#define DEVICE BXR_DEVICE_ANDROID_XR
#define API XR_MAKE_VERSION(1,1,0)
#endif

static bool supported(const XrExtensionProperties *ext,unsigned n,const char *name) {
    for (unsigned i=0;i<n;i++) if (!strcmp(name,ext[i].extensionName)) return true;
    return false;
}

static bool open_loader(Host *x) {
    ANativeActivity *activity=x->app->activity;
    PFN_xrInitializeLoaderKHR init=NULL;
    TRY(xrGetInstanceProcAddr(XR_NULL_HANDLE,"xrInitializeLoaderKHR",(PFN_xrVoidFunction *)&init));
    XrLoaderInitInfoAndroidKHR load={XR_TYPE_LOADER_INIT_INFO_ANDROID_KHR};
    load.applicationVM=activity->vm;
    load.applicationContext=activity->clazz;
    TRY(init((const XrLoaderInitInfoBaseHeaderKHR *)&load));
    unsigned n=0;
    TRY(xrEnumerateInstanceExtensionProperties(NULL,0,&n,NULL));
    XrExtensionProperties *ext=calloc(n,sizeof *ext);
    if (!ext) return false;
    for (unsigned i=0;i<n;i++) ext[i].type=XR_TYPE_EXTENSION_PROPERTIES;
    XrResult r=xrEnumerateInstanceExtensionProperties(NULL,n,&n,ext);
    if (XR_FAILED(r)) { free(ext); return false; }
    const char *enabled[12]={XR_KHR_ANDROID_CREATE_INSTANCE_EXTENSION_NAME,XR_KHR_OPENGL_ES_ENABLE_EXTENSION_NAME};
    unsigned count=2;
    for (unsigned i=0;i<count;i++) if (!supported(ext,n,enabled[i])) {
        WARN("Missing required OpenXR extension %s",enabled[i]);
        free(ext);
        return false;
    }
    struct {const char *name; bool *feature;} opts[]={
        {XR_EXT_HAND_INTERACTION_EXTENSION_NAME,&x->hand_actions},
        {XR_META_TOUCH_CONTROLLER_PLUS_EXTENSION_NAME,&x->plus},
        {XR_EXT_LOCAL_FLOOR_EXTENSION_NAME,&x->local_floor},
        {XR_FB_DISPLAY_REFRESH_RATE_EXTENSION_NAME,&x->refresh},
        {XR_KHR_ANDROID_THREAD_SETTINGS_EXTENSION_NAME,&x->thread_settings}
    };
    for (unsigned i=0;i<COUNT(opts);i++) if (supported(ext,n,opts[i].name)) {
        enabled[count++]=opts[i].name;
        *opts[i].feature=true;
    }
#ifdef VEINSHOT_QUEST
    if (supported(ext,n,XR_EXT_HAND_TRACKING_EXTENSION_NAME) && supported(ext,n,XR_FB_HAND_TRACKING_AIM_EXTENSION_NAME)) {
        enabled[count++]=XR_EXT_HAND_TRACKING_EXTENSION_NAME;
        enabled[count++]=XR_FB_HAND_TRACKING_AIM_EXTENSION_NAME;
        x->fb_hands=true;
    }
#endif
    free(ext);
    XrInstanceCreateInfoAndroidKHR android={XR_TYPE_INSTANCE_CREATE_INFO_ANDROID_KHR};
    android.applicationVM=activity->vm;
    android.applicationActivity=activity->clazz;
    XrInstanceCreateInfo info={XR_TYPE_INSTANCE_CREATE_INFO,&android};
    info.enabledExtensionCount=count;
    info.enabledExtensionNames=enabled;
    strcpy(info.applicationInfo.applicationName,"Veinshot");
    info.applicationInfo.applicationVersion=1;
    strcpy(info.applicationInfo.engineName,"Blood XR");
    info.applicationInfo.engineVersion=1;
    info.applicationInfo.apiVersion=API;
    TRY(xrCreateInstance(&info,&x->instance));
    if (API>=XR_MAKE_VERSION(1,1,0)) x->local_floor=true;
    XrSystemGetInfo system={XR_TYPE_SYSTEM_GET_INFO};
    system.formFactor=XR_FORM_FACTOR_HEAD_MOUNTED_DISPLAY;
    TRY(xrGetSystem(x->instance,&system,&x->system));
    XrEnvironmentBlendMode modes[8];
    TRY(xrEnumerateEnvironmentBlendModes(x->instance,x->system,STEREO,COUNT(modes),&n,modes));
    if (!n) return false;
    x->blend=modes[0];
    for (unsigned i=0;i<n;i++) if (modes[i]==XR_ENVIRONMENT_BLEND_MODE_OPAQUE) x->blend=modes[i];
    return true;
}

static bool spaces(Host *x) {
    XrReferenceSpaceCreateInfo info={XR_TYPE_REFERENCE_SPACE_CREATE_INFO};
    info.referenceSpaceType=XR_REFERENCE_SPACE_TYPE_VIEW;
    info.poseInReferenceSpace=identity();
    TRY(xrCreateReferenceSpace(x->session,&info,&x->head));
    XrReferenceSpaceType available[16];
    uint32_t n;
    TRY(xrEnumerateReferenceSpaces(x->session,COUNT(available),&n,available));
    const XrReferenceSpaceType preferred[]={XR_REFERENCE_SPACE_TYPE_LOCAL_FLOOR_EXT,XR_REFERENCE_SPACE_TYPE_STAGE,XR_REFERENCE_SPACE_TYPE_LOCAL};
    for (unsigned j=x->local_floor?0:1;j<COUNT(preferred);j++) {
        for (unsigned i=0;i<n;i++) if (available[i]==preferred[j]) {
            info.referenceSpaceType=available[i];
            if (info.referenceSpaceType==XR_REFERENCE_SPACE_TYPE_LOCAL) info.poseInReferenceSpace.position.y=-1.55f;
            if (XR_SUCCEEDED(xrCreateReferenceSpace(x->session,&info,&x->base))) return true;
        }
    }
    return false;
}

static void prefer_ninety(Host *x) {
    if (!x->refresh || XR_FAILED(PROC(EnumerateDisplayRefreshRatesFB)) ||
        XR_FAILED(PROC(RequestDisplayRefreshRateFB)) || XR_FAILED(PROC(GetDisplayRefreshRateFB))) return;
    uint32_t n=0;
    float hz[32];
    if (XR_FAILED(x->EnumerateDisplayRefreshRatesFB(x->session,COUNT(hz),&n,hz))) return;
    for (unsigned i=0;i<n;i++) if (fabsf(hz[i]-90)<.1f) {
        x->RequestDisplayRefreshRateFB(x->session,hz[i]);
        break;
    }
    x->GetDisplayRefreshRateFB(x->session,&x->rate);
}

static void focus(Host *x) {
    bool f=x->resumed && x->state==XR_SESSION_STATE_FOCUSED;
    if (x->focus==f) return;
    x->focus=f;
    x->last=0;
    if (f) {
        input_profiles(x);
        prefer_ninety(x);
    } else {
        engine_action(&x->game,PAUSE_GAME,0);
        audio_update(x->sound,&x->game,false);
    }
}

static bool xr_events(Host *x) {
    for (;;) {
        XrEventDataBuffer buffer={XR_TYPE_EVENT_DATA_BUFFER};
        XrResult result=xrPollEvent(x->instance,&buffer);
        if (result==XR_EVENT_UNAVAILABLE) return true;
        TRY(result);
        switch (buffer.type) {
        case XR_TYPE_EVENT_DATA_INSTANCE_LOSS_PENDING:
            x->exit=true;
            return true;
        case XR_TYPE_EVENT_DATA_REFERENCE_SPACE_CHANGE_PENDING:
            x->pending_center=((const XrEventDataReferenceSpaceChangePending *)&buffer)->changeTime;
            break;
        case XR_TYPE_EVENT_DATA_DISPLAY_REFRESH_RATE_CHANGED_FB:
            x->rate=((const XrEventDataDisplayRefreshRateChangedFB *)&buffer)->toDisplayRefreshRate;
            LOG("Refresh rate %.1f Hz",x->rate);
            break;
        case XR_TYPE_EVENT_DATA_INTERACTION_PROFILE_CHANGED:
            input_profiles(x);
            break;
        case XR_TYPE_EVENT_DATA_SESSION_STATE_CHANGED: {
            const XrEventDataSessionStateChanged *state=(const XrEventDataSessionStateChanged *)&buffer;
            if (state->session!=x->session) break;
            x->state=state->state;
            if (x->state==XR_SESSION_STATE_READY && !x->running) {
                XrSessionBeginInfo begin={XR_TYPE_SESSION_BEGIN_INFO};
                begin.primaryViewConfigurationType=STEREO;
                TRY(xrBeginSession(x->session,&begin));
                x->running=true;
                x->last=0;
            } else if (x->state==XR_SESSION_STATE_STOPPING && x->running) {
                TRY(xrEndSession(x->session));
                x->running=false;
            } else if (x->state==XR_SESSION_STATE_EXITING || x->state==XR_SESSION_STATE_LOSS_PENDING) x->exit=true;
            focus(x);
            break;
        }
        default: break;
        }
    }
}

static bool scene(Host *x,const XrFrameState *step,XrCompositionLayerProjectionView *dst,bool *visible) {
    XrTime time=step->predictedDisplayTime;
    if (!step->shouldRender) { x->last=0; return true; }
    XrViewLocateInfo locate={XR_TYPE_VIEW_LOCATE_INFO};
    locate.viewConfigurationType=STEREO;
    locate.displayTime=time;
    locate.space=x->base;
    XrViewState state={XR_TYPE_VIEW_STATE};
    XrView view[2]={{XR_TYPE_VIEW},{XR_TYPE_VIEW}};
    XrSpaceLocation head={XR_TYPE_SPACE_LOCATION};
    uint32_t n;
    TRY(xrLocateViews(x->session,&locate,&state,2,&n,view));
    TRY(xrLocateSpace(x->head,x->base,time,&head));
    const XrViewStateFlags valid=XR_VIEW_STATE_POSITION_VALID_BIT|XR_VIEW_STATE_ORIENTATION_VALID_BIT;
    if (n!=2 || !tracked(head.locationFlags) || (state.viewStateFlags&valid)!=valid) {
        engine_action(&x->game,PAUSE_GAME,0);
        audio_update(x->sound,&x->game,false);
        x->last=0;
        return true;
    }
    if (x->pending_center && time>=x->pending_center) {
        engine_action(&x->game,RECENTER,0);
        x->pending_center=0;
    }
    if (!x->start) x->start=time;
    XrDuration period=step->predictedDisplayPeriod;
    if (period<=0) period=11111111;
    XrDuration elapsed=x->last?time-x->last:period;
    adapt(x,elapsed,period);
    x->last=time;
    if (x->rate<=0) x->rate=1e9f/(float)period;
    float *in=x->game.in;
    memset(in,0,sizeof x->game.in);
    in[BXR_IN_TIME]=(float)((time-x->start)*1e-9);
    in[BXR_IN_DT]=fminf(.075f,fmaxf(0,(float)(elapsed*1e-9)));
    in[BXR_IN_DEVICE]=DEVICE;
    in[BXR_IN_MODE]=BXR_MODE_VR;
    in[BXR_IN_VIEW_COUNT]=2;
    in[BXR_IN_REFRESH_HZ]=x->rate;
    in[BXR_IN_BEAT]=-1;
    pose(in+BXR_IN_HEAD,&head.pose);
    for (int i=0;i<2;i++) {
        // Submit the hardware poses. The rig offset only changes our *view*
        // matrices and listener, never what we tell the compositor.
        dst[i].pose=view[i].pose;
        XrFovf f=dst[i].fov=view[i].fov;
        float eye[7];
        pose(eye,&view[i].pose);
        camera_matrix(in+BXR_IN_VIEWS+i*BXR_VIEW_STRIDE,eye,
            tanf(f.angleLeft),tanf(f.angleRight),tanf(f.angleDown),tanf(f.angleUp));
    }
    read_hands(x,time);
    if (!engine_tick(&x->game,x->app->activity->internalDataPath)) return false;
    audio_update(x->sound,&x->game,x->focus);
    pulse(x);
    if (!draw(x,dst)) return false;
    *visible=true;
    return true;
}

static bool frame(Host *x) {
    XrFrameWaitInfo wait={XR_TYPE_FRAME_WAIT_INFO};
    XrFrameState step={XR_TYPE_FRAME_STATE};
    TRY(xrWaitFrame(x->session,&wait,&step));
    XrFrameBeginInfo begin={XR_TYPE_FRAME_BEGIN_INFO};
    TRY(xrBeginFrame(x->session,&begin));
    XrCompositionLayerProjectionView views[2]={{XR_TYPE_COMPOSITION_LAYER_PROJECTION_VIEW},
                                               {XR_TYPE_COMPOSITION_LAYER_PROJECTION_VIEW}};
    XrCompositionLayerProjection layer={XR_TYPE_COMPOSITION_LAYER_PROJECTION};
    layer.space=x->base;
    layer.viewCount=2;
    layer.views=views;
    const XrCompositionLayerBaseHeader *layers[]={(const XrCompositionLayerBaseHeader *)&layer};
    bool visible=false;
    bool ok=scene(x,&step,views,&visible);
    XrFrameEndInfo end={XR_TYPE_FRAME_END_INFO};
    end.displayTime=step.predictedDisplayTime;
    end.environmentBlendMode=x->blend;
    end.layerCount=visible?1:0;
    end.layers=visible?layers:NULL;
    TRY(xrEndFrame(x->session,&end));
    return ok;
}

static bool startup(Host *x) {
    if (!open_loader(x) || !setup_graphics(x) || !spaces(x) || !setup_inputs(x)) return false;
    if (x->thread_settings && XR_SUCCEEDED(PROC(SetAndroidApplicationThreadKHR)))
        x->SetAndroidApplicationThreadKHR(x->session,XR_ANDROID_THREAD_TYPE_APPLICATION_MAIN_KHR,(uint32_t)gettid());
    ANativeActivity *activity=x->app->activity;
    if (!engine_start(&x->game,activity->internalDataPath)) return false;
    float *in=x->game.in;
    in[BXR_IN_MODE]=BXR_MODE_VR;
    in[BXR_IN_VIEW_COUNT]=2;
    in[BXR_IN_HEAD+1]=1.55f;
    in[BXR_IN_HEAD+6]=1;
    for (int i=0;i<2;i++) camera_matrix(in+BXR_IN_VIEWS+i*BXR_VIEW_STRIDE,in+BXR_IN_HEAD,-1,1,-1,1);
    if (!engine_tick(&x->game,activity->internalDataPath) || !setup_targets(x)) return false;
    engine_action(&x->game,RECENTER,0);
    x->sound=audio_open(activity->assetManager);
    x->ready=true;
    return true;
}

static void shutdown_host(Host *x) {
    x->ready=false;
    audio_close(x->sound);
    close_targets(x);
    engine_close(&x->game);
    close_inputs(x);
    if (x->head) xrDestroySpace(x->head);
    if (x->base) xrDestroySpace(x->base);
    if (x->session) xrDestroySession(x->session);
    close_graphics(x);
    if (x->instance) xrDestroyInstance(x->instance);
}

static void lifecycle(struct android_app *app,int32_t cmd) {
    Host *x=app->userData;
    if (cmd==APP_CMD_RESUME) x->resumed=true;
    if (cmd==APP_CMD_PAUSE || cmd==APP_CMD_STOP) x->resumed=false;
    if (x->ready) focus(x);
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
    Host x={.app=app};
    app->userData=&x;
    app->onAppCmd=lifecycle;
    app->onInputEvent=key;
    while (!x.resumed && android_events(&x,-1)) {}
    if (!app->destroyRequested) {
        if (startup(&x)) {
            while (android_events(&x,x.running?0:20) && xr_events(&x) && !x.exit) {
                if (x.running && !frame(&x)) break;
            }
        } else WARN("OpenXR initialization failed");
        shutdown_host(&x);
    }
    if (!app->destroyRequested) {
        ANativeActivity_finish(app->activity);
        while (android_events(&x,-1)) {}
    }
    (*vm)->DetachCurrentThread(vm);
}
