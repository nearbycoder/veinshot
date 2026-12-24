// EGL is only a context provider. Ownership of the images alternates with
// the OpenXR compositor. Neither display nor Android surface size is used.
#include "host.h"
#include <stdlib.h>

static bool supports(const char *extension) {
    GLint n;
    glGetIntegerv(GL_NUM_EXTENSIONS,&n);
    for (int i=0;i<n;i++) if (strcmp((const char *)glGetStringi(GL_EXTENSIONS,i),extension)==0) return true;
    return false;
}

bool setup_graphics(Host *x) {
    XrGraphicsRequirementsOpenGLESKHR needs={XR_TYPE_GRAPHICS_REQUIREMENTS_OPENGL_ES_KHR};
    TRY(PROC(GetOpenGLESGraphicsRequirementsKHR));
    TRY(x->GetOpenGLESGraphicsRequirementsKHR(x->instance,x->system,&needs));
    Graphics *g=&x->gpu;
    g->display=eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (g->display==EGL_NO_DISPLAY || !eglInitialize(g->display,NULL,NULL) ||
        !eglBindAPI(EGL_OPENGL_ES_API)) return false;
    EGLint n=0;
    const EGLint attrs[]={EGL_RENDERABLE_TYPE,EGL_OPENGL_ES3_BIT,EGL_SURFACE_TYPE,EGL_PBUFFER_BIT,
        EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_ALPHA_SIZE,8,
        EGL_DEPTH_SIZE,0,EGL_STENCIL_SIZE,0,EGL_SAMPLES,0,EGL_NONE};
    if (!eglChooseConfig(g->display,attrs,&g->config,1,&n) || n!=1) return false;
    const EGLint ctx[]={EGL_CONTEXT_CLIENT_VERSION,3,EGL_NONE},size[]={EGL_WIDTH,16,EGL_HEIGHT,16,EGL_NONE};
    g->context=eglCreateContext(g->display,g->config,EGL_NO_CONTEXT,ctx);
    g->surface=eglCreatePbufferSurface(g->display,g->config,size);
    if (!g->context || !g->surface || !eglMakeCurrent(g->display,g->surface,g->surface,g->context)) {
        WARN("Could not set up EGL context: %x",eglGetError());
        return false;
    }
    GLint major,minor;
    glGetIntegerv(GL_MAJOR_VERSION,&major);
    glGetIntegerv(GL_MINOR_VERSION,&minor);
    XrVersion version=XR_MAKE_VERSION(major,minor,0);
    if (version<needs.minApiVersionSupported) {
        WARN("OpenGL ES %d.%d is too old for the OpenXR runtime",major,minor);
        return false;
    }
    if (supports("GL_OVR_multiview2")) {
        g->multiview=(PFNGLFRAMEBUFFERTEXTUREMULTIVIEWOVRPROC)eglGetProcAddress("glFramebufferTextureMultiviewOVR");
        if (supports("GL_OVR_multiview_multisampled_render_to_texture"))
            g->msaa=(PFNGLFRAMEBUFFERTEXTUREMULTISAMPLEMULTIVIEWOVRPROC)eglGetProcAddress("glFramebufferTextureMultisampleMultiviewOVR");
    }
#ifdef __ANDROID__
    XrGraphicsBindingOpenGLESAndroidKHR graphics={XR_TYPE_GRAPHICS_BINDING_OPENGL_ES_ANDROID_KHR};
#else
    XrGraphicsBindingEGLMNDX graphics={XR_TYPE_GRAPHICS_BINDING_EGL_MNDX};
    graphics.getProcAddress=eglGetProcAddress;
#endif
    graphics.display=g->display;
    graphics.config=g->config;
    graphics.context=g->context;
    XrSessionCreateInfo session={XR_TYPE_SESSION_CREATE_INFO,&graphics};
    session.systemId=x->system;
    TRY(xrCreateSession(x->instance,&session,&x->session));
    return true;
}

static void attach(Graphics *g,GLenum which,GLuint tex) {
    if (!g->multiview) glFramebufferTexture2D(GL_FRAMEBUFFER,which,GL_TEXTURE_2D,tex,0);
    else if (g->msaa) g->msaa(GL_FRAMEBUFFER,which,tex,0,2,0,2);
    else g->multiview(GL_FRAMEBUFFER,which,tex,0,0,2);
}

