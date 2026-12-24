// GLES 3 backend for the retained meshes, instance streams, SDF glyphs and
// material programs produced by Blood XR. The two eyes share one upload.
#include "renderer.h"
#include "shaders.h"
#include <math.h>
#include <string.h>
#include <stdlib.h>
#ifdef __ANDROID__
#include <android/asset_manager.h>
#include <android/imagedecoder.h>
#include <android/bitmap.h>
#else
#include <png.h>
#include <webp/decode.h>
#endif

#define COUNT(a) (sizeof(a)/sizeof((a)[0]))
static const char *const maps[]={
    NULL,"font/atlas.png","art/eclipse.webp","art/stone.webp","art/filigree.webp",
    "art/rose.webp","art/patina.webp","art/keepers.webp",
    "art/furnace.webp","art/tide.webp","art/prism.webp","art/smoke.webp"
};
enum { MAX_MESH=128, VIEW_FLOATS=32, ENV_FLOATS=100, VIEWS=0, ENVIRONMENT=1, MATERIAL=2 };
typedef struct { GLuint vao, vertices, indices; uint32_t count; } Mesh;
typedef struct { GLuint data, program, texture; uint32_t flags; bool blend; } Surface;
struct Renderer {
    Mesh meshes[MAX_MESH];
    Surface surfaces[BXR_MAX_MATERIALS];
    GLuint programs[SHADER_COUNT], textures[COUNT(maps)], eye[2], light, instances, empty;
    size_t mesh_count, mat_count;
    bool multiview;
};

static GLuint shader(GLenum type,const char *text) {
    GLuint s=glCreateShader(type);
    glShaderSource(s,1,&text,NULL);
    glCompileShader(s);
    GLint ok=0;
    glGetShaderiv(s,GL_COMPILE_STATUS,&ok);
    if (!ok) {
        char log[2048]={0};
        glGetShaderInfoLog(s,sizeof log,NULL,log);
        WARN("GLSL compiler: %s",log);
        glDeleteShader(s);
        return 0;
    }
    return s;
}
static GLuint link_program(unsigned k,bool multiview) {
    unsigned slot=multiview?2:0;
    GLuint vs=shader(GL_VERTEX_SHADER,sources[k][slot]),fs=shader(GL_FRAGMENT_SHADER,sources[k][slot+1]);
    if (!vs || !fs) { glDeleteShader(vs); glDeleteShader(fs); return 0; }
    GLuint program=glCreateProgram();
    glAttachShader(program,vs);
    glAttachShader(program,fs);
    glLinkProgram(program);
    glDeleteShader(vs);
    glDeleteShader(fs);
    GLint linked=0;
    glGetProgramiv(program,GL_LINK_STATUS,&linked);
    if (!linked) {
        char log[2048]={0};
        glGetProgramInfoLog(program,sizeof log,NULL,log);
        WARN("GLSL link %u: %s",k,log);
        glDeleteProgram(program);
        return 0;
    }
    const char *names[]={"Views","Env","Material"};
    for (unsigned i=0;i<COUNT(names);i++) {
        GLuint id=glGetUniformBlockIndex(program,names[i]);
        if (id!=GL_INVALID_INDEX) glUniformBlockBinding(program,id,i);
    }
    // Texture samplers default to unit zero.
    return program;
}

