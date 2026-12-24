// GLSL for the WebGL2 renderer. A program is specialised by a small bit key, so a fragment never
// branches on what its material is. `programSource(key)` turns a key into source.
import * as abi from '../abi.js';
import { BEAM_VERTEX, SURFACE_IN, SURFACE_OUT, isSurface, surfaceSource } from './surfaces.js';
import { GORE_FRAGMENT, GORE_VERTEX_MAIN, GORE_VERTEX_OUT } from './gore.js';

/** The low three bits of a key hold `SHADE_*`, or this for the sky, which no material may use. */
export const SHADE_SKY = 5;
export const KEY_SHADE = 7;
export const KEY_TEXTURE = 8;
export const KEY_TWO_SIDED = 16;
export const KEY_FOG = 32;
/** Writes real alpha. Without it a surface is solid, so it hides the room in AR. */
export const KEY_BLEND = 64;
/** Fog thins a surface away instead of tinting it: for added light, and wherever the room shows. */
export const KEY_DISSOLVE = 128;
export const KEY_MULTIVIEW = 256;
/** The rest of `SHADE_*`, for those past 7. */
const KEY_SHADE_HIGH = 0xf000;
const HIGH_SHIFT = 12;
export const shadeKey = (shade) => (shade & KEY_SHADE) | ((shade >> 3) << HIGH_SHIFT);
export const shadeOf = (key) => (key & KEY_SHADE) | (((key & KEY_SHADE_HIGH) >> HIGH_SHIFT) << 3);
/** Bends a unit tube into a tapering arc, see `MATF_TUBE`. */
export const KEY_TUBE = 512;
/** Blends each vertex towards the mesh's second shape, see `MATF_MORPH`. */
export const KEY_MORPH = 1024;
/** Leaves out what is past a plane, see `MATF_CUT`. */
export const KEY_CUT = 2048;
/** Rounds edges by a radius in metres, see `MATF_ROUND`. */
export const KEY_ROUND = 65536;
/** `SHADE_MADE`, which is `SHADE_LIT` with more to it, and above this bit the pattern it draws. */
export const KEY_MADE = 1 << 19;
export const PATTERN_SHIFT = 20;
export const PATTERNS = 31;

/** Uniform block binding points. */
export const BLOCK_VIEWS = 0;
export const BLOCK_ENV = 1;
export const BLOCK_MATERIAL = 2;

/** Floats per view: viewproj, eye, then the sky ray's origin, x and y steps in clip space. */
export const VIEW_FLOATS = 32;
export const ENV_FLOATS = 100;

// Both stages declare these, and block members must agree on precision to link.
const BLOCKS = `
layout(std140) uniform Env {
  highp vec4 e_sun;        // towards the sun, exposure
  highp vec4 e_sun_color;  // rgb, fog start
  highp vec4 e_top;        // rgb, 1 / fog length
  highp vec4 e_horizon;
  highp vec4 e_ground;
  highp vec4 e_above;      // average light from the upper half, for diffuse ambient
  highp vec4 e_below;
  highp vec4 e_lamp;       // where, 1 / reach squared
  highp vec4 e_lamp_color; // rgb, seconds
  highp vec4 e_rooms[16];  // the middle of a room, then half its size
};
layout(std140) uniform Material {
  highp vec4 m_info;       // shade, flags, texture, roughness
  highp vec4 m_color;
  highp vec4 m_emissive;   // rgb, metallic
  highp vec4 m_params;
};`;

const VIEWS = `
struct View { highp mat4 viewproj; highp vec4 eye; highp vec4 ray; highp vec4 ray_x; highp vec4 ray_y; };
layout(std140) uniform Views { View u_views[VIEW_COUNT]; };`;

const VERTEX = `
layout(location=0) in vec3 a_pos;
layout(location=1) in vec4 a_normal;
layout(location=2) in vec2 a_uv;
layout(location=3) in vec3 i_pos;
layout(location=4) in vec4 i_tint;
layout(location=5) in vec4 i_rot;
layout(location=6) in vec4 i_scale;  // xyz, param
#ifdef MORPH
layout(location=7) in vec3 b_pos;
layout(location=8) in vec4 b_normal;
#endif

flat out mediump vec4 v_color;
#if SHADE == LIT
out highp vec3 v_place;
out mediump float v_height;
flat out mediump float v_flicker;
#endif
#ifdef SPRITE
flat out highp float v_life;
#endif
#ifdef NEEDS_VIEW
out highp vec3 v_view;
#endif
#if SHADE == LIQUID
out highp vec3 v_from;
flat out highp vec4 v_rot;
#endif
#ifdef NEEDS_NORMAL
out mediump vec3 v_normal;
#endif
#ifdef NEEDS_UV
out highp vec2 v_uv;
#if SHADE == WORN
out mediump vec3 v_light;
#endif
#endif
#ifdef SURFACE
${SURFACE_OUT}
${BEAM_VERTEX}
#endif
#if SHADE == WET
out highp vec3 v_skin;
flat out highp float v_clock;
#endif
#ifdef CUT
out highp float v_past;
#endif
#ifdef MADE
out highp vec4 v_made;     // a place on the model in metres, and how much light reaches it
out mediump vec4 v_facing; // where it faces there, and the axis of the grain
#endif
#ifdef GORE
${GORE_VERTEX_OUT}
#endif

vec3 turn(vec4 q, vec3 v) { return v + 2.0 * cross(q.xyz, cross(q.xyz, v) + q.w * v); }

void main() {
#ifdef MORPH
  vec3 local = mix(a_pos, b_pos, i_scale.w);
  vec3 facing = mix(a_normal.xyz, b_normal.xyz, i_scale.w);
#else
  vec3 local = a_pos;
  vec3 facing = a_normal.xyz;
#endif
#ifdef TUBE
  // Along the arc by a_pos.z. The chord to there turns by half as much as the tube does.
  highp float h = 0.5 * i_scale.w * a_pos.z;
  highp float chord = i_scale.z * a_pos.z * (1.0 - h * h * (1.0 - h * h * 0.05) / 6.0);
  highp vec2 at = vec2(sin(h), cos(h)) * chord;
  highp vec2 end = vec2(sin(2.0 * h), cos(2.0 * h));
  highp vec2 ring = a_pos.xy * mix(i_scale.x, i_scale.y, a_pos.z);
  vec3 world = i_pos + turn(i_rot, vec3(ring.x, at.x + ring.y * end.y, at.y - ring.y * end.x));
#else
#ifdef ROUND
  vec3 world = i_pos + turn(i_rot, local * (i_scale.xyz - 2.0 * i_scale.w) + facing * i_scale.w);
#else
  vec3 world = i_pos + turn(i_rot, local * i_scale.xyz);
#endif
#endif
#if SHADE == BEAM
  world = beam(i_pos, turn(i_rot, vec3(0.0, 1.0, 0.0)), VIEW.eye.xyz, i_scale.xyz, a_uv);
#endif
#ifdef SURFACE
  v_world = world;
  v_local = a_pos;
  v_param = i_scale.w;
#endif
  gl_Position = VIEW.viewproj * vec4(world, 1.0);
#if SHADE == LIT
  v_place = world;
  v_height = a_pos.y;
  // Each side of the hall burns to its own beat.
  highp float beat = e_lamp_color.w * 7.1 + (i_pos.x > 0.0 ? 2.3 : 0.0);
  v_flicker = 0.9 + 0.1 * sin(beat) * sin(beat * 1.63 + 1.0);
#endif
  v_color = m_color * i_tint;
#if SHADE == WET
  v_skin = a_pos * i_scale.xyz * m_params.y;
  v_clock = i_scale.w;
#endif
#ifdef MADE
  v_made = vec4(a_pos, a_uv.x);
  v_facing = vec4(a_normal.xyz, a_uv.y);
#endif
#if SHADE == GLOW && defined(SPRITE)
  v_life = i_scale.w;
#elif SHADE == GLOW
  v_color.rgb *= m_emissive.rgb * (1.0 + i_scale.w);
#endif
#ifdef NEEDS_VIEW
  v_view = VIEW.eye.xyz - world;
#endif
#if SHADE == LIQUID
  v_from = a_pos * i_scale.xyz - m_params.xyz;
  v_rot = i_rot;
#endif
#ifdef CUT
  v_past = dot(world, m_params.xyz) - m_params.w;
#endif
#ifdef NEEDS_NORMAL
#ifdef TUBE
  vec3 n = vec3(a_normal.xy, a_normal.z - (i_scale.y - i_scale.x) / max(i_scale.z, 1e-6));
  n = vec3(n.x, n.y * end.y + n.z * end.x, n.z * end.y - n.y * end.x);
#else
  // Products of the other two scales point the same way as dividing by the scale, and stay finite
  // when an object is squashed flat. Normalised here because a tiny object's would underflow mediump.
#ifdef ROUND
  vec3 s = vec3(1.0);
#else
  vec3 s = i_scale.xyz;
#endif
  vec3 n = facing * s.yzx * s.zxy * sign(s.x * s.y * s.z + 1e-30);
#endif
  v_normal = turn(i_rot, n / max(length(n), 1e-30));
#endif
#if SHADE == TEXT || SHADE == INLAY
  // Cells run left to right, then down; the quad's uv starts at its bottom left.
  int cell = int(i_scale.w + 0.5);
  v_uv = (vec2(cell & 15, cell >> 4) + vec2(a_uv.x, 1.0 - a_uv.y)) / 16.0;
#elif SHADE == GRID
  v_uv = world.xz / m_params.x;
#elif SHADE == WORN
  highp uint rgb = uint(a_uv.x);
  vec3 light = vec3(uvec3(rgb, rgb >> 8, rgb >> 16) & 255u) / 127.5;
  v_light = light * light;
  v_uv = vec2(floor(a_uv.y / 256.0), mod(a_uv.y, 256.0)) / 255.0;
#elif defined(NEEDS_UV)
  v_uv = a_uv;
#if SHADE == LIT && defined(TEXTURED)
  // Scratches and engraving keep their proportions on a long thin part. The
  // picture spans the longest side of a small one and repeats on a large one.
  if (m_params.x == 1.0 || m_params.x == 2.0) {
    vec3 s = abs(i_scale.xyz), f = abs(a_normal.xyz);
    vec2 side = f.y > 0.7 ? s.xz : vec2(f.x > 0.7 ? s.z : s.x, s.y);
    v_uv *= side / clamp(max(side.x, side.y), 0.02, 1.4) * (m_params.x == 2.0 ? 0.42 : 1.0);
  }
#endif
#endif
#ifdef GORE
${GORE_VERTEX_MAIN}
#endif
}`;