static bool create_images(Host *x,int eye,int64_t format) {
    Graphics *g=&x->gpu;
    Target *t=g->targets+eye;
    XrSwapchainCreateInfo info={XR_TYPE_SWAPCHAIN_CREATE_INFO};
    info.arraySize=g->multiview?2:1;
    info.mipCount=1;
    info.faceCount=1;
    info.format=format;
    info.width=t->width=g->size[eye].recommendedImageRectWidth;
    info.height=t->height=g->size[eye].recommendedImageRectHeight;
    info.sampleCount=1;
    info.usageFlags=XR_SWAPCHAIN_USAGE_SAMPLED_BIT|XR_SWAPCHAIN_USAGE_COLOR_ATTACHMENT_BIT;
    TRY(xrCreateSwapchain(x->session,&info,&t->handle));
    TRY(xrEnumerateSwapchainImages(t->handle,0,&t->count,NULL));
    if (!t->count) return false;
    t->images=calloc(t->count,sizeof *t->images);
    t->fb=calloc(t->count,sizeof *t->fb);
    if (!t->images || !t->fb) return false;
    for (uint32_t i=0;i<t->count;i++) t->images[i].type=XR_TYPE_SWAPCHAIN_IMAGE_OPENGL_ES_KHR;
    TRY(xrEnumerateSwapchainImages(t->handle,t->count,&t->count,(XrSwapchainImageBaseHeader *)t->images));
    GLenum target=g->multiview?GL_TEXTURE_2D_ARRAY:GL_TEXTURE_2D;
    glGenTextures(1,&t->depth);
    glBindTexture(target,t->depth);
    if (g->multiview) glTexStorage3D(target,1,GL_DEPTH_COMPONENT24,t->width,t->height,2);
    else glTexStorage2D(target,1,GL_DEPTH_COMPONENT24,t->width,t->height);
    glTexParameteri(target,GL_TEXTURE_MIN_FILTER,GL_NEAREST);
    glTexParameteri(target,GL_TEXTURE_MAG_FILTER,GL_NEAREST);
    glBindTexture(target,0);
    glGenFramebuffers(t->count,t->fb);
    for (uint32_t i=0;i<t->count;i++) {
        glBindFramebuffer(GL_FRAMEBUFFER,t->fb[i]);
        attach(g,GL_COLOR_ATTACHMENT0,t->images[i].image);
        attach(g,GL_DEPTH_ATTACHMENT,t->depth);
        GLenum status=glCheckFramebufferStatus(GL_FRAMEBUFFER);
        if (status!=GL_FRAMEBUFFER_COMPLETE || glGetError()!=GL_NO_ERROR) {
            WARN("Incomplete OpenXR framebuffer 0x%x",status);
            glBindFramebuffer(GL_FRAMEBUFFER,0);
            return false;
        }
    }
    glBindFramebuffer(GL_FRAMEBUFFER,0);
    return true;
}

void close_targets(Host *x) {
    Graphics *g=&x->gpu;
    renderer_close(g->renderer);
    g->renderer=NULL;
    for (unsigned i=0;i<2;i++) {
        Target *t=g->targets+i;
        if (t->fb) glDeleteFramebuffers(t->count,t->fb);
        if (t->depth) glDeleteTextures(1,&t->depth);
        if (t->handle) xrDestroySwapchain(t->handle);
        free(t->images);
        free(t->fb);
        memset(t,0,sizeof *t);
    }
}

static bool surfaces(Host *x,int64_t format) {
    Graphics *g=&x->gpu;
    if (!create_images(x,0,format) || (!g->multiview && !create_images(x,1,format))) return false;
    g->renderer=renderer_create(&x->game,x->assets,g->multiview!=NULL);
    return g->renderer!=NULL;
}

