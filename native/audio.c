// The sound thread reads a bounded single-producer queue. No file I/O,
// allocations, locks, JNI calls, or calls into Blood on the real-time thread.
#include "audio.h"
#include <math.h>
#include <stdlib.h>
#include <stdatomic.h>
#include <string.h>
#ifdef __ANDROID__
#include <aaudio/AAudio.h>
#include <android/asset_manager.h>
#endif

enum { CLIPS=24, FIRST_LOOP=12, LOOPS=3, VOICES=21, QUEUE=128, PCM_RATE=24000 };
static const float trims[CLIPS]={1,1,1,.55f,1,1.42f,1,.88f,1.34f,1,.73f,1,1,1,1,
    .62f,.9f,.72f,.8f,.86f,.6f,.7f,.62f,.4f};
typedef struct { const int16_t *data; int samples; void *source; } Clip;
typedef struct { int id; float pos[3],gain,speed,levels[4],right[3]; } Cue;
typedef struct { int id; double at; float gain,pitch,pos[3],l,r; bool active; } Voice;
struct Audio {
    Clip clips[CLIPS];
    Cue pending[QUEUE],listener;
    _Atomic unsigned read,write;
    Voice voice[VOICES];
    float master,rate;
#ifdef __ANDROID__
    AAudioStream *stream;
    _Atomic bool disconnected;
    int retry;
#endif
};

static void push(Audio *a,Cue cue) {
    unsigned head=atomic_load_explicit(&a->write,memory_order_relaxed);
    unsigned next=(head+1)%QUEUE;
    if (next==atomic_load_explicit(&a->read,memory_order_acquire)) return;
    a->pending[head]=cue;
    atomic_store_explicit(&a->write,next,memory_order_release);
}

static void consume(Audio *a) {
    unsigned last=atomic_load_explicit(&a->write,memory_order_acquire);
    unsigned i=atomic_load_explicit(&a->read,memory_order_relaxed);
    for (;i!=last;i=(i+1)%QUEUE) {
        const Cue *c=a->pending+i;
        if (c->id<0) {
            a->listener=*c;
            continue;
        }
        if (!a->clips[c->id].samples || a->listener.levels[0]<=0) continue;
        Voice *v=a->voice+3;
        for (int j=3;j<VOICES;j++) {
            Voice *test=a->voice+j;
            if (!test->active) { v=test; break; }
            if (test->gain<v->gain) v=test;
        }
        *v=(Voice){.id=c->id,.active=true,.pitch=c->speed,.gain=c->gain};
        memcpy(v->pos,c->pos,sizeof c->pos);
    }
    atomic_store_explicit(&a->read,last,memory_order_release);
}

static void stereo(const Voice *v,const Cue *head,float *l,float *r) {
    if (!isfinite(v->pos[0])) { *l=*r=v->gain; return; }
    float distance=0,side=0;
    for (int j=0;j<3;j++) {
        float d=v->pos[j]-head->pos[j];
        distance+=d*d;
        side+=d*head->right[j];
    }
    distance=sqrtf(distance);
    float pan=fminf(1,fmaxf(-1,side/fmaxf(.15f,distance)));
    float gain=v->gain*5.5f/(5.5f+.82f*fmaxf(0,distance-5.5f));
    *l=gain*sqrtf(.5f-.46f*pan);
    *r=gain*sqrtf(.5f+.46f*pan);
}

static float limit(float x) {
    float level=fabsf(x);
    if (level<=.72f) return x;
    return copysignf(1-.0784f/(level-.44f),x);
}

void audio_mix(Audio *a,float *out,int frames) {
    memset(out,0,(size_t)frames*2*sizeof *out);
    consume(a);
    for (int j=0;j<VOICES;j++) {
        Voice *v=a->voice+j;
        if (!v->active) continue;
        Clip clip=a->clips[v->id];
        bool loop=j<3;
        float l,r;
        if (loop) l=r=a->listener.levels[j+1];
        else stereo(v,&a->listener,&l,&r);
        float smooth=1/(a->rate*(loop?.26f:.007f));
        if (!loop && v->at==0) { v->l=l; v->r=r; }
        double step=(double)v->pitch*PCM_RATE/a->rate;
        for (int k=0;k<frames;k++) {
            if (v->at>=clip.samples) {
                if (!loop) { v->active=false; break; }
                v->at-=clip.samples;
            }
            int i=(int)v->at;
            int next=(i+1<clip.samples)?i+1:(loop?0:i);
            float t=(float)(v->at-i);
            const int16_t *first=clip.data+i*2,*second=clip.data+next*2;
            v->l+=(l-v->l)*smooth;
            v->r+=(r-v->r)*smooth;
            out[k*2]+=v->l*(first[0]+t*(second[0]-first[0]));
            out[k*2+1]+=v->r*(first[1]+t*(second[1]-first[1]));
            v->at+=step;
        }
    }
    for (int k=0;k<frames;k++) {
        a->master+=(a->listener.levels[0]-a->master)/(a->rate*.022f);
        float gain=a->master/32768.f;
        out[2*k]=limit(out[2*k]*gain);
        out[2*k+1]=limit(out[2*k+1]*gain);
    }
}