#ifdef __ANDROID__
static unsigned char *picture(void *assets,const char *path,int *w,int *h,bool font) {
    AAsset *asset=AAssetManager_open(assets,path,AASSET_MODE_RANDOM);
    if (!asset) return NULL;
    AImageDecoder *decoder=NULL;
    unsigned char *image=NULL;
    if (AImageDecoder_createFromAAsset(asset,&decoder)==ANDROID_IMAGE_DECODER_SUCCESS) {
        const AImageDecoderHeaderInfo *info=AImageDecoder_getHeaderInfo(decoder);
        *w=AImageDecoderHeaderInfo_getWidth(info);
        *h=AImageDecoderHeaderInfo_getHeight(info);
        size_t n=(size_t)*w * *h;
        if (*w>0 && *h>0 && n<=16777216 &&
            AImageDecoder_setAndroidBitmapFormat(decoder,ANDROID_BITMAP_FORMAT_RGBA_8888)==ANDROID_IMAGE_DECODER_SUCCESS) {
            image=malloc(n*4);
            if (image && AImageDecoder_decodeImage(decoder,image,4*(size_t)*w,n*4)!=ANDROID_IMAGE_DECODER_SUCCESS) {
                free(image);
                image=NULL;
            }
            if (font && image) for (size_t i=0;i<n;i++) image[i]=image[i*4];
        }
        AImageDecoder_delete(decoder);
    }
    AAsset_close(asset);
    return image;
}
#else
static unsigned char *picture(void *assets,const char *file,int *w,int *h,bool font) {
    char path[1024];
    snprintf(path,sizeof path,"%s/%s",(const char *)assets,file);
    if (font) {
        png_image im={.version=PNG_IMAGE_VERSION};
        if (!png_image_begin_read_from_file(&im,path)) return NULL;
        im.format=PNG_FORMAT_GRAY;
        *w=(int)im.width;
        *h=(int)im.height;
        unsigned char *data=malloc(PNG_IMAGE_SIZE(im));
        if (!data || !png_image_finish_read(&im,NULL,data,0,NULL)) { free(data); data=NULL; }
        png_image_free(&im);
        return data;
    }
    FILE *f=fopen(path,"rb");
    if (!f) return NULL;
    fseek(f,0,SEEK_END);
    long bytes=ftell(f);
    rewind(f);
    unsigned char *src=bytes>0?malloc((size_t)bytes):NULL,*dst=NULL;
    if (src && fread(src,(size_t)bytes,1,f)==1 && WebPGetInfo(src,bytes,w,h)) {
        size_t n=(size_t)*w * *h *4;
        dst=malloc(n);
        if (dst && !WebPDecodeRGBAInto(src,bytes,dst,n,*w *4)) { free(dst); dst=NULL; }
    }
    free(src);
    fclose(f);
    return dst;
}
#endif

static bool texture(GLuint name,void *assets,unsigned slot) {
    int w=0,h=0;
    bool font=slot==BXR_TEX_FONT;
    unsigned char *data=picture(assets,maps[slot],&w,&h,font);
    if (!data) { WARN("Failed decoding %s",maps[slot]); return false; }
    glBindTexture(GL_TEXTURE_2D,name);
    glPixelStorei(GL_UNPACK_ALIGNMENT,1);
    int levels=1;
    for (int n=w>h?w:h;n>1 && (!font || levels<4);n/=2) levels++;
    glTexStorage2D(GL_TEXTURE_2D,levels,font?GL_R8:GL_SRGB8_ALPHA8,w,h);
    glTexSubImage2D(GL_TEXTURE_2D,0,0,0,w,h,font?GL_RED:GL_RGBA,GL_UNSIGNED_BYTE,data);
    free(data);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MIN_FILTER,GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAG_FILTER,GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_MAX_LEVEL,levels-1);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_S,font?GL_CLAMP_TO_EDGE:GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D,GL_TEXTURE_WRAP_T,font?GL_CLAMP_TO_EDGE:GL_REPEAT);
    glGenerateMipmap(GL_TEXTURE_2D);
    return glGetError()==GL_NO_ERROR;
}

static void attrib(GLuint id,int n,GLenum type,bool normalize,int stride,size_t offset) {
    glVertexAttribPointer(id,n,type,normalize?GL_TRUE:GL_FALSE,stride*4,(void *)(uintptr_t)(offset*4));
}
static bool mesh(Renderer *r,Engine *g,uint32_t id) {
    uint32_t info[BXR_MESH_INFO_WORDS]={0};
    bxr_mesh_info(g->handle,id,info,BXR_MESH_INFO_WORDS);
    if (!engine_check()) return false;
    if (!info[0] || !info[1]) return true;
    Mesh *m=r->meshes+id;
    size_t nv=info[0]*BXR_VERTEX_STRIDE,ni=info[1];
    float *v=malloc(nv*sizeof *v);
    uint32_t *ind=malloc(ni*sizeof *ind);
    if (!v || !ind) { free(v); free(ind); return false; }
    bxr_copy_mesh(g->handle,id,v,nv,ind,ni);
    if (!engine_check()) { free(v); free(ind); return false; }
    glGenVertexArrays(1,&m->vao);
    glBindVertexArray(m->vao);
    glGenBuffers(1,&m->vertices);
    glBindBuffer(GL_ARRAY_BUFFER,m->vertices);
    glBufferData(GL_ARRAY_BUFFER,nv*sizeof *v,v,GL_STATIC_DRAW);
    attrib(0,3,GL_FLOAT,false,BXR_VERTEX_STRIDE,0);
    attrib(1,3,GL_FLOAT,false,BXR_VERTEX_STRIDE,3);
    attrib(2,2,GL_FLOAT,false,BXR_VERTEX_STRIDE,6);
    glGenBuffers(1,&m->indices);
    glBindBuffer(GL_ELEMENT_ARRAY_BUFFER,m->indices);
    glBufferData(GL_ELEMENT_ARRAY_BUFFER,ni*sizeof *ind,ind,GL_STATIC_DRAW);
    free(ind);
    free(v);
    for (GLuint j=0;j<7;j++) {
        glEnableVertexAttribArray(j);
        if (j>=3) glVertexAttribDivisor(j,1);
    }
    glBindVertexArray(0);
    m->count=(uint32_t)ni;
    return glGetError()==GL_NO_ERROR;
}

