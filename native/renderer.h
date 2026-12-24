#pragma once
#include "engine.h"
#include <GLES3/gl3.h>

typedef struct Renderer Renderer;
Renderer *renderer_create(Engine *g, void *assets, bool multiview);
bool renderer_begin(Renderer *r, const Engine *g);
void renderer_draw(Renderer *r, const Engine *g, unsigned eye, int width, int height);
void renderer_close(Renderer *r);
