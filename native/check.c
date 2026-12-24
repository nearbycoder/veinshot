// Runs the same Blood library and GLES renderer as the Android host, with
// recorded ABI input instead of a headset. See check.mjs for the trace format.
#include "renderer.h"
#include "pose.h"
#include "audio.h"
#include <EGL/egl.h>
#include <png.h>
#include <stdlib.h>
#include <errno.h>
#include <time.h>
#include <string.h>

typedef struct {
    EGLDisplay display;
    EGLSurface surface;
    EGLContext context;
    GLuint color,depth,target;
    int width,height;
    unsigned char *pixels;
} Screen;

static bool screen_open(Screen *s,int w,int h) {
    s->width=w;
    s->height=h;
    s->display=eglGetDisplay(EGL_DEFAULT_DISPLAY);
    if (!eglInitialize(s->display,NULL,NULL)) return false;
    EGLConfig cfg;
    EGLint n=0;
    const EGLint attrs[]={EGL_SURFACE_TYPE,EGL_PBUFFER_BIT,EGL_RENDERABLE_TYPE,EGL_OPENGL_ES3_BIT,
                          EGL_RED_SIZE,8,EGL_GREEN_SIZE,8,EGL_BLUE_SIZE,8,EGL_NONE};
    if (!eglChooseConfig(s->display,attrs,&cfg,1,&n) || !n) return false;
    EGLint ctx[]={EGL_CONTEXT_CLIENT_VERSION,3,EGL_NONE},buf[]={EGL_WIDTH,16,EGL_HEIGHT,16,EGL_NONE};
    s->context=eglCreateContext(s->display,cfg,EGL_NO_CONTEXT,ctx);
    s->surface=eglCreatePbufferSurface(s->display,cfg,buf);
    if (!eglMakeCurrent(s->display,s->surface,s->surface,s->context)) return false;
    glGenFramebuffers(1,&s->target);
    glBindFramebuffer(GL_FRAMEBUFFER,s->target);
    glGenRenderbuffers(1,&s->color);
    glBindRenderbuffer(GL_RENDERBUFFER,s->color);
    glRenderbufferStorage(GL_RENDERBUFFER,GL_SRGB8_ALPHA8,w,h);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER,GL_COLOR_ATTACHMENT0,GL_RENDERBUFFER,s->color);
    glGenRenderbuffers(1,&s->depth);
    glBindRenderbuffer(GL_RENDERBUFFER,s->depth);
    glRenderbufferStorage(GL_RENDERBUFFER,GL_DEPTH_COMPONENT24,w,h);
    glFramebufferRenderbuffer(GL_FRAMEBUFFER,GL_DEPTH_ATTACHMENT,GL_RENDERBUFFER,s->depth);
    s->pixels=malloc((size_t)w*h*4);
    return s->pixels && glCheckFramebufferStatus(GL_FRAMEBUFFER)==GL_FRAMEBUFFER_COMPLETE;
}

static void screen_close(Screen *s) {
    free(s->pixels);
    glDeleteFramebuffers(1,&s->target);
    glDeleteRenderbuffers(1,&s->color);
    glDeleteRenderbuffers(1,&s->depth);
    eglMakeCurrent(s->display,EGL_NO_SURFACE,EGL_NO_SURFACE,EGL_NO_CONTEXT);
    eglDestroyContext(s->display,s->context);
    eglDestroySurface(s->display,s->surface);
    eglTerminate(s->display);
}

static bool picture(Screen *s,unsigned id,unsigned eye,FILE *frames) {
    int w=s->width,h=s->height;
    glReadPixels(0,0,w,h,GL_RGBA,GL_UNSIGNED_BYTE,s->pixels);
    if (frames) return fwrite(s->pixels,(size_t)w*h*4,1,frames)==1;
    char path[64];
    snprintf(path,sizeof path,"%04u-%u.png",id,eye);
    // Catch invisible worlds, missing geometry and blown-out frames.
    size_t lit=0,dark=0;
    for (size_t i=0;i<(size_t)w*h*4;i+=4) {
        if (s->pixels[i]>110 || s->pixels[i+1]>110) lit++;
        if (s->pixels[i]<85 && s->pixels[i+1]<85) dark++;
    }
    if (lit<200 || dark<200) { WARN("Bad frame %u: %zu lit, %zu dark",id,lit,dark); return false; }
    png_image im={.version=PNG_IMAGE_VERSION,.width=(unsigned)w,.height=(unsigned)h,.format=PNG_FORMAT_RGBA};
    return png_image_write_to_file(&im,path,0,s->pixels,-w*4,NULL);
}

static bool math_check(void) {
    const float q[]={1,2,3,0.5f,0,0,.866025404f};
    float v[32];
    camera_matrix(v,q,-1.0f,.8f,-.7f,1.1f);
    for (int i=0;i<3;i++) {
        if (fabsf(v[i]*q[0]+v[i+4]*q[1]+v[i+8]*q[2]+v[12+i])>1e-5f) return false;
    }
    return fabsf(v[6]+.8660254f)<1e-5f && fabsf(v[16]*.8f-v[24]-1)<1e-5f &&
           fabsf(v[21]*-.7f-v[25]+1)<1e-5f;
}