static bool materials(Renderer *r,Engine *g) {
    float data[BXR_MAX_MATERIALS*BXR_MATERIAL_STRIDE];
    bxr_copy_materials(g->handle,data,COUNT(data));
    if (!engine_check()) return false;
    if (r->mat_count!=COUNT(surface_shader)) {
        WARN("Regenerate native shaders for this Blood build.");
        return false;
    }
    for (unsigned i=0;i<r->mat_count;i++) {
        Surface *m=r->surfaces+i;
        float *f=data+i*BXR_MATERIAL_STRIDE;
        uint32_t shade=(uint32_t)f[BXR_MAT_SHADE],slot=(uint32_t)f[BXR_MAT_TEXTURE];
        m->flags=(uint32_t)f[BXR_MAT_FLAGS];
        m->blend=(m->flags & (BXR_MATF_BLEND|BXR_MATF_ADDITIVE)) || shade==BXR_SHADE_GRID || shade==BXR_SHADE_TEXT;
        if (shade==BXR_SHADE_TEXT) slot=BXR_TEX_FONT;
        if (slot>=COUNT(maps)) return false;
        m->texture=r->textures[slot];
        m->program=r->programs[surface_shader[i]];
        f[BXR_MAT_ROUGHNESS]=fmaxf(0.1f,f[BXR_MAT_ROUGHNESS]);
        float *p=f+BXR_MAT_PARAMS;
        if (shade==BXR_SHADE_GLOW) {
            if (!p[0]) p[0]=1.8f;
            if (!p[1]) p[1]=2.5f;
        } else if (shade==BXR_SHADE_GRID) {
            if (!p[0]) p[0]=1;
            if (!p[1]) p[1]=.02f;
            if (p[3]<=p[2]) p[3]=p[2]+40;
        }
        glGenBuffers(1,&m->data);
        glBindBuffer(GL_UNIFORM_BUFFER,m->data);
        glBufferData(GL_UNIFORM_BUFFER,BXR_MATERIAL_STRIDE*4,f,GL_STATIC_DRAW);
    }
    return glGetError()==GL_NO_ERROR;
}

Renderer *renderer_create(Engine *g,void *assets,bool multiview) {
    Renderer *r=calloc(1,sizeof *r);
    if (!r) return NULL;
    r->multiview=multiview;
    r->mat_count=g->out[BXR_OUT_MATERIAL_COUNT];
    r->mesh_count=g->out[BXR_OUT_MESH_COUNT];
    if (r->mesh_count>MAX_MESH || r->mat_count>BXR_MAX_MATERIALS) { free(r); return NULL; }
    LOG("GLES backend: %s, %zu meshes and %zu materials",glGetString(GL_RENDERER),r->mesh_count,r->mat_count);
    glGenVertexArrays(1,&r->empty);
    glGenBuffers(1,&r->instances);
    glGenBuffers(2,r->eye);
    glGenBuffers(1,&r->light);
    for (unsigned i=0;i<SHADER_COUNT;i++) {
        r->programs[i]=link_program(i,multiview);
        if (!r->programs[i]) goto problem;
    }
    glActiveTexture(GL_TEXTURE0);
    glGenTextures(COUNT(maps)-1,r->textures+1);
    for (unsigned i=1;i<COUNT(maps);i++) if (!texture(r->textures[i],assets,i)) goto problem;
    for (unsigned i=0;i<r->mesh_count;i++) if (!mesh(r,g,i)) goto problem;
    if (!materials(r,g)) goto problem;
    return r;
problem:
    renderer_close(r);
    return NULL;
}