// The sky's colour towards height y. Rougher reflections see a softer horizon. The background, fog
// and reflections all use it, so a distant object melts into what is behind it. The ground colour
// starts a little below level, so the far edge of a finite floor meets haze rather than a dark band.
const SKY = `
vec3 sky(float y, float rough) {
  float soft = mix(0.06, 0.8, rough);
  float up = 1.0 - max(y, 0.0);
  vec3 above = mix(e_top.rgb, e_horizon.rgb, mix(up * up * up, 0.4, rough));
  return mix(e_ground.rgb, above, smoothstep(-soft, soft, y + 0.12 * (1.0 - rough)));
}
vec3 encode(vec3 c) {
  // The cap keeps a very bright 16-bit colour from becoming infinity over infinity.
  c = min(c * e_sun.w, 30000.0);
  c /= 1.0 + c;
  return mix(1.055 * pow(c, vec3(1.0 / 2.4)) - 0.055, c * 12.92, vec3(lessThan(c, vec3(0.0031308))));
}`;

const FRAGMENT = `
flat in mediump vec4 v_color;
#if SHADE == LIT
in highp vec3 v_place;
in mediump float v_height;
flat in mediump float v_flicker;
#endif
#ifdef SPRITE
flat in highp float v_life;
#endif
#ifdef NEEDS_VIEW
in highp vec3 v_view;
#endif
#if SHADE == LIQUID
in highp vec3 v_from;
flat in highp vec4 v_rot;
#endif
#ifdef NEEDS_NORMAL
in mediump vec3 v_normal;
#endif
#ifdef NEEDS_UV
in highp vec2 v_uv;
#if SHADE == WORN
in mediump vec3 v_light;
#endif
#endif
#if SHADE == WET
in highp vec3 v_skin;
flat in highp float v_clock;
#endif
#ifdef CUT
in highp float v_past;
#endif
#ifdef MADE
in highp vec4 v_made;
in mediump vec4 v_facing;
#endif
#ifdef TEXTURED
uniform mediump sampler2D u_texture;
#endif
#ifdef SURFACE
${SURFACE_IN}
#endif
out vec4 color;
${SKY}
#if SHADE == TEXT || SHADE == INLAY
// How far a pixel reaches in the distances of the letters' picture, from how its place there changes. The
// distances themselves are level along the middle of a stroke, so a stroke a pixel wide would come out
// sharp, just under the threshold, and gone.
float softness(highp vec2 uv) { return clamp((length(dFdx(uv)) + length(dFdy(uv))) * 26.0, 0.004, 0.36); }
#endif
/*SURFACE*/

#if SHADE == LIQUID
// What is seen from the surface along a direction.
vec3 around(vec3 dir, float rough) {
#ifdef TEXTURED
  // Turned back into the mesh's own space, which is the picture's.
  highp vec3 d = dir + 2.0 * cross(v_rot.xyz, cross(v_rot.xyz, dir) - v_rot.w * dir);
  if (m_params.w > 0.0) {
    // Where the ray meets a ball around the place the picture was taken from.
    highp vec3 p = v_from;
    highp float b = dot(p, d);
    d = normalize(p + d * (sqrt(max(b * b - dot(p, p) + m_params.w * m_params.w, 0.0)) - b));
  }
  // The turn of the direction picks the mip level: the folds would throw off the texture unit's own.
  float turn = max(length(dFdx(d)), length(dFdy(d))) * float(textureSize(u_texture, 0).x) * 0.5;
  highp vec2 o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x < 0.0 ? -1.0 : 1.0, o.y < 0.0 ? -1.0 : 1.0);
  vec3 c = textureLod(u_texture, o * 0.5 + 0.5, max(log2(max(turn, 1.0)), rough * 6.0 - 0.6)).rgb;
  return c * m_emissive.w / (1.0 - min(c, 0.98));
#else
  return sky(dir.y, rough);
#endif
}
#endif

#if SHADE == LIT || SHADE == LIQUID || SHADE == WET
// One sun with GGX, sky light by direction, and the sky's own reflection. Everything stays inside
// mediump: roughness is at least 0.1, and 1 - NdotH^2 comes from a cross product because the plain
// subtraction loses the highlight to rounding.
vec3 lit(vec3 base, vec3 n, vec3 v) {
  float rough = m_info.w;
#if SHADE == LIQUID
  float metal = 0.0;
#else
  float metal = m_emissive.w;
#endif
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 diffuse = base * (1.0 - metal);
  float nv = clamp(dot(n, v), 0.0, 1.0);

  // Widen the highlight where the normal turns quickly inside a pixel, or it shimmers in a headset.
  vec3 dx = dFdx(n), dy = dFdy(n);
  float a = rough * rough;
  a = sqrt(min(a * a + min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18), 1.0));

  vec3 l = e_sun.xyz;
  vec3 h = normalize(l + v);
  float nl = max(dot(n, l), 0.0);
  float nh = max(dot(n, h), 0.0);
  float lh = max(dot(l, h), 0.0);
  vec3 nxh = cross(n, h);
  float d = a / (dot(nxh, nxh) + nh * nh * a * a);
  float spec = min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
#if SHADE == LIQUID && defined(TEXTURED)
  // The picture has the lamps in it.
  spec = 0.0;
#endif
  vec3 c = (diffuse + f0 * spec) * e_sun_color.rgb * nl;

  c += diffuse * mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);

  // Karis's fit of the environment BRDF.
  float ry = 2.0 * dot(n, v) * n.y - v.y;
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float k = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
#if SHADE == LIQUID
  vec3 mirror = around(reflect(-v, n), rough);
#else
  vec3 mirror = mix(sky(ry, rough), mix(e_below.rgb, e_above.rgb, ry * 0.5 + 0.5), rough * rough);
#endif
  return c + mirror * (f0 * (r.z - 1.04 * k) + (r.w + 1.04 * k));
}
#endif

#ifdef MADE
float hash(highp vec3 p) {
  highp vec3 q = fract(p * 0.1031);
  q += dot(q, q.zyx + 31.32);
  return float(fract((q.x + q.y) * q.z));
}
// Smooth noise from 0 to 1, one bump to a unit.
float noise(highp vec3 p) {
  highp vec3 i = floor(p);
  vec3 t = vec3(p - i);
  vec3 f = t * t * (3.0 - 2.0 * t);
  return mix(
    mix(mix(hash(i), hash(i + vec3(1, 0, 0)), f.x), mix(hash(i + vec3(0, 1, 0)), hash(i + vec3(1, 1, 0)), f.x), f.y),
    mix(mix(hash(i + vec3(0, 0, 1)), hash(i + vec3(1, 0, 1)), f.x), mix(hash(i + vec3(0, 1, 1)), hash(i + vec3(1, 1, 1)), f.x), f.y), f.z);
}
// How much of the second colour there is, how high the surface stands, how much rougher it is, and how
// bright this brick, board or tile is among the others. p is in units of the pattern, along its grain.
vec4 pattern(highp vec3 p, highp vec2 uv, highp float px) {
  vec4 o = vec4(0.0, 0.0, 0.0, 1.0);
  // What is smaller than a pixel would only sparkle.
  float near = float(1.0 - smoothstep(0.25, 0.7, px));
#if PATTERN == 1
    float a = noise(vec3((p.x + p.z) * 60.0, p.y * 0.6, (p.x - p.z) * 60.0));
    o = vec4(a * 0.6 * float(1.0 - smoothstep(0.01, 0.04, px)), 0.0, (a - 0.5) * 0.25, 1.0);
#elif PATTERN == 2
    highp vec3 q = vec3(p.x, p.y * 0.12, p.z);
    highp float d = length(q.xz + vec2(0.31, 0.17)) * 5.0 + float(noise(q * 2.3)) * 2.6;
    float ring = float(fract(d));
    float fibre = noise(vec3(p.x * 34.0, p.y * 1.3, p.z * 34.0));
    float fine = float(1.0 - smoothstep(0.02, 0.05, px));
    o = vec4(ring * ring * (1.0 - smoothstep(0.86, 1.0, ring)) * 0.85 + (fibre - 0.4) * 0.5 * fine, -fibre * 0.02 * fine, 0.08 * ring, 1.0);
#elif PATTERN == 3
    float a = noise(p * 2.1);
    float b = noise(p * 6.3 + 3.7);
    float c = noise(p * 19.0);
    float far = float(1.0 - smoothstep(0.03, 0.08, px));
    o = vec4(clamp(a * 0.7 + b * 0.5 + (c - 0.5) * 0.4 * far - 0.25, 0.0, 1.0), (b * 0.05 + c * 0.025 * far) * near, 0.0, 1.0);
#elif PATTERN == 4
    highp float warp = float(noise(p * 1.7)) * 2.2;
    float a = 1.0 - abs(2.0 * noise(p * 1.3 + warp) - 1.0);
    float b = 1.0 - abs(2.0 * noise(p * 3.9 - warp) - 1.0);
    o = vec4(clamp(pow(a, 9.0) + pow(b, 12.0) * 0.45 + 0.12 * a, 0.0, 1.0), 0.0, 0.0, 1.0);
#elif PATTERN == 5
    highp vec2 q = vec2(uv.x, uv.y * 2.9);
    highp float row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    highp vec2 e = 0.5 - abs(fract(q) - 0.5);
    float joint = float(1.0 - smoothstep(0.018, 0.04 + px, min(e.x, e.y * 0.36)));
    float one = hash(vec3(floor(q.x), row, 3.0));
    float grit = noise(p * 26.0) * near;
    o = vec4(joint * (1.0 - smoothstep(0.3, 0.9, float(px))), (1.0 - joint) * 0.05 + grit * 0.012, 0.0, 0.7 + 0.5 * one + 0.12 * grit);
#elif PATTERN == 6
    highp vec2 q = vec2(uv.x, uv.y * 1.35);
    highp float row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    highp vec2 f = fract(q);
    // Each hangs over the one below, with a round lower edge.
    highp float low = 0.24 * (1.0 - sqrt(max(1.0 - 4.0 * (f.x - 0.5) * (f.x - 0.5), 0.0)));
    float edge = float(smoothstep(low, low + 0.1 + px, f.y));
    float gap = float(smoothstep(0.0, 0.05 + px, 0.5 - abs(f.x - 0.5)));
    float one = hash(vec3(floor(q.x), row, 7.0));
    o = vec4((1.0 - edge * gap) * near, (edge * gap * (1.0 - float(f.y) * 0.6)) * 0.09 * near, 0.0, 0.72 + 0.45 * one - 0.18 * float(f.y) * near);
#elif PATTERN == 7
    highp float board = floor(uv.x);
    highp float f = fract(uv.x);
    float one = hash(vec3(board, 5.0, 2.0));
    highp float run = uv.y * 0.14 + float(one) * 7.0;
    float joint = float(1.0 - smoothstep(0.012, 0.03 + px, min(0.5 - abs(f - 0.5), (0.5 - abs(fract(run) - 0.5)) * 7.0)));
    float fibre = noise(vec3(uv.x * 16.0, uv.y * 0.9 + float(one) * 40.0, 1.0)) * near;
    o = vec4(clamp(joint + (fibre - 0.45) * 0.6, 0.0, 1.0), (1.0 - joint) * 0.04 - fibre * 0.008, 0.0, 0.75 + 0.4 * hash(vec3(board, floor(run), 9.0)));
#elif PATTERN == 8
    float a = smoothstep(0.0, 0.32, abs(2.0 * noise(p) - 1.0)) * smoothstep(0.0, 0.3, abs(2.0 * noise(p * 1.3 + 7.1) - 1.0));
    float big = noise(p * 0.06);
    o = vec4((1.0 - a) * 0.8 * near + 0.35 * big, a * 0.16 * near, (1.0 - a) * 0.2 * near, 1.0);
#elif PATTERN == 9
    highp vec2 q = uv * 3.14159;
    float a = float(abs(sin(q.x)) * abs(cos(q.y * 0.5)) + abs(sin(q.y)) * abs(cos(q.x * 0.5))) * 0.7;
    float big = noise(p * 0.05);
    o = vec4(((1.0 - a) * near + big * 0.5) * 0.8, a * 0.25 * near, 0.0, 1.0);
#elif PATTERN == 10
    highp vec2 q = vec2(uv.x, uv.y * 1.6);
    highp float row = floor(q.y);
    q.x += 0.5 * fract(row * 0.5) * 2.0;
    highp vec2 f = fract(q) - vec2(0.5, 0.0);
    float d = float(length(f * vec2(1.0, 0.62)));
    float rim = smoothstep(0.34, 0.52, d) * near;
    float one = hash(vec3(floor(q.x), row, 4.0));
    o = vec4(rim, (1.0 - d * 1.5) * 0.22 * near, rim * 0.3, 0.8 + 0.35 * one);
#elif PATTERN == 11
    float a = noise(vec3(p.x * 2.2, p.y * 0.28, p.z * 2.2));
    float b = noise(vec3(p.x * 0.5, p.y * 0.12, p.z * 0.5));
    o = vec4(clamp(1.35 - a * 1.6 * near - b * 0.5, 0.0, 1.0), a * 0.3 * near, 0.0, 0.8 + 0.4 * b);
#elif PATTERN == 12
    float a = noise(p * 1.1) * 0.6 + noise(p * 4.3 + 2.0) * 0.3 + noise(p * 17.0) * 0.18;
    float bare = smoothstep(0.5, 0.64, a);
    o = vec4(bare, bare * -0.01, bare * 0.4, 0.85 + 0.3 * a);
#elif PATTERN == 13
    highp vec2 q = uv * 2.0;
    highp float over = floor(fract((floor(q.x) + floor(q.y)) * 0.25) * 2.0);
    highp vec2 f = fract(q);
    float a = float(mix(sin(f.x * 3.14159), sin(f.y * 3.14159), over));
    o = vec4(a * near * float(0.3 + 0.7 * over), 0.0, 0.0, 1.0);
#elif PATTERN == 14
    highp vec2 e = 0.5 - abs(fract(uv) - 0.5);
    float joint = float(1.0 - smoothstep(0.012, 0.03 + px, min(e.x, e.y)));
    float one = hash(vec3(floor(uv), 1.0));
    o = vec4(joint * near, (1.0 - joint) * 0.03 * near, joint * 0.5, 0.88 + 0.2 * one);
#elif PATTERN == 15
    highp vec2 q = abs(fract(vec2(uv.x + uv.y, uv.x - uv.y)) - 0.5);
    float wire = float(smoothstep(0.32 - px, 0.4 + px, max(q.x, q.y)));
    o = vec4(mix(0.35, wire, near), wire * 0.2 * near, 0.0, mix(0.3, 1.0, mix(0.5, wire, near)));
#endif
  return o;
}
// What a smooth surface mirrors: the sky, a darker world under it, and one long soft light overhead,
// which draws the highlights that show how a surface bends.
vec3 around(vec3 r, float rough) {
  float soft = 0.12 + rough;
  vec3 up = sky(r.y, rough);
  float dusk = 1.0 - 0.45 * (1.0 - rough) * smoothstep(0.05, -0.12, r.y) * smoothstep(-0.9, -0.1, r.y);
  float y = max(r.y, 0.04);
  float strip = smoothstep(0.42 + soft, 0.42 - soft, abs(r.x + 0.35 * y) / y) * smoothstep(1.5 + soft, 1.5 - soft, abs(r.z) / y) * smoothstep(0.1, 0.4, r.y);
  return up * dusk + e_above.rgb * strip * 2.2 / (1.0 + 5.0 * rough);
}
float glint(vec3 n, vec3 h, float lh, float a) {
  vec3 nxh = cross(n, h);
  float nh = max(dot(n, h), 0.0);
  float d = a / (dot(nxh, nxh) + nh * nh * a * a);
  return min(d * d / (max(lh * lh, 0.1) * (a * 4.0 + 2.0)), 100.0);
}
vec3 made_lit(vec3 base, vec3 n, vec3 flat_n, vec3 v, float rough, float metal, float coat, float open) {
  vec3 f0 = mix(vec3(0.04), base, metal);
  vec3 diffuse = base * (1.0 - metal);
  float nv = clamp(dot(n, v), 0.0, 1.0);
  highp vec3 dx = dFdx(vec3(n));
  highp vec3 dy = dFdy(vec3(n));
  float turning = float(min(0.5 * (dot(dx, dx) + dot(dy, dy)), 0.18));
  float a = sqrt(min(rough * rough * rough * rough + turning, 1.0));
  vec3 l = e_sun.xyz;
  vec3 h = normalize(l + v);
  float lh = max(dot(l, h), 0.0);
  // Deep inside, the sun has no way in either.
  float sun = smoothstep(0.08, 0.5, open);
  vec3 c = (diffuse + f0 * glint(n, h, lh, a)) * e_sun_color.rgb * max(dot(n, l), 0.0) * sun;
  // Light goes round between bright surfaces, so they darken less.
  vec3 reach = vec3(open) / (1.0 - (1.0 - open) * diffuse * 0.8);
  c += diffuse * mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5) * reach;
  float shine = clamp(pow(nv + open, exp2(-14.0 * rough - 1.0)) - 1.0 + open, 0.0, 1.0);
  vec3 m = 2.0 * dot(n, v) * n - v;
  vec4 r = rough * vec4(-1.0, -0.0275, -0.572, 0.022) + vec4(1.0, 0.0425, 1.04, -0.04);
  float k = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  vec3 mirror = mix(around(m, rough), mix(e_below.rgb, e_above.rgb, m.y * 0.5 + 0.5), rough * rough);
  c += mirror * (f0 * (r.z - 1.04 * k) + (r.w + 1.04 * k)) * shine;
  if (coat > 0.0) {
    float cv = clamp(dot(flat_n, v), 0.0, 1.0);
    float e = 1.0 - cv;
    float f = coat * (0.04 + 0.96 * e * e * e * e * e);
    vec3 q = 2.0 * dot(flat_n, v) * flat_n - v;
    c = c * (1.0 - f) + around(q, 0.06) * f * clamp(cv + open * 2.0 - 1.0, 0.0, 1.0)
      + e_sun_color.rgb * glint(flat_n, h, lh, sqrt(0.0004 + turning)) * 0.04 * coat * max(dot(flat_n, l), 0.0) * sun;
  }
  return c;
}
#endif

#if SHADE == WET
// A smooth, endless relief: which way it rises, and in w how high it is, from about -1.5 to 1.5.
highp vec4 relief(highp vec3 p) {
  p += 0.7 * sin(p.yzx * 0.77 + 1.3);
  highp vec3 s = sin(p), c = cos(p);
  return vec4(c * c.yzx - s * s.zxy, dot(s, c.yzx));
}
#endif

#ifdef GORE
${GORE_FRAGMENT}
#endif

#ifdef SPRITE
// Fire, smoke and blood on one quad each, drawn from a single noise tile.
// v_life holds a whole seed plus how much of its life has passed, 0 to 1.
vec4 sprite(vec3 tint, float alpha) {
  float kind = m_params.w;
  // A fire whose age is past a half holds still, for reduced motion.
  highp float t = kind == 1.0 && fract(v_life) > 0.5 ? 0.0 : e_lamp_color.w;
  highp float seed = floor(v_life) * 0.1731;
  float age = float(fract(v_life));
  vec2 p = vec2(v_uv * 2.0 - 1.0);
  float r = length(p);
  if (kind == 1.0) {
    // Two layers of cloud climb at different speeds and bend the outline.
    float y = float(v_uv.y);
    float n = texture(u_texture, vec2(v_uv.x * 0.34 + seed, v_uv.y * 0.3 - t * 0.41)).r * 0.62
      + texture(u_texture, vec2(v_uv.x * 0.8 - seed, v_uv.y * 0.55 - t * 0.83)).r * 0.38;
    float x = p.x + (n - 0.5) * 1.5 * y;
    float wide = 0.78 * (1.0 - y * y) * smoothstep(-0.12, 0.2, y) + 0.05;
    float f = 1.0 - abs(x) / wide - y * 0.42 + (n - 0.5) * (0.5 + 1.9 * y);
    float body = smoothstep(0.0, 0.34, f) * smoothstep(0.0, 0.05, y) * (1.0 - smoothstep(0.75, 1.0, y));
    float heart = smoothstep(0.42, 1.0, f) * (1.0 - 0.7 * y);
    vec3 c = tint * (0.3 + 0.75 * f) + (tint * 0.55 + vec3(0.5, 0.26, 0.09)) * heart * heart * 1.25;
    return vec4(c, body * alpha);
  }
  if (kind == 2.0) {
    float n = texture(u_texture, p / max(r, 0.02) * 0.19 + seed).r;
    float tongue = 0.16 + 1.05 * n * n * n * 2.1;
    float f = max(0.0, 1.0 - r / min(tongue, 1.0));
    float heart = max(0.0, 1.0 - r * 3.4);
    return vec4(tint * f * 1.5 + mix(tint, vec3(1.0, 0.7, 0.4), 0.6) * (heart * 1.5 + f * f * 0.5), min(1.0, f * 2.0 + heart) * alpha);
  }
  if (kind == 3.0) {
    // A shaft of light. Slow dust drifts through it.
    float n = texture(u_texture, vec2(v_uv.x * 0.5 + t * 0.008, v_uv.y * 0.7 - t * 0.017)).r;
    float edge = 1.0 - p.x * p.x;
    float along = smoothstep(0.0, 0.42, float(v_uv.y)) * (1.0 - smoothstep(0.82, 1.0, float(v_uv.y)));
    return vec4(tint, edge * edge * along * (0.3 + 1.1 * n) * alpha);
  }
  float n = texture(u_texture, vec2(p) * (0.21 - 0.07 * age) + seed + vec2(0.0, -0.05 * age)).r;
  // Nothing may reach the edge of its square.
  float hem = 1.0 - smoothstep(0.66, 0.98, r);
  if (kind == 4.0) {
    float f = 1.02 - r + (n - 0.5) * 1.25 - age * 1.05;
    float body = smoothstep(0.0, 0.3, f) * hem;
    float heat = clamp(f * 1.5 - age * 0.7, 0.0, 1.0);
    vec3 c = tint * (0.22 + 0.7 * heat) + vec3(0.62, 0.3, 0.1) * heat * heat * heat;
    return vec4(c, body * alpha * (1.0 - age));
  }
  if (kind == 5.0) {
    float f = 0.95 - r + (n - 0.5) * 1.15 - age * 0.55;
    float body = smoothstep(0.0, 0.55, f) * hem * smoothstep(0.0, 0.16, age);
    return vec4(tint * (0.45 + 1.1 * n) * (1.0 + 0.4 * p.y), body * (1.0 - age) * alpha);
  }
  // Blood that landed: a ragged pool with fingers and a wet lip.
  float cells = texture(u_texture, vec2(p) * 0.33 + seed).g;
  float f = 0.62 - r + (cells - 0.5) * 1.05;
  float lip = smoothstep(0.0, 0.07, f) * (1.0 - smoothstep(0.07, 0.24, f));
  return vec4(tint * (0.45 + 0.4 * n) + (tint * 0.9 + vec3(0.012, 0.004, 0.004)) * lip, smoothstep(0.0, 0.05, f) * alpha * (1.0 - smoothstep(0.6, 1.0, age)));
}
#endif

#if SHADE == TEXT
// How much of a pixel a letter covers. Four samples keep the smallest text whole, as it is at the edges
// of a headset's view, where pixels are large.
float letter(highp vec2 uv) {
  highp vec2 dx = dFdx(uv), dy = dFdy(uv);
  float w = softness(uv);
  highp vec2 a = 0.125 * dx + 0.375 * dy, b = 0.375 * dx - 0.125 * dy;
  vec4 edge = vec4(
    texture(u_texture, uv + a, -1.0).r, texture(u_texture, uv - a, -1.0).r,
    texture(u_texture, uv + b, -1.0).r, texture(u_texture, uv - b, -1.0).r);
  return dot(smoothstep(0.5 - 1.2 * w, 0.5 + 0.8 * w, edge), vec4(0.25));
}
#endif

void main() {
  vec3 c = v_color.rgb;
  float alpha = v_color.a;
#ifdef NEEDS_VIEW
  highp float dist = length(v_view);
  vec3 v = v_view / dist;
#endif
#ifdef NEEDS_NORMAL
  vec3 n = normalize(v_normal);
#ifdef TWO_SIDED
  n = gl_FrontFacing ? n : -n;
#endif
#endif

#if SHADE == WORN
  c = worn(c, v_light, v_uv, v_local, v_world, n, v);
#elif SHADE == STONE
#ifdef TEXTURED
  c = stone(c, unfold_light(texture(u_texture, v_uv).rgb), n, v);
#else
  c = stone(c, mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5) + e_sun_color.rgb * max(dot(n, e_sun.xyz), 0.0), n, v);
#endif
#elif SHADE == WATER
  vec4 wet = water(v);
  c = wet.rgb;
  alpha *= wet.a;
#elif SHADE == BEAM
  c *= beam(dist);
#elif SHADE == THIN
  c = thin(c, n, v);
#elif SHADE == INLAY
  vec4 metal = inlay(c, n, v);
  c = metal.rgb;
  alpha *= metal.a;
#elif SHADE == TEXT
  alpha *= letter(v_uv);
  c += m_emissive.rgb;
#elif SHADE == GRID
  // Thin lines are drawn one pixel wide and dimmed instead, and once cells shrink below a pixel the
  // grid settles to its average, so nothing crawls in the distance.
  highp vec2 px = vec2(length(vec2(dFdx(v_uv.x), dFdy(v_uv.x))), length(vec2(dFdx(v_uv.y), dFdy(v_uv.y))));
  highp vec2 want = vec2(m_params.y / m_params.x);
  highp vec2 wide = clamp(want, px, vec2(0.5));
  highp vec2 at = 1.0 - abs(fract(v_uv) * 2.0 - 1.0);
  highp vec2 line = 1.0 - smoothstep(wide - 1.5 * px, wide + 1.5 * px, at);
  line *= clamp(want / wide, 0.0, 1.0);
  line = mix(line, want, clamp(px * 2.0 - 1.0, 0.0, 1.0));
  alpha *= mix(line.x, 1.0, line.y) * (1.0 - smoothstep(m_params.z, m_params.w, dist));
  c += m_emissive.rgb;
#elif defined(SPRITE)
  vec4 cloth = sprite(c, alpha);
  c = cloth.rgb;
  alpha = cloth.a;
#elif SHADE == LIQUID
  vec3 left = pow(c, vec3(v_uv.x));
  float past = 1.0 - max(dot(n, v), 0.0);
  c = lit(m_emissive.rgb * (1.0 - left), n, v);
  // Light from behind bends a little on its way through.
  c += around(normalize(-v - 0.3 * n), 0.0) * left * (1.0 - past * past * past * past * past);
#else
#ifdef TEXTURED
  highp vec2 sampleAt = v_uv;
#if SHADE == LIT
  // World-scale masonry across the arches and piers, independent of mesh dimensions.
  if (m_params.x == 3.0) {
    vec3 weights = abs(n);
    sampleAt = (weights.y > 0.65 ? v_place.xz : weights.z > weights.x ? v_place.xy : v_place.zy) * 0.31;
  } else if (m_params.x == 4.0) {
    // Reflect the panorama in rippling liquid without a second scene render.
    highp float t = e_lamp_color.w;
    highp vec2 p = v_place.xz;
    vec2 flow = vec2(sin(p.x*4.3 + p.y*9.0 + t*1.3), cos(p.y*13.2 - t*1.5 + p.x*2.0));
    n = normalize(n + vec3(flow.x,0.0,flow.y)*0.041);
    vec3 ray = reflect(-v,n);
    sampleAt = vec2(0.5+atan(ray.x,-ray.z)*0.477465,clamp(0.66-ray.y*0.79,0.02,0.98));
  } else if (m_params.x == 7.0) {
    vec3 ray = reflect(-v,n);
    sampleAt = vec2(0.5+atan(ray.x,-ray.z)*0.477465,clamp(0.65-ray.y*0.71,0.04,0.96));
  } else if (m_params.x == 9.0) {
    highp float t = e_lamp_color.w;
    sampleAt = v_uv*vec2(0.7,0.42)+vec2(sin(t*0.4)*0.08,-t*0.045);
  }
#endif
  vec4 texel = texture(u_texture, sampleAt);
#if SHADE == LIT
  if (m_params.x != 9.0) c *= texel.rgb;
  if (m_params.y > 0.0) {
    // Chisel marks and engraving stand up from the surface. Their slope is how
    // the picture's brightness changes between pixels, so it fades with range.
    highp vec3 sx = dFdx(v_view), sy = dFdy(v_view);
    highp vec3 r1 = cross(sy, n), r2 = cross(n, sx);
    highp float det = dot(sx, r1);
    highp float rise = min(texel.g * 2.4, 1.0) * m_params.y * float(1.0 - smoothstep(3.0, 11.0, dist));
    highp vec3 slope = (dFdx(rise) * r1 + dFdy(rise) * r2) * sign(det);
    n = normalize(n + vec3(clamp(slope / max(abs(det), 1e-12), -0.7, 0.7)));
  }
#else
  c *= texel.rgb;
#endif
  alpha *= texel.a;
#endif
#ifdef CUT
  // Looking past the plane into a closed mesh, the first thing seen is its back, wherever the plane
  // went through it. Shaded as the plane itself, that is exactly the face of the cut.
  if (v_past > 0.0) discard;
  if (!gl_FrontFacing) {
    n = m_params.xyz;
    c = m_emissive.rgb;
  }
  c = lit(c, n, v);
#elif defined(MADE) && PATTERN == 16
  // The shadow under a model: nothing but how much light is missing.
  alpha *= 1.0 - v_made.w;
#elif defined(MADE)
  float rough = m_info.w;
  vec3 bumped = n;
#if PATTERN > 0
  // Along the grain is y from here on. Bricks and tiles lie level whichever way a part is longest.
  highp vec3 p = v_made.xyz;
  vec3 f = abs(v_facing.xyz);
#if PATTERN != 5 && PATTERN != 6 && PATTERN != 14 && PATTERN != 15
  if (v_facing.w > 1.5) { p = p.xzy; f = f.xzy; } else if (v_facing.w > 0.5) { p = p.yxz; f = f.yxz; }
#endif
  highp vec2 uv = f.y > max(f.x, f.z) ? (f.x > f.z ? p.zx : p.xz) : f.x > f.z ? p.zy : p.xy;
  highp vec3 across = fwidth(p) / m_params.z;
  vec4 o = pattern(p / m_params.z, uv / m_params.z, max(across.x, max(across.y, across.z)));
  c = mix(c, m_emissive.rgb * (v_color.rgb / max(m_color.rgb, vec3(0.001))), clamp(o.x, 0.0, 1.0) * m_params.w) * mix(1.0, o.w, m_params.w);
  rough = clamp(rough + o.z * m_params.w, 0.1, 1.0);
  // The slope of the relief, from how it changes between this pixel and the next.
  highp vec3 sx = dFdx(v_view), sy = dFdy(v_view);
  highp vec3 r1 = cross(sy, n), r2 = cross(n, sx);
  highp float det = dot(sx, r1);
  // A model that was made smaller keeps its pattern, whose relief shrinks with it.
  highp float shrunk = (length(sx) + length(sy)) / max(length(dFdx(p)) + length(dFdy(p)), 1e-9);
  highp float rise = o.y * m_params.z * m_params.w * shrunk;
  highp vec3 slope = (dFdx(rise) * r1 + dFdy(rise) * r2) * sign(det);
  highp float size = abs(det);
  bumped = normalize(n + vec3(clamp(slope / max(size, 1e-12), -1.2, 1.2)));
#endif
  c = made_lit(c, bumped, n, v, rough, m_emissive.w, m_params.x, v_made.w);
#ifdef BLEND
  // Glass shows more of what it mirrors, and less of what is behind, towards its edges.
  float rim = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  alpha = mix(alpha, 1.0, rim * rim * rim * 0.85);
#endif
#elif SHADE == LIT
  vec3 base = c;
  c = lit(c, n, v) + m_emissive.rgb;
  if (m_params.x > 0.0) {
    // An edge light from the horizon and the one moving light supplied by the world.
    float rim = 1.0 - clamp(dot(n,v),0.0,1.0);
    float edge = rim * rim * (0.65+0.35*n.y);
    // The hall is in shadow. A thin red rim separates the gilding from the masonry.
    float nearGun = 1.0 - smoothstep(0.7,2.0,dist);
    c *= mix(0.37,1.03,nearGun);
    // Catch the torchlight on the uprights and undersides of the mouldings.
    // Reflecting x gives both colonnades one shared pair of light equations.
    highp vec3 q = vec3(abs(v_place.x),v_place.y,v_place.z);
    highp vec3 fire = vec3(4.14,1.67,-5.15) - q;
    highp vec3 lantern = vec3(4.82,1.62,-8.25) - q;
    float flank = max(0.0,1.0-dot(fire,fire)*0.076)*v_flicker;
    float column = max(0.0,1.0-dot(lantern,lantern)*0.108);
    vec3 warmth = normalize(e_horizon.rgb+vec3(0.008,0.011,0.002));
    // Most of what is in view stands out of reach of both.
    if (flank+column > 0.0) {
      vec3 faceted = vec3(n.x*sign(v_place.x),n.y,n.z);
      c += (base+0.08)*warmth*(flank*flank*(0.14+max(0.0,dot(faceted,normalize(fire+0.001))))+
                   column*column*(0.13+max(0.0,dot(faceted,normalize(lantern+0.001))))) * 0.86;
    }
    // Cool lintels and a narrow warm horizontal strip reflected by polished iron.
    vec3 reflection = reflect(-v,n);
    float strip = max(0.0,1.0-abs(reflection.y-0.33)*9.0);
    float top = max(0.0,reflection.y);
    c += (vec3(0.13,0.14,0.18)*top*top + vec3(0.29,0.20,0.14)*strip*strip)
      * m_emissive.w * (0.38+base*0.62) * (1.0+nearGun);
    if (m_emissive.w > 0.5) {
      // Polished metal mirrors the hall: the open sky past the altar, a fire at
      // either hand and pale stone overhead. Dark gaps between them give it shape.
      float low = reflection.y-0.07;
      float sky_gate = smoothstep(0.3,0.86,-reflection.z)*smoothstep(-0.16,0.16,reflection.y)*(1.0-smoothstep(0.5,0.85,reflection.y));
      float fires = smoothstep(0.38,0.86,abs(reflection.x))*max(0.0,1.0-low*low*9.0)*v_flicker;
      float vault = smoothstep(0.55,0.98,reflection.y);
      vec3 seen = e_horizon.rgb*4.6*sky_gate + (warmth*0.75+vec3(0.5,0.27,0.1))*fires*fires*1.15 + vec3(0.42,0.44,0.52)*vault;
      c = c*0.8 + seen*(base*1.45+0.035)*(0.3+0.9*nearGun)*(0.75+0.25*edge);
      if (nearGun > 0.0) {
        // In the hand, a cold key light and one hard line of sky along each edge
        // tell blued steel from brass.
        float key = max(0.0,dot(n,vec3(-0.34,0.86,0.38)));
        float band = 1.0-smoothstep(0.0,0.055,abs(reflection.y-0.2-0.18*reflection.x));
        c += nearGun*(vec3(0.5,0.6,0.82)*key*key*(base*0.7+0.012)+vec3(0.75,0.72,0.7)*band*(base*0.9+0.02));
      }
    }
    vec3 bounce = e_horizon.rgb * (0.23+1.21*m_emissive.w);
    c += edge * bounce;
    highp vec3 delta = e_lamp.xyz-v_place;
    float falloff = max(0.0, 1.0 - dot(delta,delta)*e_lamp.w);
    if (falloff > 0.0) c += (base+0.03) * e_lamp_color.rgb * falloff * falloff * (0.34+max(0.0,dot(n,normalize(delta+0.00001))));
    if (m_params.x == 4.0) {
      c = c*0.15 + base*(0.14+0.72*rim);
      // The braziers stand in the basin. Ripples pull their light into streaks.
      vec3 ray = reflect(-v,n);
      highp vec2 aim = ray.xz/max(length(ray.xz),0.001);
      float lift = ray.y/max(length(ray.xz),0.001);
      vec3 fires = vec3(0.0);
      for (int i=0;i<4;i++) {
        highp vec2 post = vec2(i<2?4.14:5.11,i<2?-5.15:-10.22);
        if ((i&1)==1) post.x = -post.x;
        highp vec2 d = post-v_place.xz;
        highp float run = dot(d,aim);
        float miss = float(dot(d,d)-run*run);
        float high = float(run)*lift-1.9;
        fires += (run>0.0?1.0:0.0)/(1.0+miss*5.5)*max(0.0,1.0-high*high*0.33);
      }
      c += fires*(warmth+vec3(0.22,0.1,0.03))*0.2*v_flicker;
    } else if (m_params.x == 5.0) {
      // The core is a convex ruby. Its brightest color sits across from
      // the specular highlight, like light returning from the back facet.
      float depth = max(dot(n,v),0.0);
      float glow = clamp(0.41-0.59*n.y+0.35*n.x,0.0,1.0);
      float returned = 1.0-smoothstep(0.0,0.23,abs(depth-0.62));
      float spot = max(0.0,dot(n,normalize(v+vec3(-0.38,0.48,0.0))));
      float streak = smoothstep(0.82,0.97,n.y) * max(0.0,1.0-n.x*n.x);
      float core = 0.049+depth*(0.54+2.14*glow*glow)+1.37*glow*returned;
      // The shine keeps some of the stone's own colour, so a sapphire stays blue.
      c = base*core + mix(vec3(0.99,0.72,0.52),base+0.2,0.6)*(0.13*glow*returned+0.22*streak);
      c += vec3(1.0,0.87,0.77)*(0.13*pow(spot,15.0)+1.9*pow(spot,146.0));
      c += base*edge*0.65;
    } else if (m_params.x == 6.0) {
      float heat = smoothstep(-0.56,0.52,v_height);
      float centre = max(0.0,dot(n,v));
      c = base*(2.6-2.2*heat)*(0.25+1.8*centre*centre);
      c += mix(vec3(1.65,0.87,0.31),base*0.09,heat)*centre*centre*centre;
    } else if (m_params.x == 7.0) {
      float glint = 1.0-smoothstep(0.0,0.063,abs(reflection.x-reflection.y*0.62-0.44));
      c = dot(base,vec3(0.47,0.48,0.32))*v_color.rgb*1.6+
          v_color.rgb*(0.082+0.24*rim+0.19*glint);
      c += vec3(0.04,0.055,0.068)*strip;
    } else if (m_params.x == 8.0) {
      // Fresh blood: nearly black in the body, bright only where it is wet.
      float spot = max(0.0,dot(n,normalize(v+vec3(-0.3,0.75,0.1))));
      c = base*(0.13+0.5*max(0.0,n.y)+0.55*edge) + vec3(1.0,0.5,0.42)*(0.5*pow(spot,22.0)+0.16*strip*strip);
#ifdef TEXTURED
    } else if (m_params.x == 9.0) {
      // Distilled blood behind glass. Clots of light turn slowly inside it.
      float deep = max(dot(n,v),0.0);
      float spot = max(0.0,dot(n,normalize(v+vec3(-0.25,0.7,0.0))));
      c = base*(0.06+0.36*deep*deep+1.5*deep*texel.r*texel.r+0.55*texel.b*deep);
      c += (base*0.35+vec3(0.6,0.62,0.66))*((0.3+0.9*nearGun)*pow(spot,64.0)+0.05*smoothstep(0.82,0.98,n.y)+0.05*rim*rim);
#endif
    }
  }
#elif SHADE == WET
  highp vec3 across = fwidth(v_skin);
  // Bumps smaller than a pixel would only sparkle, so they flatten out first.
  float px = max(across.x, max(across.y, across.z));
  highp float flow = v_clock * m_params.w;
  highp vec4 big = relief(v_skin + vec3(0.0, flow, 0.3 * flow));
  highp vec4 small = relief(v_skin * 2.7 - vec3(0.4 * flow, 1.7 * flow, 0.0));
  vec3 rise = big.xyz / (1.0 + px * px) + small.xyz * 0.5 / (1.0 + 8.0 * px * px);
  n = normalize(n - m_params.x * (rise - n * dot(rise, n)));
  c = lit(c, n, v);
  if (m_params.z > 0.0) {
    float wide = m_params.z + 1.5 * px;
    float vein = 1.0 - smoothstep(0.0, wide, abs(big.w + 0.3 * small.w));
    float since = fract(v_clock - dist * 0.04);
    float swell = smoothstep(0.0, 0.15, since) * (1.0 - since) * (1.0 - since);
    c += m_emissive.rgb * vein * vein * (m_params.z / wide) * (0.35 + 1.5 * swell);
  }
#elif SHADE == FLESH
  c = flesh(n, v, v_uv, gl_FrontFacing);
#elif SHADE == TILE
  c = tiled(n, v, v_uv, dist);
#elif SHADE == SPLASH
  vec4 drop = splash(n, v, v_uv, dist);
  c = drop.rgb;
  alpha = drop.a;
#elif SHADE == STEEL
  c = steel(gl_FrontFacing ? n : -n, v, v_uv);
#elif SHADE == BLOOD
  c = blood(n, v);
#elif SHADE == GLOW
  float facing = clamp(dot(n, v), 0.001, 1.0);
  c *= (0.45 + m_params.x * pow(1.0 - facing, m_params.y)) * pow(facing, m_params.z);
#else
  c += m_emissive.rgb;
#if SHADE == UNLIT && defined(TEXTURED)
  // Undoes ahead what encode does, so that a picture of a screen keeps its own colours. The usual
  // exposure is written out here, so a painted sky still dims when the whole hall fades.
  c = mix(c, c / (max(1.0 - c, 0.015) * 1.04), m_params.x);
#endif
#endif
#endif

#ifndef BLEND
  alpha = 1.0;
#endif
#ifdef FOG
  float fog = smoothstep(0.0, 1.0, (dist - e_sun_color.w) * e_top.w);
#if SHADE == UNLIT && defined(TEXTURED)
  if (m_params.x == 1.0) fog = 0.0;
  if (m_params.y == 1.0) {
    // Fall continuously into the procedural sky beyond the panorama's top
    // and bottom. Avoid a vertical seam where the two long edges join.
    float border = min(fract(v_uv.x),1.0-fract(v_uv.x));
    float edge = smoothstep(0.0,0.042,border);
    float fade = smoothstep(0.0,0.145,v_uv.y)*(1.0-smoothstep(0.84,1.0,v_uv.y));
    c = mix(sky(-v.y,0.0),c,fade*edge);
  }
#endif
#ifdef DISSOLVE
  alpha *= 1.0 - fog;
#else
  c = mix(c, sky(max(-v.y, 0.0), 0.0), fog);
#endif
#endif
  // Premultiplied, so a display that ignores alpha and only adds light still dims what is faint.
  color = vec4(encode(c), 1.0);
#if defined(BLEND) || defined(DISSOLVE)
  color *= alpha;
#endif
}`;

