// OpenXR and Blood XR both use metres, unit xyzw rotations and a -Z forward axis.
#pragma once
#include <math.h>
#include <string.h>

static inline void camera_matrix(float *v,const float *pose,float left,float right,float down,float up) {
    const float a=pose[3],b=pose[4],c=pose[5],d=pose[6];
    v[0]=1-2*(b*b+c*c); v[4]=2*(a*b+c*d);   v[8]=2*(a*c-b*d);
    v[1]=2*(a*b-c*d);   v[5]=1-2*(a*a+c*c); v[9]=2*(b*c+a*d);
    v[2]=2*(a*c+b*d);   v[6]=2*(b*c-a*d);   v[10]=1-2*(a*a+b*b);
    for (int i=0;i<3;i++) v[12+i]=-(v[i]*pose[0]+v[i+4]*pose[1]+v[i+8]*pose[2]);
    v[3]=v[7]=v[11]=0;
    v[15]=1;
    // Off-centre OpenGL frustum. Inputs are tangents, not radians.
    float *p=v+16;
    const float near_z=.04f,far_z=100;
    memset(p,0,16*sizeof(float));
    p[0]=2/(right-left);
    p[5]=2/(up-down);
    p[8]=(right+left)/(right-left);
    p[9]=(up+down)/(up-down);
    p[10]=-(far_z+near_z)/(far_z-near_z);
    p[11]=-1;
    p[14]=-2*far_z*near_z/(far_z-near_z);
}