// Keep std140 data in the same order as Blood XR's writeView / writeEnv.
static void view_block(float *block,const float *v) {
    const float *p=v+16;
    for (int c=0;c<4;c++) for (int j=0;j<4;j++) {
        block[4*c+j]=p[j]*v[4*c]+p[j+4]*v[4*c+1]+p[j+8]*v[4*c+2]+p[j+12]*v[4*c+3];
    }
    float w=1/p[0],h=1/p[5],cx=p[8]*w,cy=p[9]*h;
    for (int k=0;k<3;k++) {
        float right=v[k*4],up=v[k*4+1],back=v[k*4+2];
        block[16+k]=-(right*v[12]+up*v[13]+back*v[14]);
        block[20+k]=right*cx+up*cy-back;
        block[24+k]=right*w;
        block[28+k]=up*h;
    }
}

static void env_block(float *e,const float *src,float time) {
    float reach=src[BXR_ENV_LAMP_REACH];
    for (int k=0;k<3;k++) {
        e[k]=-src[BXR_ENV_SUN_DIR+k];
        e[4+k]=src[BXR_ENV_SUN_COLOR+k];
        e[8+k]=src[BXR_ENV_SKY_TOP+k];
        e[12+k]=src[BXR_ENV_SKY_HORIZON+k];
        e[16+k]=src[BXR_ENV_SKY_GROUND+k];
        e[20+k]=e[8+k]*.65f+e[12+k]*.35f;
        e[24+k]=e[16+k]*.8f+e[12+k]*.2f;
        e[28+k]=src[BXR_ENV_LAMP+k];
        e[32+k]=reach>0?src[BXR_ENV_LAMP_COLOR+k]:0;
    }
    e[3]=src[BXR_ENV_EXPOSURE];
    e[7]=src[BXR_ENV_FOG_START];
    e[11]=1/fmaxf(.001f,src[BXR_ENV_FOG_END]-e[7]);
    e[31]=reach>0?1/(reach*reach):1e10f;
    e[35]=time;
    memcpy(e+36,src+BXR_ENV_ROOMS,BXR_MAX_ROOMS*BXR_ROOM_STRIDE*sizeof(float));
}

static void stream(GLenum target,GLuint name,const float *data,size_t words) {
    glBindBuffer(target,name);
    glBufferData(target,words*sizeof(float),data,GL_STREAM_DRAW);
}

bool renderer_begin(Renderer *r,const Engine *g) {
    unsigned views=(unsigned)g->in[BXR_IN_VIEW_COUNT];
    if (!views || views>2 || (r->multiview && views!=2) ||
        g->out[BXR_OUT_INSTANCES]>g->cfg[BXR_CFG_MAX_INSTANCES] ||
        g->out[BXR_OUT_DRAWS]>g->cfg[BXR_CFG_MAX_DRAWS]) return false;
    float view[VIEW_FLOATS*2]={0},env[ENV_FLOATS]={0};
    env_block(env,g->env,g->in[BXR_IN_TIME]);
    stream(GL_UNIFORM_BUFFER,r->light,env,ENV_FLOATS);
    glBindBufferBase(GL_UNIFORM_BUFFER,ENVIRONMENT,r->light);
    for (unsigned i=0;i<views;i++) {
        float *block=view+i*VIEW_FLOATS;
        view_block(block,g->in+BXR_IN_VIEWS+i*BXR_VIEW_STRIDE);
        if (!r->multiview) stream(GL_UNIFORM_BUFFER,r->eye[i],block,VIEW_FLOATS);
    }
    if (r->multiview) stream(GL_UNIFORM_BUFFER,r->eye[0],view,2*VIEW_FLOATS);
    stream(GL_ARRAY_BUFFER,r->instances,g->instances,g->out[BXR_OUT_INSTANCES]*BXR_INSTANCE_STRIDE);
    return glGetError()==GL_NO_ERROR;
}