static bool test_mix(Engine *g) {
    Audio *a=audio_open("assets");
    if (!a) return false;
    float samples[9600];
    memset(g->in,0,sizeof g->in);
    g->in[BXR_IN_HEAD+6]=1;
    g->save[28]=10;
    g->save[29]=0;
    g->out[BXR_OUT_EVENTS]=1;
    uint32_t *e=g->events;
    e[0]=BXR_EVENT_SOUND;
    e[1]=0;
    float data[]={1,1,4,0,0};
    memcpy(e+2,data,sizeof data);
    audio_update(a,g,true);
    audio_mix(a,samples,4800);
    for (int pass=0;pass<2;pass++) {
        float energy[2]={0};
        audio_mix(a,samples,4800);
        for (size_t k=0;k<9600;k++) {
            if (!isfinite(samples[k]) || fabsf(samples[k])>1) return false;
            energy[k%2]+=samples[k]*samples[k];
        }
        if (energy[1-pass]<energy[pass]*2 || energy[1-pass]<1) return false;
        g->in[BXR_IN_HEAD+4]=1;
        g->in[BXR_IN_HEAD+6]=0;
        audio_update(a,g,true);
        audio_mix(a,samples,4800);
    }
    audio_update(a,g,false);
    for (int i=0;i<4;i++) audio_mix(a,samples,4800);
    for (int k=0;k<9600;k++) if (fabsf(samples[k])>1e-5f) return false;
    audio_close(a);
    LOG("Listener rotation, channel levels and mute passed");
    return true;
}

static double milliseconds(void) {
    struct timespec t;
    clock_gettime(CLOCK_MONOTONIC,&t);
    return t.tv_sec*1000.0+t.tv_nsec*1.e-6;
}

int main(int argc,char **argv) {
    if (argc<3 || argc>4 || !math_check()) return 2;
    const int width=atoi(argv[1]),height=atoi(argv[2]);
    if (width<20 || width>5000 || height<20 || height>5000) return 2;
    Screen s={0};
    if (!screen_open(&s,width,height)) { WARN("EGL/GLES failed: 0x%x",eglGetError()); return 3; }
    Engine game;
    if (!engine_start(&game,NULL)) return 4;
    Renderer *renderer=NULL;
    const bool benchmark=argc==4 && strcmp(argv[3],"--benchmark")==0;
    FILE *times=benchmark?fopen("pairs.csv","w"):NULL;
    FILE *frames=argc==4 && !benchmark?fopen(argv[3],"wb"):NULL;
    if (argc==4 && !frames && !times) { WARN("Video output: %s",strerror(errno)); return 5; }
    FILE *audio=frames?fopen("mix.f32","wb"):NULL;
    Audio *rack=audio?audio_open("assets"):NULL;
    FILE *report=fopen("status.bin","wb");
    if (!report) return 6;
    uint32_t packet[2];
    unsigned count=0;
    while (fread(packet,sizeof packet,1,stdin)==1) {
        if (packet[0]) {
            if (packet[0]==UINT32_MAX) {
                uint32_t profile[SAVE_SIZE];
                if (fread(profile,sizeof profile,1,stdin)!=1) return 7;
                engine_load(&game,profile);
            } else engine_action(&game,packet[0],packet[1]);
            continue;
        }
        if (fread(game.in,sizeof game.in,1,stdin)!=1 || !engine_tick(&game,NULL)) return 8;
        if (fwrite(game.status,sizeof game.status,1,report)!=1) return 9;
        if (rack) {
            float samples[9600];
            int n=(int)lroundf(game.in[BXR_IN_DT]*48000);
            if (n<0 || n>4800) return 17;
            audio_update(rack,&game,true);
            audio_mix(rack,samples,n);
            if (packet[1] && fwrite(samples,2*sizeof(float),n,audio)!=(unsigned)n) return 18;
        }
        if (!renderer) renderer=renderer_create(&game,"assets",false);
        if (!renderer) return 10;
        if (packet[1]) {
            double start=times?milliseconds():0;
            if (!renderer_begin(renderer,&game)) return 11;
            for (unsigned eye=0;eye<(unsigned)game.in[BXR_IN_VIEW_COUNT];eye++) {
                renderer_draw(renderer,&game,eye,width,height);
                // End each pass before reusing the one offscreen framebuffer.
                // This measures completed work without a pixel readback.
                if (times) glFinish();
                else if (!picture(&s,packet[1],eye,frames)) return 12;
                if (glGetError()!=GL_NO_ERROR) return 12;
                count++;
            }
            if (times) fprintf(times,"%u,%.6f\n",packet[1],milliseconds()-start);
        }
    }
    audio_close(rack);
    if ((audio && fclose(audio)!=0) || (frames && fclose(frames)!=0)) return 13;
    if ((times && fclose(times)!=0) || fclose(report)!=0 || ferror(stdin)) return 14;
    glFinish();
    LOG("Rendered %u image(s) at %dx%d",count,width,height);
    if (!test_mix(&game)) { WARN("Mixer test failed"); return 16; }
    renderer_close(renderer);
    engine_close(&game);
    screen_close(&s);
    return count?0:15;
}