const SKY_VERTEX = `
out highp vec3 v_ray;
void main() {
  vec2 p = vec2(gl_VertexID == 1 ? 3.0 : -1.0, gl_VertexID == 2 ? 3.0 : -1.0);
  v_ray = VIEW.ray.xyz + VIEW.ray_x.xyz * p.x + VIEW.ray_y.xyz * p.y;
  gl_Position = vec4(p, 1.0, 1.0);
}`;

const SKY_FRAGMENT = `
in highp vec3 v_ray;
out vec4 color;
${SKY}
void main() {
  // Half a step of noise hides the bands an 8-bit gradient would show.
  highp float noise = fract(52.9829189 * fract(dot(gl_FragCoord.xy, vec2(0.06711056, 0.00583715))));
  color = vec4(encode(sky(normalize(v_ray).y, 0.0)) + (noise - 0.5) / 255.0, 1.0);
}`;

/** Clears bits that would compile to the same program. */
export function normalizeKey(key) {
  const shade = shadeOf(key);
  if (shade === SHADE_SKY) return key & (KEY_SHADE | KEY_MULTIVIEW);
  if (shade !== abi.SHADE_LIT && shade !== abi.SHADE_THIN && shade !== abi.SHADE_WORN) key &= ~KEY_TWO_SIDED;
  if (shade !== abi.SHADE_LIT) key &= ~KEY_CUT;
  if (key & KEY_CUT) key &= ~KEY_TWO_SIDED;
  if (shade === abi.SHADE_TEXT || shade === abi.SHADE_INLAY) key |= KEY_TEXTURE | KEY_BLEND;
  if (shade === abi.SHADE_GRID) key = (key & ~(KEY_TEXTURE | KEY_FOG)) | KEY_BLEND;
  if (!(key & KEY_FOG)) key &= ~KEY_DISSOLVE;
  return key;
}