static void draw_group(Renderer *r,const Engine *g,bool blended) {
    if (blended) glEnable(GL_BLEND);
    else glDisable(GL_BLEND);
    GLuint program=0,texture=~0u;
    const Surface *last=NULL;
    for (unsigned i=0;i<g->out[BXR_OUT_DRAWS];i++) {
        const uint32_t *d=g->draws+i*BXR_DRAW_STRIDE;
        uint32_t mid=d[BXR_DRAW_MATERIAL],id=d[BXR_DRAW_MESH],first=d[BXR_DRAW_FIRST],n=d[BXR_DRAW_COUNT];
        if (!n || id>=r->mesh_count || mid>=r->mat_count || first>=g->out[BXR_OUT_INSTANCES] ||
            n>g->out[BXR_OUT_INSTANCES]-first) continue;
        const Surface *s=r->surfaces+mid;
        const Mesh *m=r->meshes+id;
        if (s->blend!=blended || !m->count) continue;
        if (s!=last) {
            if (s->program!=program) glUseProgram(program=s->program);
            if (s->texture!=texture) glBindTexture(GL_TEXTURE_2D,texture=s->texture);
            glBindBufferBase(GL_UNIFORM_BUFFER,MATERIAL,s->data);
            if (s->flags&BXR_MATF_TWO_SIDED) glDisable(GL_CULL_FACE);
            else glEnable(GL_CULL_FACE);
            if (blended) {
                if (s->flags&BXR_MATF_ADDITIVE) glBlendFuncSeparate(GL_ONE,GL_ONE,GL_ZERO,GL_ONE);
                else glBlendFunc(GL_ONE,GL_ONE_MINUS_SRC_ALPHA);
            }
            glDepthMask(s->flags&BXR_MATF_NO_DEPTH_WRITE?GL_FALSE:GL_TRUE);
            last=s;
        }
        glBindVertexArray(m->vao);
        size_t base=first*BXR_INSTANCE_STRIDE;
        attrib(3,3,GL_FLOAT,false,BXR_INSTANCE_STRIDE,base);
        attrib(4,4,GL_UNSIGNED_BYTE,true,BXR_INSTANCE_STRIDE,base+3);
        attrib(5,4,GL_FLOAT,false,BXR_INSTANCE_STRIDE,base+4);
        attrib(6,4,GL_FLOAT,false,BXR_INSTANCE_STRIDE,base+8);
        glDrawElementsInstanced(GL_TRIANGLES,m->count,GL_UNSIGNED_INT,NULL,n);
    }
}

void renderer_draw(Renderer *r,const Engine *g,unsigned eye,int width,int height) {
    glViewport(0,0,width,height);
    glBindBufferBase(GL_UNIFORM_BUFFER,VIEWS,r->eye[eye]);
    glActiveTexture(GL_TEXTURE0);
    glBindBuffer(GL_ARRAY_BUFFER,r->instances);
    glEnable(GL_DEPTH_TEST);
    glDepthFunc(GL_LEQUAL);
    glDepthMask(GL_TRUE);
    glClearColor(0.021f,0.004f,0.011f,1);
    glClear(GL_COLOR_BUFFER_BIT|GL_DEPTH_BUFFER_BIT);
    draw_group(r,g,false);
    glUseProgram(r->programs[0]);
    glDisable(GL_CULL_FACE);
    glDepthMask(GL_FALSE);
    glBindVertexArray(r->empty);
    glDrawArrays(GL_TRIANGLES,0,3);
    draw_group(r,g,true);
    glDepthMask(GL_TRUE);
    glBindVertexArray(0);
}

void renderer_close(Renderer *r) {
    if (!r) return;
    glUseProgram(0);
    for (unsigned i=0;i<r->mesh_count;i++) {
        Mesh *m=r->meshes+i;
        glDeleteVertexArrays(1,&m->vao);
        glDeleteBuffers(1,&m->vertices);
        glDeleteBuffers(1,&m->indices);
    }
    for (unsigned i=0;i<r->mat_count;i++) glDeleteBuffers(1,&r->surfaces[i].data);
    for (unsigned i=0;i<SHADER_COUNT;i++) glDeleteProgram(r->programs[i]);
    glDeleteTextures(COUNT(maps)-1,r->textures+1);
    glDeleteBuffers(2,r->eye);
    glDeleteBuffers(1,&r->light);
    glDeleteBuffers(1,&r->instances);
    glDeleteVertexArrays(1,&r->empty);
    free(r);
}