bool setup_targets(Host *x) {
    Graphics *g=&x->gpu;
    uint32_t n;
    for (unsigned i=0;i<2;i++) g->size[i].type=XR_TYPE_VIEW_CONFIGURATION_VIEW;
    TRY(xrEnumerateViewConfigurationViews(x->instance,x->system,STEREO,2,&n,g->size));
    if (n!=2) return false;
    if (g->size[0].recommendedImageRectWidth!=g->size[1].recommendedImageRectWidth ||
        g->size[0].recommendedImageRectHeight!=g->size[1].recommendedImageRectHeight) g->multiview=NULL;
    int64_t formats[128],format=0;
    TRY(xrEnumerateSwapchainFormats(x->session,COUNT(formats),&n,formats));
    for (unsigned i=0;i<n;i++) {
        if (formats[i]==GL_SRGB8_ALPHA8) { format=formats[i]; break; }
        if (formats[i]==GL_RGBA8 || formats[i]==GL_RGBA16F) format=formats[i];
    }
    if (!format) { WARN("No supported OpenGL ES swapchain color format"); return false; }
    while (!surfaces(x,format)) {
        close_targets(x);
        if (!g->multiview) return false;
        if (g->msaa) g->msaa=NULL;
        else g->multiview=NULL;
        LOG("Retrying with a simpler swapchain configuration");
        for (int i=0;i<8 && glGetError()!=GL_NO_ERROR;i++) {}
    }
    g->scale=.92f;
    LOG("Eye %ux%u format 0x%llx, %s, samples %d",g->targets->width,g->targets->height,
        (long long)format,g->multiview?"multiview":"two passes",g->multiview && g->msaa?2:1);
    return true;
}

// Hysteresis keeps occasional loading frames from shifting the picture. The
// sub-image shrinks inside a retained swapchain, so no image is reallocated.
void adapt(Host *x,XrDuration elapsed,XrDuration period) {
    Graphics *g=&x->gpu;
    if (!x->focus || x->game.save[33]!=0 || period<=0) return;
    if (elapsed>period*3/2) {
        g->on_time=0;
        if (++g->overdue>=4) {
            g->scale=fmaxf(.68f,g->scale-.055f);
            g->overdue=0;
        }
    } else {
        if (++g->on_time%30==0 && g->overdue) g->overdue--;
        if (g->on_time>=240) {
            g->scale=fminf(1,g->scale+.025f);
            g->on_time=0;
        }
    }
}

bool draw(Host *x,XrCompositionLayerProjectionView *views) {
    Graphics *g=&x->gpu;
    if (!renderer_begin(g->renderer,&x->game)) return false;
    const int tier=x->game.save[33];
    float scale=tier==2?1:tier==1?.74f:g->scale;
    if (x->game.status[0]!=1) scale=fmaxf(.9f,scale);
    for (int eye=0;eye<2;eye++) {
        Target *t=g->targets+(g->multiview?0:eye);
        XrSwapchainSubImage *image=&views[eye].subImage;
        image->swapchain=t->handle;
        image->imageArrayIndex=g->multiview?eye:0;
        int w=(int)(t->width*scale)&~1,h=(int)(t->height*scale)&~1;
        image->imageRect=(XrRect2Di){{0,0},{w,h}};
        if (eye && g->multiview) continue;
        uint32_t index=0;
        XrSwapchainImageAcquireInfo acquire={XR_TYPE_SWAPCHAIN_IMAGE_ACQUIRE_INFO};
        TRY(xrAcquireSwapchainImage(t->handle,&acquire,&index));
        XrSwapchainImageWaitInfo wait={XR_TYPE_SWAPCHAIN_IMAGE_WAIT_INFO};
        wait.timeout=XR_INFINITE_DURATION;
        TRY(xrWaitSwapchainImage(t->handle,&wait));
        glBindFramebuffer(GL_FRAMEBUFFER,t->fb[index]);
        glEnable(GL_SCISSOR_TEST);
        glScissor(0,0,w,h);
        renderer_draw(g->renderer,&x->game,eye,w,h);
        glDisable(GL_SCISSOR_TEST);
        const GLenum depth=GL_DEPTH_ATTACHMENT;
        glInvalidateFramebuffer(GL_FRAMEBUFFER,1,&depth);
        glBindFramebuffer(GL_FRAMEBUFFER,0);
        glFlush();
        XrSwapchainImageReleaseInfo release={XR_TYPE_SWAPCHAIN_IMAGE_RELEASE_INFO};
        TRY(xrReleaseSwapchainImage(t->handle,&release));
        GLenum err=glGetError();
        if (err!=GL_NO_ERROR) { WARN("Frame failed, GLES 0x%x",err); return false; }
    }
    return true;
}

void close_graphics(Host *x) {
    Graphics *g=&x->gpu;
    if (!g->display) return;
    eglMakeCurrent(g->display,EGL_NO_SURFACE,EGL_NO_SURFACE,EGL_NO_CONTEXT);
    if (g->context) eglDestroyContext(g->display,g->context);
    if (g->surface) eglDestroySurface(g->display,g->surface);
    eglTerminate(g->display);
}