#ifdef __ANDROID__
static aaudio_data_callback_result_t callback(AAudioStream *stream,void *user,void *data,int32_t count) {
    (void)stream;
    audio_mix(user,data,count);
    return AAUDIO_CALLBACK_RESULT_CONTINUE;
}

static void lost(AAudioStream *stream,void *user,aaudio_result_t error) {
    (void)stream;
    (void)error;
    Audio *a=user;
    atomic_store(&a->disconnected,true);
}

static bool connect(Audio *a) {
    AAudioStreamBuilder *builder=NULL;
    if (AAudio_createStreamBuilder(&builder)!=AAUDIO_OK) return false;
    AAudioStreamBuilder_setPerformanceMode(builder,AAUDIO_PERFORMANCE_MODE_LOW_LATENCY);
    AAudioStreamBuilder_setDirection(builder,AAUDIO_DIRECTION_OUTPUT);
    AAudioStreamBuilder_setChannelCount(builder,2);
    AAudioStreamBuilder_setFormat(builder,AAUDIO_FORMAT_PCM_FLOAT);
    AAudioStreamBuilder_setUsage(builder,AAUDIO_USAGE_GAME);
    AAudioStreamBuilder_setDataCallback(builder,callback,a);
    AAudioStreamBuilder_setErrorCallback(builder,lost,a);
    aaudio_result_t result=AAudioStreamBuilder_openStream(builder,&a->stream);
    AAudioStreamBuilder_delete(builder);
    if (result!=AAUDIO_OK) return false;
    a->rate=(float)AAudioStream_getSampleRate(a->stream);
    AAudioStream_setBufferSizeInFrames(a->stream,2*AAudioStream_getFramesPerBurst(a->stream));
    if (AAudioStream_requestStart(a->stream)==AAUDIO_OK) return true;
    AAudioStream_close(a->stream);
    a->stream=NULL;
    return false;
}
#endif

void audio_update(Audio *a,const Engine *g,bool focused) {
    if (!a) return;
#ifdef __ANDROID__
    if (atomic_exchange(&a->disconnected,false) && a->stream) {
        AAudioStream_close(a->stream);
        a->stream=NULL;
    }
    if (!a->stream && focused && --a->retry<=0) {
        a->retry=120;
        if (!connect(a)) return;
    }
    if (!a->stream) return;
#endif
    const float *h=g->in+BXR_IN_HEAD;
    float x=h[3],y=h[4],z=h[5],w=h[6];
    Cue c={.id=-1,.pos={h[0],h[1],h[2]},.right={1-2*(y*y+z*z),2*(x*y+w*z),2*(x*z-w*y)}};
    const bool play=g->status[0]==1,boss=play && g->status[41]>0;
    float music=g->save[29]*.1f;
    c.levels[0]=focused?g->save[28]*.1f:0;
    c.levels[1]=play?.33f:.21f;
    c.levels[2]=boss?0:music*(play?.53f:.68f);
    c.levels[3]=boss?music*.49f:0;
    push(a,c);
    if (!focused) return;
    for (unsigned i=0;i<g->out[BXR_OUT_EVENTS];i++) {
        const uint32_t *ev=g->events+i*BXR_EVENT_STRIDE;
        if (ev[0]!=BXR_EVENT_SOUND || ev[1]>=CLIPS) continue;
        Cue shot={.id=(int)ev[1],.gain=as_float(ev[2])*trims[ev[1]],.speed=fmaxf(.2f,as_float(ev[3]))};
        for (int k=0;k<3;k++) shot.pos[k]=as_float(ev[4+k]);
        push(a,shot);
    }
}

Audio *audio_open(void *assets) {
    Audio *a=calloc(1,sizeof *a);
    if (!a) return NULL;
    a->rate=48000;
    for (int i=0;i<CLIPS;i++) {
        char name[512];
        Clip *c=a->clips+i;
#ifdef __ANDROID__
        snprintf(name,sizeof name,"pcm/%d.pcm",i);
        AAsset *source=AAssetManager_open(assets,name,AASSET_MODE_BUFFER);
        if (!source) continue;
        c->source=source;
        c->data=AAsset_getBuffer(source);
        c->samples=AAsset_getLength(source)/4;
#else
        snprintf(name,sizeof name,"%s/pcm/%d.pcm",(char *)assets,i);
        FILE *f=fopen(name,"rb");
        if (!f) continue;
        fseek(f,0,SEEK_END);
        c->samples=(int)(ftell(f)/4);
        rewind(f);
        c->source=malloc((size_t)c->samples*4);
        if (c->source && fread(c->source,4,c->samples,f)==(size_t)c->samples) c->data=c->source;
        fclose(f);
#endif
        if (!c->data || c->samples<=0) { c->samples=0; continue; }
        if (i>=FIRST_LOOP && i<FIRST_LOOP+LOOPS) a->voice[i-FIRST_LOOP]=(Voice){.id=i,.active=true,.pitch=1};
    }
    return a;
}

void audio_close(Audio *a) {
    if (!a) return;
#ifdef __ANDROID__
    if (a->stream) AAudioStream_close(a->stream);
#endif
    for (int i=0;i<CLIPS;i++) {
#ifdef __ANDROID__
        if (a->clips[i].source) AAsset_close(a->clips[i].source);
#else
        free(a->clips[i].source);
#endif
    }
    free(a);
}
