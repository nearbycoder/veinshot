#pragma once
#define XR_USE_GRAPHICS_API_OPENGL_ES
#ifdef __ANDROID__
#define XR_USE_PLATFORM_ANDROID
#include <jni.h>
#include <android_native_app_glue.h>
#else
#define XR_USE_PLATFORM_EGL
#endif
#include <EGL/egl.h>
#include <GLES3/gl3.h>
#include <GLES2/gl2ext.h>
#include <openxr/openxr.h>
#include <openxr/openxr_platform.h>
#include "renderer.h"
#include "audio.h"
#include "pose.h"

#define COUNT(a) (sizeof(a)/sizeof((a)[0]))
#define TRY(expr) do { XrResult result_=(expr); if (XR_FAILED(result_)) { \
    WARN("%s:%d %s, XrResult %d",__FILE__,__LINE__,#expr,result_); return false; } } while (0)
#define PROC(name) xrGetInstanceProcAddr(x->instance,"xr"#name,(PFN_xrVoidFunction *)&x->name)
#define STEREO XR_VIEW_CONFIGURATION_TYPE_PRIMARY_STEREO
enum { AIM,GRIP,TRIGGER,SQUEEZE,STICK,PRIMARY,SECONDARY,STICK_PRESS,PULSE,ACTIONS };
typedef struct {
    XrActionSet set;
    XrAction action[ACTIONS];
    XrPath side[2],profile[2],hand_profile;
    XrSpace aim[2],grip[2];
    XrHandTrackerEXT tracker[2];
} Input;
typedef struct {
    XrSwapchain handle;
    XrSwapchainImageOpenGLESKHR *images;
    GLuint *fb,depth;
    uint32_t count,width,height;
} Target;
typedef struct {
    EGLDisplay display;
    EGLSurface surface;
    EGLConfig config;
    EGLContext context;
    XrViewConfigurationView size[2];
    Target targets[2];
    PFNGLFRAMEBUFFERTEXTUREMULTIVIEWOVRPROC multiview;
    PFNGLFRAMEBUFFERTEXTUREMULTISAMPLEMULTIVIEWOVRPROC msaa;
    Renderer *renderer;
    float scale;
    unsigned overdue,on_time;
} Graphics;
typedef struct {
#ifdef __ANDROID__
    struct android_app *app;
    PFN_xrSetAndroidApplicationThreadKHR SetAndroidApplicationThreadKHR;
#endif
    void *assets;
    const char *save_dir;
    XrInstance instance;
    XrSystemId system;
    XrSession session;
    XrSessionState state;
    XrSpace base,head;
    XrTime start,last,pending_center;
    XrEnvironmentBlendMode blend;
    float rate;
    bool running,resumed,exit,focus,ready;
    bool hand_actions,fb_hands,plus,local_floor,refresh,thread_settings;
    PFN_xrGetOpenGLESGraphicsRequirementsKHR GetOpenGLESGraphicsRequirementsKHR;
    PFN_xrRequestDisplayRefreshRateFB RequestDisplayRefreshRateFB;
    PFN_xrEnumerateDisplayRefreshRatesFB EnumerateDisplayRefreshRatesFB;
    PFN_xrGetDisplayRefreshRateFB GetDisplayRefreshRateFB;
    PFN_xrCreateHandTrackerEXT CreateHandTrackerEXT;
    PFN_xrDestroyHandTrackerEXT DestroyHandTrackerEXT;
    PFN_xrLocateHandJointsEXT LocateHandJointsEXT;
    Input input;
    Graphics gpu;
    Engine game;
    Audio *sound;
} Host;

static inline bool tracked(XrSpaceLocationFlags flags) {
    const XrSpaceLocationFlags required=XR_SPACE_LOCATION_POSITION_VALID_BIT|XR_SPACE_LOCATION_ORIENTATION_VALID_BIT;
    return (flags&required)==required;
}
static inline void pose(float *p,const XrPosef *src) {
    p[0]=src->position.x; p[1]=src->position.y; p[2]=src->position.z;
    p[3]=src->orientation.x; p[4]=src->orientation.y; p[5]=src->orientation.z; p[6]=src->orientation.w;
}
static inline XrPosef identity(void) { return (XrPosef){.orientation.w=1}; }

bool host_open(Host *x);
void host_focus(Host *x);
bool host_poll(Host *x);
bool host_frame(Host *x);
void host_close(Host *x);
bool setup_inputs(Host *x);
void input_profiles(Host *x);
void read_hands(Host *x,XrTime time);
void pulse(Host *x);
void close_inputs(Host *x);
bool setup_graphics(Host *x);
bool setup_targets(Host *x);
bool draw(Host *x,XrCompositionLayerProjectionView *views);
void adapt(Host *x,XrDuration elapsed,XrDuration period);
void close_targets(Host *x);
void close_graphics(Host *x);
