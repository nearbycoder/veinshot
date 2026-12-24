#pragma once
#include "engine.h"

typedef struct Audio Audio;
Audio *audio_open(void *assets);
void audio_update(Audio *a,const Engine *g,bool focused);
void audio_mix(Audio *a,float *out,int frames);
void audio_close(Audio *a);