export function programSource(key) {
  const shade = shadeOf(key);
  const gore = shade >= abi.SHADE_FLESH && shade <= abi.SHADE_BLOOD;
  const on = (bit) => (key & bit) !== 0;
  const multiview = on(KEY_MULTIVIEW);
  const head = ['#version 300 es'];
  if (multiview) head.push('#extension GL_OVR_multiview2 : require');
  const made = on(KEY_MADE);
  const defines = [
    `#define WORN ${abi.SHADE_WORN}`,
    `#define UNLIT ${abi.SHADE_UNLIT}`, `#define LIT ${abi.SHADE_LIT}`, `#define GLOW ${abi.SHADE_GLOW}`,
    `#define TEXT ${abi.SHADE_TEXT}`, `#define GRID ${abi.SHADE_GRID}`, `#define SHADE ${shade}`,
    `#define STONE ${abi.SHADE_STONE}`, `#define WATER ${abi.SHADE_WATER}`, `#define BEAM ${abi.SHADE_BEAM}`,
    `#define LIQUID ${abi.SHADE_LIQUID}`, `#define THIN ${abi.SHADE_THIN}`, `#define INLAY ${abi.SHADE_INLAY}`, `#define WET ${abi.SHADE_WET}`,
    `#define FLESH ${abi.SHADE_FLESH}`, `#define TILE ${abi.SHADE_TILE}`, `#define SPLASH ${abi.SHADE_SPLASH}`,
    `#define STEEL ${abi.SHADE_STEEL}`, `#define BLOOD ${abi.SHADE_BLOOD}`,
  ];
  if (gore) defines.push('#define GORE');
  const surface = isSurface(abi, shade);
  if (surface) defines.push('#define SURFACE');
  const lit = surface || shade === abi.SHADE_LIT || shade === abi.SHADE_GLOW || shade === abi.SHADE_WET || shade === abi.SHADE_LIQUID || gore;
  if (lit) defines.push('#define NEEDS_NORMAL');
  if (lit || shade === abi.SHADE_GRID || on(KEY_FOG)) defines.push('#define NEEDS_VIEW');
  if (on(KEY_TEXTURE) || shade === abi.SHADE_WORN || shade === abi.SHADE_GRID || shade === abi.SHADE_BEAM || shade === abi.SHADE_LIQUID || gore) defines.push('#define NEEDS_UV');
  if (on(KEY_TEXTURE)) defines.push('#define TEXTURED');
  if (on(KEY_TEXTURE) && shade === abi.SHADE_GLOW) defines.push('#define SPRITE');
  if (on(KEY_TWO_SIDED)) defines.push('#define TWO_SIDED');
  if (on(KEY_TUBE)) defines.push('#define TUBE');
  if (on(KEY_FOG)) defines.push('#define FOG');
  if (on(KEY_BLEND)) defines.push('#define BLEND');
  if (on(KEY_DISSOLVE)) defines.push('#define DISSOLVE');
  if (on(KEY_MORPH)) defines.push('#define MORPH');
  if (on(KEY_CUT)) defines.push('#define CUT');
  if (on(KEY_ROUND)) defines.push('#define ROUND');
  if (made) defines.push('#define MADE', `#define PATTERN ${(key >> PATTERN_SHIFT) & PATTERNS}`);
  const top = [...head, ...defines].join('\n');
  const views = multiview
    ? 'layout(num_views=2) in;\n#define VIEW_COUNT 2\n#define VIEW u_views[gl_ViewID_OVR]'
    : '#define VIEW_COUNT 1\n#define VIEW u_views[0]';
  const sky = shade === SHADE_SKY;
  return {
    vertex: `${top}\nprecision highp float;\n${views}\n${VIEWS}\n${BLOCKS}\n${sky ? SKY_VERTEX : VERTEX}`,
    fragment: `${top}\nprecision mediump float;\n${BLOCKS}\n${sky ? SKY_FRAGMENT : FRAGMENT.replace('/*SURFACE*/', surfaceSource(abi, shade))}`,
  };
}
