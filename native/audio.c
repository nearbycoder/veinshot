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

enum { CLIPS=35, SPOTTER=31, LOOPS=4, VOICES=LOOPS+18, QUEUE=128, PCM_RATE=24000,
       BLOCK=256, LINES=4, ECHO=4096 };
enum { MASTER, AIR, DUSK, LAMENT, PARALLAX, EFFECTS, SPEECH, LEVELS };
static const int loops[LOOPS]={12,13,14,24};
static const float trims[CLIPS]={1,1,1,.55f,1,1.42f,1,.88f,1.34f,1,.73f,1,1,1,1,
    .62f,.9f,.72f,.8f,.86f,.6f,.7f,.62f,.4f,1,1,1,1,1,1,1,1,1,1,1};
typedef struct { const int16_t *data; int samples; void *source; } Clip;
// Four feedback lines stand for the hall. Their lengths share no factor, so
// the answer to a shot thickens instead of ringing. Seconds: 30 to 58 ms.
static const int spans[LINES]={1447,1867,2293,2777};
static const float HALL_SEND=.166f,HALL_SECONDS=1.4f;
typedef struct { int id,state,serial; float pos[3],gain,speed,levels[LEVELS],right[3]; bool focus; } Cue;
typedef struct { int id; double at; float gain,pitch,pos[3],l,r; bool active; } Voice;
struct Audio {
    Clip clips[CLIPS];
    Cue pending[QUEUE],listener;
    _Atomic unsigned read,write;
    Voice voice[VOICES];
    float master,rate;
    // Music and air: a duck under loud recordings and a two-pole veil in Focus.
    float bed,hold,veil,low[4];
    float echo[LINES][ECHO],damp[LINES];
    unsigned head;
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

static void quiet(Audio *a) {
    for (int j=LOOPS;j<VOICES;j++) a->voice[j].active=false;
    memset(a->echo,0,sizeof a->echo);
    memset(a->damp,0,sizeof a->damp);
    a->hold=0;
}

void audio_reset_stream(Audio *a) {
    // A new output can request samples immediately, before the next game
    // frame. Keep the decoded tracks and their positions, drop the old mix.
    atomic_store(&a->read,atomic_load(&a->write));
    quiet(a);
    a->listener=(Cue){0};
    a->master=a->veil=0;
    a->bed=1;
    memset(a->low,0,sizeof a->low);
    for (int j=0;j<LOOPS;j++) a->voice[j].l=a->voice[j].r=0;
}

static void consume(Audio *a) {
    unsigned last=atomic_load_explicit(&a->write,memory_order_acquire);
    unsigned i=atomic_load_explicit(&a->read,memory_order_relaxed);
    for (;i!=last;i=(i+1)%QUEUE) {
        const Cue *c=a->pending+i;
        if (c->id<0) {
            const Cue *prev=&a->listener;
            if (c->serial!=prev->serial || (c->state!=prev->state &&
                c->state!=1 && (c->state<3 || c->state>5)) ||
                (prev->levels[MASTER]>0 && !c->levels[MASTER]) ||
                (prev->levels[EFFECTS]>0 && !c->levels[EFFECTS]) ||
                (prev->levels[SPEECH]>0 && !c->levels[SPEECH])) {
                quiet(a);
            }
            a->listener=*c;
            continue;
        }
        bool speech=c->id>=SPOTTER;
        if (!a->clips[c->id].samples || a->listener.levels[MASTER]<=0 ||
            a->listener.levels[speech?SPEECH:EFFECTS]<=0) continue;
        Voice *v=NULL;
        for (int j=LOOPS;j<VOICES;j++) {
            Voice *test=a->voice+j;
            if (test->active && test->id>=SPOTTER) {
                if (speech) { v=NULL; break; }
                continue;
            }
            if (!v || !test->active || (v->active && test->gain<v->gain)) v=test;
            if (!speech && !v->active) break;
        }
        if (!v) continue;
        *v=(Voice){.id=c->id,.active=true,.pitch=c->speed,.gain=c->gain};
        memcpy(v->pos,c->pos,sizeof c->pos);
        if (speech) a->hold=(float)a->clips[c->id].samples/PCM_RATE;
        else if (c->id==1 || c->id==7 || c->id==16 || c->id==17 || (c->id>=25 && c->id<=27))
            a->hold=fmaxf(a->hold,.2f);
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

static void voice_mix(Audio *a,Voice *v,bool loop,float *out,float *send,int frames) {
    Clip clip=a->clips[v->id];
    float l,r;
    if (loop) l=r=a->listener.levels[v-a->voice+1];
    else {
        stereo(v,&a->listener,&l,&r);
        float level=a->listener.levels[v->id>=SPOTTER?SPEECH:EFFECTS];
        l*=level;
        r*=level;
    }
    float smooth=1/(a->rate*(loop?.26f:.007f));
    if (!loop && v->at==0) { v->l=l; v->r=r; }
    double step=(double)v->pitch*PCM_RATE/a->rate;
    // Advance inaudible tracks without reading pages or interpolating PCM.
    if (loop && l==0 && v->l<1e-6f) {
        v->l=v->r=0;
        v->at+=step*frames;
        if (v->at>=clip.samples) v->at=fmod(v->at,clip.samples);
        return;
    }
    // Interface sounds have no place in the hall, so the hall ignores them.
    if (loop || !isfinite(v->pos[0])) send=NULL;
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
        float x=v->l*(first[0]+t*(second[0]-first[0]));
        float y=v->r*(first[1]+t*(second[1]-first[1]));
        out[k*2]+=x;
        out[k*2+1]+=y;
        if (send) { send[k*2]+=x; send[k*2+1]+=y; }
        v->at+=step;
    }
}

static void bed_mix(Audio *a,float *out,int frames) {
    float second=1/a->rate,cut=1-expf(-6.2832f*620*second);
    float veil=a->listener.focus?1:0;
    for (int k=0;k<frames;k++) {
        a->hold-=second;
        a->bed+=a->hold>0?(.42f-a->bed)*second/.015f:(1-a->bed)*second/.36f;
        a->veil+=(veil-a->veil)*second/.07f;
        for (int c=0;c<2;c++) {
            float x=out[k*2+c]*a->bed,*low=a->low+c*2;
            low[0]+=(x-low[0])*cut;
            low[1]+=(low[0]-low[1])*cut;
            out[k*2+c]=x+(low[1]-x)*a->veil;
        }
    }
    a->hold=fmaxf(a->hold,0);
}

static void hall_mix(Audio *a,const float *send,float *out,int frames) {
    float keep[LINES];
    int span[LINES];
    for (int i=0;i<LINES;i++) {
        span[i]=(int)fminf(ECHO-1,spans[i]*a->rate/48000);
        keep[i]=powf(10,-3*span[i]/(a->rate*HALL_SECONDS));
    }
    for (int k=0;k<frames;k++) {
        float y[LINES],sum=0;
        for (int i=0;i<LINES;i++) {
            float x=a->echo[i][(a->head-(unsigned)span[i])%ECHO];
            a->damp[i]+=(x-a->damp[i])*.8f;
            y[i]=a->damp[i]*keep[i];
            sum+=y[i];
        }
        for (int i=0;i<LINES;i++) {
            // The offset is far below hearing. It keeps the tail out of denormals.
            a->echo[i][a->head%ECHO]=y[i]-sum*.5f+send[k*2+(i&1)]+1e-6f;
        }
        a->head++;
        out[k*2]+=(y[0]-y[2])*HALL_SEND;
        out[k*2+1]+=(y[1]-y[3])*HALL_SEND;
    }
}

static void block_mix(Audio *a,float *out,int frames) {
    float send[BLOCK*2]={0};
    memset(out,0,(size_t)frames*2*sizeof *out);
    for (int j=0;j<LOOPS;j++) if (a->voice[j].active) voice_mix(a,a->voice+j,true,out,NULL,frames);
    bed_mix(a,out,frames);
    for (int j=LOOPS;j<VOICES;j++) if (a->voice[j].active) voice_mix(a,a->voice+j,false,out,send,frames);
    hall_mix(a,send,out,frames);
    for (int k=0;k<frames;k++) {
        a->master+=(a->listener.levels[MASTER]-a->master)/(a->rate*.022f);
        float gain=a->master/32768.f;
        out[2*k]=limit(out[2*k]*gain);
        out[2*k+1]=limit(out[2*k+1]*gain);
    }
}

void audio_mix(Audio *a,float *out,int frames) {
    consume(a);
    for (int at=0;at<frames;at+=BLOCK) block_mix(a,out+at*2,frames-at<BLOCK?frames-at:BLOCK);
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
        audio_reset_stream(a);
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
    c.state=(int)g->status[0];
    c.serial=(int)g->status[28];
    const bool play=c.state==1,boss=play && g->status[41]>0;
    const bool mirror=play && !boss && g->status[72]>0 && a->clips[24].samples>0;
    float music=g->save[29]*.1f;
    c.levels[MASTER]=focused?g->save[28]*.1f:0;
    c.levels[EFFECTS]=fmaxf(0,1-((g->save[127]>>5)&15)*.1f);
    c.levels[SPEECH]=fmaxf(0,1-((g->save[127]>>9)&15)*.1f);
    c.focus=play && g->status[15]>0;
    c.levels[AIR]=c.levels[EFFECTS]*(play?.33f:.21f);
    c.levels[DUSK]=boss || mirror?0:music*(play?.53f:.68f);
    c.levels[LAMENT]=boss?music*.49f:0;
    c.levels[PARALLAX]=mirror?music*.53f:0;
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
    a->bed=1;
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
        for (int j=0;j<LOOPS;j++) if (i==loops[j]) a->voice[j]=(Voice){.id=i,.active=true,.pitch=1};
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
