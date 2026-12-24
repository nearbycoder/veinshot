// GLSL for the shades from 60 up: flesh that can be cut, glazed tile that floods, splashes, and a
// blade with blood on it. host/gpu/gore.js has the same formulas: change them together.

/** What each shade hands from the vertex to the fragment. `v_one` and `v_two` belong to the instance. */
export const GORE_VERTEX_OUT = `
out highp vec3 v_at;
flat out highp vec4 v_one;
flat out highp vec4 v_two;
flat out highp vec3 v_from;
flat out highp vec4 v_turn;`;

export const GORE_VERTEX_MAIN = `
#if SHADE == FLESH
  // The tint is a plane in the mesh's own space, and the param may hold a second one, see SHADE_FLESH.
  v_at = a_pos;
  v_one = i_tint * 2.0 - 1.0;
  if (i_tint.w > 0.999) v_one = vec4(0.0);
  highp float two = i_scale.w;
  v_two = vec4(0.0);
  if (two > 0.5) {
    highp vec3 b = vec3(mod(two, 256.0), mod(floor(two / 256.0), 256.0), floor(two / 65536.0)) / 127.5 - 1.0;
    vec3 n = vec3(b.xy, 1.0 - abs(b.x) - abs(b.y));
    if (n.z < 0.0) n.xy = (1.0 - abs(n.yx)) * vec2(n.x < 0.0 ? -1.0 : 1.0, n.y < 0.0 ? -1.0 : 1.0);
    v_two = vec4(normalize(n), b.z);
  }
  v_from = turn(vec4(-i_rot.xyz, i_rot.w), VIEW.eye.xyz - i_pos) / i_scale.xyz;
  v_normal = a_normal.xyz;
  v_color = m_color;
#elif SHADE == STEEL
  v_at = a_pos;
  v_one = vec4(i_scale.w);
  v_two = vec4(0.0);
  v_from = vec3(0.0);
#elif SHADE == BLOOD
  v_at = world;
  v_one = vec4(max(i_scale.x, i_scale.y));
  v_two = vec4(0.0);
  v_from = vec3(0.0);
  if (m_params.x > 0.5) {
    // A curve that leaves both ends the way the rope runs there, thinner in the middle, as a thread of
    // liquid is before it parts.
    highp float u = a_pos.z, r = 1.0 - u;
    highp vec4 bend = i_tint * 2.0 - 1.0;
    highp vec2 off = (bend.xy * u * r * r - bend.zw * u * u * r) * i_scale.z;
    highp vec2 slope = bend.xy * r * (1.0 - 3.0 * u) - bend.zw * u * (2.0 - 3.0 * u);
    highp float thick = mix(i_scale.x, i_scale.y, u) * (1.0 - 0.4 * u * r);
    world = i_pos + turn(i_rot, vec3(a_pos.xy * thick + off, u * i_scale.z));
    gl_Position = VIEW.viewproj * vec4(world, 1.0);
    v_view = VIEW.eye.xyz - world;
    v_normal = turn(i_rot, normalize(vec3(a_normal.xy, -dot(slope, a_normal.xy))));
  }
#else
  v_at = world;
  v_one = i_tint;
  v_two = vec4(i_scale);
  v_from = i_pos;
  v_color = m_color;
#endif
  v_turn = i_rot;`;

export const GORE_FRAGMENT = `
in highp vec3 v_at;
flat in highp vec4 v_one;
flat in highp vec4 v_two;
flat in highp vec3 v_from;
flat in highp vec4 v_turn;

precision highp float;

float gyr(vec3 p) { return dot(sin(p), cos(p.yzx)); }
vec3 gyr_rise(vec3 p) { return cos(p) * cos(p.yzx) - sin(p.zxy) * sin(p); }
float hash1(vec2 p) {
  vec3 q = fract(vec3(p.xyx) * 0.1031);
  q += dot(q, q.yzx + 33.33);
  return fract((q.x + q.y) * q.z);
}
float rod(vec3 p, vec3 a, vec3 b, float ra, float rb) {
  vec3 ab = b - a, ap = p - a;
  float h = clamp(dot(ap, ab) / dot(ab, ab), 0.0, 1.0);
  return length(ap - ab * h) - mix(ra, rb, h);
}
float egg(vec3 p, vec3 c, vec3 r) {
  vec3 n = (p - c) / r;
  float k = length(n);
  return k * (k - 1.0) / max(length(n / r), 0.0001);
}
float join(float a, float b, float k) {
  float h = max(k - abs(a - b), 0.0);
  return min(a, b) - h * h * 0.25 / k;
}
// The nearest and next nearest point of a jittered grid: cells of fat, air and marrow.
vec2 cells(vec3 p) {
  vec3 i = floor(p), f = p - i;
  vec2 d = vec2(9.0);
  for (int k = 0; k < 8; k++) {
    vec3 o = vec3(k & 1, (k >> 1) & 1, k >> 2);
    vec3 w = i + o;
    vec3 j = fract(sin(vec3(dot(w, vec3(12.71, 31.17, 7.47)), dot(w, vec3(26.95, 18.33, 24.61)), dot(w, vec3(11.35, 27.19, 12.46)))) * 437.585);
    vec3 e = o + 0.7 * j - 0.35 - f;
    float r = dot(e, e);
    d = r < d.x ? vec2(r, d.x) : vec2(d.x, min(d.y, r));
  }
  return sqrt(d);
}

#if SHADE == FLESH
// If q is inside a hollow, looks through it to the far wall. Says how deep that is.
float hollow(inout vec3 q, inout vec3 n, vec3 way, vec3 c, vec3 r) {
  vec3 o = (q - c) / r, d = way / r;
  float k = dot(o, o) - 1.0;
  if (k >= 0.0) return 0.0;
  float a = dot(d, d), b = dot(o, d);
  float t = (sqrt(b * b - a * k) - b) / a;
  q += way * t;
  n = -normalize((q - c) / (r * r));
  return t;
}

float folds(vec3 p) {
  vec3 q = p * 8.2 + 0.9 * sin(p.yzx * 5.0 + 0.7);
  return smoothstep(0.42, 0.0, abs(gyr(q)));
}

float brain(vec3 p) {
  float side = abs(p.z) - 0.21;
  float d = egg(vec3(p.xy, side), vec3(0.04, 0.12, 0.0), vec3(0.74, 0.50, 0.30));
  return join(d, egg(p, vec3(-0.46, -0.32, 0.0), vec3(0.30, 0.21, 0.34)), 0.05);
}

float gut(vec3 p, out vec2 cross_) {
  float row = clamp(floor((p.y + 0.72) / 0.36), 0.0, 3.0);
  float y = p.y + 0.54 - row * 0.36;
  float d = length(vec2(max(abs(p.x) - 0.46, 0.0), y));
  // Half rings join each row to the next, on alternate sides.
  float turn_ = clamp(floor((p.y + 0.54) / 0.36), 0.0, 2.0);
  float s = mod(turn_, 2.0) < 0.5 ? 1.0 : -1.0;
  vec2 e = vec2(p.x * s - 0.46, p.y + 0.36 - turn_ * 0.36);
  if (e.x > 0.0) d = abs(length(e) - 0.18);
  float z = p.z - 0.07 * sin(p.x * 4.0 + p.y * 3.0);
  cross_ = vec2(d, z);
  return length(cross_) - 0.17;
}

// What a cut shows: the colour at q, which moves to the far wall of a hollow, with its normal and in
// w how wet it is.
vec4 inside(int kind, inout vec3 q, inout vec3 n, vec3 way) {
  float fine = gyr(q * 31.0 + 2.0 * sin(q.zxy * 9.0));
  float grain = gyr(q * 67.0);
  vec3 blood = vec3(0.16, 0.002, 0.004);
  if (kind == 0) {
    float wall = join(rod(q, vec3(-0.05, 0.16, 0.0), vec3(0.28, -0.60, 0.08), 0.49, 0.17), rod(q, vec3(-0.32, 0.10, 0.10), vec3(0.08, -0.34, 0.16), 0.33, 0.22), 0.12);
    // Fibres run round the chambers.
    float fibre = gyr(vec3(q.xy * 13.0, q.z * 13.0) + 3.0 * wall) * 0.5 + 0.5 * gyr(q * vec3(24.0, 60.0, 24.0));
    vec3 c = mix(vec3(0.40, 0.022, 0.022), vec3(0.60, 0.075, 0.055), 0.5 + 0.32 * fibre);
    float fat = smoothstep(-0.075, -0.03, wall) * smoothstep(-0.35, 0.35, q.y + 0.12 * fine);
    c = mix(c, vec3(0.86, 0.56, 0.20), fat * 0.9);
    vec3 at = q;
    float deep = hollow(q, n, way, vec3(0.13, -0.16, -0.05), vec3(0.17, 0.35, 0.18));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(-0.27, -0.03, 0.13), vec3(0.15, 0.28, 0.16));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(-0.40, 0.42, 0.0), vec3(0.15, 0.13, 0.15));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(0.28, 0.46, -0.10), vec3(0.15, 0.12, 0.13));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(-0.02, 0.62, 0.0), vec3(0.085, 0.34, 0.085));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(-0.36, 0.76, 0.0), vec3(0.06, 0.24, 0.06));
    if (deep > 0.0) {
      // Cords and ridges in the lining, and blood lying in the bottom.
      vec3 rise = gyr_rise(q * vec3(26.0, 12.0, 26.0));
      n = normalize(n - 0.55 * (rise - n * dot(rise, n)));
      float ridge = smoothstep(-0.4, 0.9, gyr(q * vec3(26.0, 12.0, 26.0)));
      c = mix(vec3(0.17, 0.004, 0.008), vec3(0.56, 0.085, 0.065), ridge);
      c *= 1.0 / (1.0 + 2.2 * deep);
      return vec4(c, 1.0);
    }
    // The pale lining, just before the edge of each chamber.
    float lip = min(egg(at, vec3(0.13, -0.16, -0.05), vec3(0.17, 0.35, 0.18)), egg(at, vec3(-0.27, -0.03, 0.13), vec3(0.15, 0.28, 0.16)));
    c = mix(c, vec3(0.80, 0.34, 0.25), smoothstep(0.045, 0.0, lip) * 0.75);
    return vec4(c, 0.8);
  }
  if (kind == 1) {
    float d = brain(q) + 0.085 * folds(q);
    float grey = smoothstep(-0.115, -0.085, d + 0.012 * fine);
    vec3 c = mix(vec3(0.95, 0.76, 0.60), vec3(0.60, 0.27, 0.26), grey);
    // The tree in the cerebellum.
    float low = egg(q, vec3(-0.46, -0.32, 0.0), vec3(0.30, 0.21, 0.34));
    if (low < 0.02) c = mix(c, vec3(0.66, 0.30, 0.27), smoothstep(0.0, 0.5, sin(atan(q.y + 0.30, q.x + 0.22) * 22.0 + 6.0 * sin(length(q.xy + vec2(0.22, 0.30)) * 20.0))));
    float core = min(egg(q, vec3(0.10, 0.02, 0.13), vec3(0.17, 0.10, 0.08)), egg(q, vec3(0.10, 0.02, -0.13), vec3(0.17, 0.10, 0.08)));
    c = mix(c, vec3(0.70, 0.40, 0.33), smoothstep(0.02, -0.01, core));
    float deep = hollow(q, n, way, vec3(0.02, 0.18, 0.0), vec3(0.32, 0.075, 0.085));
    if (deep > 0.0) return vec4(vec3(0.34, 0.035, 0.035) / (1.0 + 5.0 * deep), 1.0);
    // Points where small vessels were cut through.
    vec2 k = cells(q * 11.0);
    c = mix(c, vec3(0.42, 0.01, 0.012), smoothstep(0.17, 0.11, k.x));
    return vec4(c, 0.65);
  }
  if (kind == 2) {
    vec3 m = vec3(abs(q.x), q.yz);
    vec2 k = cells(q * 17.0);
    vec3 c = mix(vec3(0.86, 0.36, 0.34), vec3(0.48, 0.055, 0.07), smoothstep(0.42, 0.10, k.x));
    c = mix(c, vec3(0.95, 0.60, 0.54), smoothstep(0.12, 0.0, k.y - k.x) * 0.6);
    // The airway divides on its way down, a tube with a pale ring.
    float air = min(rod(m, vec3(0.0, 0.40, 0.0), vec3(0.36, 0.08, 0.0), 0.062, 0.05), rod(m, vec3(0.36, 0.08, 0.0), vec3(0.52, -0.44, 0.02), 0.05, 0.022));
    air = min(air, min(rod(m, vec3(0.38, 0.04, 0.0), vec3(0.62, -0.06, 0.12), 0.036, 0.016), rod(m, vec3(0.30, 0.12, 0.0), vec3(0.42, 0.42, -0.04), 0.036, 0.016)));
    air = min(air, rod(q, vec3(0.0, 1.0, 0.0), vec3(0.0, 0.38, 0.0), 0.062, 0.062));
    c = mix(c, vec3(0.96, 0.80, 0.68), smoothstep(0.042, 0.022, air));
    if (air < 0.0) return vec4(vec3(0.11, 0.006, 0.010), 1.0);
    float vein = abs(gyr(q * 6.0 + 1.7));
    c = mix(c, vec3(0.30, 0.012, 0.03), smoothstep(0.075, 0.03, vein) * 0.8);
    return vec4(c, 0.6);
  }
  if (kind == 3) {
    vec3 c = mix(vec3(0.27, 0.026, 0.018), vec3(0.41, 0.060, 0.034), 0.5 + 0.3 * fine);
    vec2 k = cells(q * 23.0);
    c *= 0.80 + 0.35 * smoothstep(0.02, 0.16, k.y - k.x);
    // Vessels, open where the blade went through them.
    float pipe = min(rod(q, vec3(-0.10, -0.10, 0.05), vec3(-0.52, 0.18, 0.0), 0.075, 0.035), rod(q, vec3(-0.10, -0.10, 0.05), vec3(0.52, 0.16, 0.0), 0.075, 0.03));
    pipe = min(pipe, min(rod(q, vec3(-0.30, 0.03, 0.03), vec3(-0.40, -0.24, 0.10), 0.05, 0.025), rod(q, vec3(0.16, 0.02, 0.03), vec3(0.22, 0.28, -0.06), 0.045, 0.02)));
    c = mix(c, vec3(0.72, 0.36, 0.24), smoothstep(0.035, 0.015, pipe));
    if (pipe < 0.0) return vec4(blood * 0.7, 1.0);
    float gall = rod(q, vec3(-0.06, -0.24, 0.22), vec3(-0.12, -0.46, 0.24), 0.075, 0.11);
    if (gall < 0.0) return vec4(mix(vec3(0.05, 0.13, 0.008), vec3(0.16, 0.30, 0.02), 0.5 + 0.4 * fine), 1.0);
    c = mix(c, vec3(0.36, 0.42, 0.10), smoothstep(0.03, 0.01, gall));
    return vec4(c, 0.9);
  }
  if (kind == 4) {
    // Cortex, then the pyramids round the pale pelvis.
    vec2 hub = q.xy - vec2(-0.02, 0.0);
    float a = atan(hub.x + 0.14, hub.y) * 1.0;
    float out_ = join(join(length(q - vec3(0.04, 0.40, 0.0)) - 0.41, length(q - vec3(0.04, -0.40, 0.0)) - 0.41, 0.1), length(q - vec3(0.17, 0.0, 0.0)) - 0.43, 0.2);
    vec3 c = mix(vec3(0.52, 0.085, 0.045), vec3(0.66, 0.16, 0.085), 0.5 + 0.35 * fine);
    float wedge = cos(a * 6.0);
    float in_ = smoothstep(-0.12, -0.16, out_);
    float pyramid = in_ * smoothstep(-0.15, 0.10, wedge) * smoothstep(-0.42, -0.35, -length(vec3(hub.x * 1.2, hub.y * 0.72, q.z)) + 0.0 - 0.06 + 0.02 * grain + 0.02);
    c = mix(c, mix(vec3(0.30, 0.014, 0.020), vec3(0.47, 0.055, 0.050), 0.5 + 0.5 * sin(a * 90.0)), pyramid);
    float pelvis = egg(q, vec3(-0.06, 0.0, 0.0), vec3(0.17, 0.30, 0.22)) + 0.04 * wedge;
    c = mix(c, vec3(0.93, 0.66, 0.30), smoothstep(0.03, 0.0, pelvis));
    float deep = hollow(q, n, way, vec3(-0.08, 0.0, 0.0), vec3(0.10, 0.19, 0.13));
    if (deep > 0.0) return vec4(vec3(0.62, 0.25, 0.11) / (1.0 + 6.0 * deep), 1.0);
    c = mix(c, vec3(0.80, 0.46, 0.26), smoothstep(-0.022, -0.012, out_));
    return vec4(c, 0.8);
  }
  if (kind == 5) {
    vec3 c = mix(vec3(0.80, 0.30, 0.24), vec3(0.93, 0.50, 0.40), 0.5 + 0.3 * fine);
    vec3 at = q;
    float deep = hollow(q, n, way, vec3(0.31, 0.12, 0.0), vec3(0.28, 0.58, 0.28));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(0.02, -0.41, 0.0), vec3(0.36, 0.19, 0.19));
    if (deep == 0.0) deep = hollow(q, n, way, vec3(-0.50, -0.38, 0.0), vec3(0.08, 0.20, 0.08));
    if (deep > 0.0) {
      // Long folds, and what is left of a meal.
      vec3 p = q * vec3(17.0, 4.0, 17.0) + 1.4 * sin(q.yzx * 7.0);
      vec3 rise = gyr_rise(p);
      n = normalize(n - 0.7 * (rise - n * dot(rise, n)));
      c = mix(vec3(0.40, 0.055, 0.040), vec3(0.93, 0.42, 0.27), smoothstep(-0.7, 0.8, gyr(p)));
      float soup = smoothstep(-0.18, -0.24, q.y + 0.02 * fine);
      c = mix(c, mix(vec3(0.42, 0.42, 0.03), vec3(0.62, 0.50, 0.08), smoothstep(-0.2, 0.6, gyr(q * 19.0))), soup);
      return vec4(c / (1.0 + 1.1 * deep), 1.0);
    }
    float lip = min(egg(at, vec3(0.31, 0.12, 0.0), vec3(0.28, 0.58, 0.28)), egg(at, vec3(0.02, -0.41, 0.0), vec3(0.36, 0.19, 0.19)));
    c = mix(c, vec3(0.62, 0.075, 0.06), smoothstep(0.05, 0.02, lip));
    return vec4(c, 0.8);
  }
  if (kind == 6) {
    float r = length(q);
    if (q.z < -0.60 || rod(q, vec3(0.0, 0.0, -0.5), vec3(0.12, -0.10, -1.0), 0.11, 0.11) < 0.0 && r > 0.60) {
      return vec4(mix(vec3(0.94, 0.72, 0.44), vec3(0.78, 0.30, 0.20), smoothstep(0.2, 0.7, fine)), 0.7);
    }
    vec3 c = vec3(0.90, 0.84, 0.78);
    c = mix(c, vec3(0.42, 0.030, 0.020), smoothstep(0.585, 0.565, r));
    c = mix(c, vec3(0.92, 0.38, 0.12), smoothstep(0.545, 0.525, r));
    // The jelly is clear: what shows is the back of the eye, with its vessels.
    float lens = egg(q, vec3(0.0, 0.0, 0.40), vec3(0.23, 0.23, 0.12));
    if (lens < 0.0) return vec4(mix(vec3(0.88, 0.80, 0.55), vec3(0.55, 0.42, 0.20), smoothstep(-0.05, 0.0, lens)), 1.0);
    if (r < 0.515) {
      vec3 e = q, m = n;
      float deep = hollow(e, m, way, vec3(0.0), vec3(0.515));
      float vein = abs(gyr(e * 9.0 + 1.5 * sin(e.zxy * 6.0)));
      vec3 back = mix(vec3(0.88, 0.25, 0.07), vec3(0.36, 0.008, 0.008), smoothstep(0.12, 0.03, vein));
      if (e.z > 0.30) back = vec3(0.055, 0.020, 0.012);
      n = normalize(mix(n, m, 0.35));
      return vec4(mix(back / (1.0 + 0.9 * deep), vec3(0.72, 0.62, 0.52), 0.20), 1.0);
    }
    return vec4(c, 0.8);
  }
  if (kind == 7) {
    vec2 x;
    float d = gut(q, x);
    float a = atan(x.y, x.x);
    float wavy = 0.014 * sin(a * 11.0 + q.x * 30.0) + 0.010 * sin(q.x * 57.0 + a * 5.0);
    vec3 c = mix(vec3(0.95, 0.50, 0.40), vec3(0.86, 0.26, 0.22), smoothstep(-0.02, -0.05, d));
    float open_ = smoothstep(-0.075, -0.090, d + wavy);
    c = mix(c, vec3(0.62, 0.075, 0.07), smoothstep(-0.050, -0.068, d + wavy));
    c = mix(c, vec3(0.13, 0.010, 0.008), open_);
    c = mix(c, vec3(0.34, 0.20, 0.035), open_ * smoothstep(-0.12, -0.14, d) * 0.7);
    return vec4(c, 0.9);
  }
  if (kind == 8) {
    float shaft = length(q.yz * vec2(1.0, 1.0));
    float tip = smoothstep(0.40, 0.58, abs(q.x));
    vec2 k = cells(q * 19.0);
    vec3 red = mix(vec3(0.44, 0.010, 0.014), vec3(0.72, 0.17, 0.10), smoothstep(0.1, 0.5, k.x));
    float edge = min(rod(q, vec3(-0.62, 0.0, 0.0), vec3(0.62, 0.0, 0.0), 0.125, 0.125), min(length(vec3(abs(q.x) - 0.70, abs(q.y) - 0.15, q.z)) - 0.21, 9.0));
    vec3 c = vec3(0.93, 0.84, 0.66) * (0.93 + 0.07 * fine);
    vec3 web = mix(vec3(0.50, 0.045, 0.035), vec3(0.95, 0.80, 0.60), smoothstep(0.16, 0.05, k.y - k.x));
    c = mix(c, mix(red, web, tip), smoothstep(-0.035, -0.052, edge));
    return vec4(c, 0.55);
  }
  if (kind == 9) {
    // Rings, as it grew.
    float r = length(q) + 0.012 * fine;
    vec3 c = mix(vec3(0.42, 0.17, 0.02), vec3(1.0, 0.66, 0.16), 0.5 + 0.5 * sin(r * 62.0));
    c = mix(c, vec3(1.0, 0.86, 0.50), smoothstep(0.2, 0.0, r));
    return vec4(c, 1.0);
  }
  if (kind >= 14) {
    // A limb: skin, a little fat, bundles of muscle, and the bones along the middle.
    float limb, bone;
    if (kind == 14) {
      limb = join(rod(q, vec3(-0.82, 0.02, 0.0), vec3(-0.12, -0.10, 0.0), 0.19, 0.135), rod(q, vec3(-0.12, -0.10, 0.0), vec3(0.46, 0.06, 0.0), 0.145, 0.085), 0.08);
      limb = join(limb, egg(q, vec3(0.60, 0.10, 0.0), vec3(0.18, 0.14, 0.075)), 0.08);
      bone = rod(q, vec3(-0.92, 0.02, 0.0), vec3(-0.14, -0.10, 0.0), 0.060, 0.056);
      bone = min(bone, min(rod(q, vec3(-0.10, -0.09, 0.050), vec3(0.46, 0.06, 0.036), 0.036, 0.030), rod(q, vec3(-0.10, -0.09, -0.050), vec3(0.46, 0.06, -0.036), 0.036, 0.030)));
    } else {
      limb = join(rod(q, vec3(-0.80, -0.06, 0.0), vec3(-0.02, 0.05, 0.0), 0.25, 0.150), rod(q, vec3(-0.02, 0.05, 0.0), vec3(0.68, -0.03, 0.0), 0.150, 0.085), 0.08);
      limb = join(limb, egg(q, vec3(0.22, -0.06, 0.0), vec3(0.28, 0.14, 0.14)), 0.10);
      limb = join(limb, rod(q, vec3(0.75, -0.07, 0.0), vec3(0.80, 0.32, 0.0), 0.095, 0.080), 0.08);
      bone = rod(q, vec3(-0.88, -0.05, 0.0), vec3(-0.04, 0.05, 0.0), 0.075, 0.075);
      bone = min(bone, min(rod(q, vec3(0.02, 0.06, 0.020), vec3(0.68, -0.02, 0.012), 0.058, 0.044), rod(q, vec3(0.04, 0.0, -0.075), vec3(0.68, -0.04, -0.045), 0.024, 0.022)));
      bone = min(bone, rod(q, vec3(0.75, -0.05, 0.0), vec3(0.80, 0.28, 0.0), 0.045, 0.035));
    }
    vec2 k = cells(q * vec3(3.0, 13.0, 13.0));
    vec3 c = mix(vec3(0.36, 0.018, 0.020), vec3(0.58, 0.070, 0.050), 0.5 + 0.3 * fine);
    c = mix(c, vec3(0.80, 0.40, 0.30), smoothstep(0.10, 0.02, k.y - k.x) * 0.6);
    c = mix(c, vec3(0.90, 0.62, 0.26), smoothstep(-0.040, -0.028, limb + 0.005 * fine));
    c = mix(c, m_color.rgb, smoothstep(-0.014, -0.008, limb));
    c = mix(c, vec3(0.30, 0.012, 0.016), smoothstep(0.022, 0.008, bone));
    c = mix(c, vec3(0.93, 0.84, 0.66), smoothstep(0.006, -0.002, bone));
    c = mix(c, mix(vec3(0.44, 0.010, 0.014), vec3(0.72, 0.17, 0.10), 0.5 + 0.4 * grain), smoothstep(-0.022, -0.030, bone));
    return vec4(c, 0.8);
  }
  // A bag: nothing but blood in it.
  return vec4(mix(vec3(0.24, 0.002, 0.004), vec3(0.46, 0.006, 0.010), 0.5 + 0.3 * fine), 1.0);
}

// The skin of each organ: its colour, how bumpy it is, and in w how wet.
vec4 outside(int kind, vec3 p, vec2 uv, inout vec3 n) {
  vec3 one = m_color.rgb, two = m_emissive.rgb;
  float broad = gyr(p * 4.3 + 1.1 * sin(p.zxy * 3.0));
  float fine = gyr(p * 23.0 + 1.6 * sin(p.yzx * 11.0));
  vec3 c = mix(one, two, uv.x) * (1.0 + 0.16 * broad + 0.07 * fine);
  vec3 rise = gyr_rise(p * 19.0) * 0.05 + gyr_rise(p * 7.0) * 0.05;
  float wet = 1.0;
  float vein = abs(gyr(p * 5.2 + 1.3 * sin(p.yzx * 4.0 + 2.0)));
  if (kind == 0) {
    // Fat gathers near the top and beside the vessels that run down over it.
    float muscle = 1.0 - uv.x;
    float fat = smoothstep(0.30, 0.10, vein) * smoothstep(-0.75, 0.25, p.y) * muscle;
    c = mix(c, vec3(0.90, 0.56, 0.20), fat * 0.80);
    c = mix(c, vec3(0.42, 0.004, 0.010), smoothstep(0.085, 0.045, vein) * muscle);
    c = mix(c, vec3(0.13, 0.05, 0.20), smoothstep(0.07, 0.04, abs(vein - 0.17)) * 0.7 * muscle);
    rise += gyr_rise(p * vec3(30.0, 9.0, 30.0)) * 0.05 * muscle;
  } else if (kind == 1) {
    float groove = folds(p);
    c = mix(c, vec3(0.42, 0.055, 0.075), groove * 0.85);
    c = mix(c, vec3(0.50, 0.012, 0.030), smoothstep(0.06, 0.02, vein) * (1.0 - groove) * 0.75);
  } else if (kind == 2) {
    vec2 k = cells(p * 8.0);
    c = mix(c, vec3(0.44, 0.13, 0.17), smoothstep(0.10, 0.0, k.y - k.x) * (1.0 - uv.x) * 0.55);
    c = mix(c, vec3(0.30, 0.10, 0.14), smoothstep(0.5, 1.2, broad) * (1.0 - uv.x) * 0.35);
    wet = 0.8;
  } else if (kind == 3) {
    c = mix(c, vec3(0.13, 0.012, 0.016), smoothstep(0.3, 1.3, broad) * 0.5 * (1.0 - uv.x));
    rise *= 0.6;
  } else if (kind == 4) {
    c = mix(c, vec3(0.24, 0.008, 0.012), smoothstep(0.06, 0.02, vein) * (1.0 - uv.x) * 0.6);
  } else if (kind == 5 || kind == 7) {
    c = mix(c, vec3(0.66, 0.020, 0.030), smoothstep(0.085, 0.03, vein) * 0.75);
    c = mix(c, vec3(0.32, 0.10, 0.30), smoothstep(0.05, 0.02, abs(vein - 0.24)) * 0.35);
    if (kind == 7) { rise.x += 0.22 * cos(p.x * 40.0); c *= 0.92 + 0.10 * sin(p.x * 40.0); }
    rise += gyr_rise(p * vec3(24.0, 6.0, 24.0)) * 0.05;
  } else if (kind == 6) {
    float r = length(p.xy);
    if (uv.x < 0.5) {
      float red = smoothstep(0.11, 0.03, abs(gyr(p * 10.0 + 1.8 * sin(p.yzx * 7.0)))) * smoothstep(0.42, -0.25, p.z);
      c = mix(c, vec3(0.74, 0.015, 0.020), red * 0.85);
      if (p.z > 0.0) {
        float ray = sin(atan(p.y, p.x) * 34.0 + 3.0 * sin(r * 40.0));
        vec3 iris = mix(vec3(0.02, 0.17, 0.30), vec3(0.16, 0.62, 0.66), 0.5 + 0.35 * ray + 0.5 * smoothstep(0.24, 0.12, r));
        c = mix(c, iris, smoothstep(0.275, 0.262, r));
        c = mix(c, vec3(0.004, 0.012, 0.018), smoothstep(0.030, 0.010, abs(r - 0.268)));
        c = mix(c, vec3(0.002), smoothstep(0.120, 0.108, r));
      }
      rise *= 0.12;
    }
    wet = 1.3;
  } else if (kind == 8) {
    c = mix(c, vec3(0.62, 0.20, 0.12), smoothstep(0.7, 1.4, fine + 0.6 * broad) * 0.6);
    c = mix(c, vec3(0.55, 0.05, 0.04), smoothstep(0.48, 0.62, abs(p.x)) * smoothstep(0.3, 1.2, broad + 0.4) * 0.5);
    wet = 0.55;
  } else if (kind == 9) {
    rise *= 0.4;
    c *= 1.0 + 0.5 * smoothstep(0.2, 1.0, fine);
  } else if (kind == 10) {
    // The label, with a drop on it.
    if (p.z > 0.0 && uv.x < 0.5) {
      vec2 e = abs(p.xy - vec2(0.0, 0.16));
      float card = max(e.x - 0.33, e.y - 0.27);
      float t = clamp((p.y + 0.03) / 0.38, 0.0, 1.0);
      float mark = abs(p.x) - 0.30 * sqrt(t) * (1.0 - t);
      c = mix(c, vec3(0.92, 0.88, 0.80), smoothstep(0.012, 0.0, card));
      c = mix(c, vec3(0.78, 0.010, 0.016), smoothstep(0.010, 0.0, mark));
    }
    rise *= 0.3;
  } else if (kind == 11) {
    rise *= 0.0;
    if (uv.x < 0.5) {
      // Acid, with bubbles going up in it, under a clear shine.
      vec2 k = cells(p * 9.0);
      c = mix(vec3(0.16, 0.72, 0.02), vec3(0.72, 1.6, 0.10), smoothstep(0.30, 0.12, k.x));
    }
    wet = 1.4;
  } else {
    rise *= 0.5;
    wet = 0.7;
  }
  n = normalize(n - (rise - n * dot(rise, n)));
  // Hollows between things hold less light.
  c *= mix(0.42, 1.0, uv.y);
  return vec4(c, wet);
}

// Wet flesh: light goes in and comes out redder a little further on, and a film of blood over all of
// it has a highlight of its own.
vec3 wet_light(vec3 base, vec3 n, vec3 v, float wet) {
  vec3 l = e_sun.xyz;
  float nl = dot(n, l), nv = clamp(dot(n, v), 0.0, 1.0);
  vec3 soak = smoothstep(vec3(-0.55, -0.22, -0.18), vec3(1.0), vec3(nl));
  vec3 c = base * 0.80 * (e_sun_color.rgb * soak + mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5) * 1.25);
  vec3 h = normalize(l + v);
  float nh = max(dot(n, h), 0.0);
  float broad = pow(nh, 42.0) * 0.55, tight = pow(nh, 420.0) * 5.5;
  float skin = 0.035 + 0.75 * pow(1.0 - nv, 5.0);
  c += e_sun_color.rgb * (broad + tight) * wet * 0.16 * smoothstep(0.0, 0.15, nl);
  float up = 2.0 * dot(n, v) * n.y - v.y;
  c += sky(up, 0.12) * skin * wet;
  // Light from behind along the edges keeps the outline readable against the dark.
  float rim = pow(1.0 - nv, 3.2);
  c += rim * (base * 0.8 + 0.05) * m_params.y;
  return c;
}

vec3 aloft(vec3 v) { return v + 2.0 * cross(v_turn.xyz, cross(v_turn.xyz, v) + v_turn.w * v); }

// \`n\` comes in the mesh's own space.
vec3 flesh(vec3 n, vec3 v, vec2 uv, bool front) {
  int kind = int(m_params.x + 0.5);
  float past = dot(v_at, v_one.xyz) - v_one.w;
  if (dot(v_one.xyz, v_one.xyz) > 0.5 && past > 0.0) discard;
  if (dot(v_two.xyz, v_two.xyz) > 0.5 && dot(v_at, v_two.xyz) - v_two.w > 0.0) discard;
  vec4 c;
  if (front) {
    c = outside(kind, v_at, uv, n);
    // Blood that ran over the skin beside the cut.
    if (dot(v_one.xyz, v_one.xyz) > 0.5) {
      float run = smoothstep(-0.20, -0.02, past + 0.07 * gyr(v_at * 11.0) + 0.04 * gyr(v_at * 29.0));
      c = mix(c, vec4(0.30, 0.003, 0.006, 1.5), run * 0.88);
    }
  } else {
    // The first thing seen past a plane is the back of the skin, so here is the cut. The ray enters
    // through whichever plane it meets last.
    vec3 way = normalize(v_at - v_from);
    float t = -1.0;
    vec3 face = -way;
    float k = dot(way, v_one.xyz);
    if (k < -0.0001) { t = (v_one.w - dot(v_from, v_one.xyz)) / k; face = v_one.xyz; }
    k = dot(way, v_two.xyz);
    if (k < -0.0001) {
      float s = (v_two.w - dot(v_from, v_two.xyz)) / k;
      if (s > t) { t = s; face = v_two.xyz; }
    }
    vec3 q = v_from + way * max(t, 0.0);
    vec3 at = q, m = normalize(face);
    c = inside(kind, q, m, way);
    vec3 rise = gyr_rise(at * 21.0) * 0.10 + gyr_rise(at * 47.0) * 0.06;
    m = normalize(m - (rise - m * dot(rise, m)));
    // Blood wells up over the face of the cut.
    float well = smoothstep(0.35, 1.25, gyr(at * 5.0 + 2.0) + 0.45 * gyr(at * 13.0));
    c.rgb = mix(c.rgb, vec3(0.34, 0.004, 0.007), well * (kind == 8 || kind == 9 ? 0.35 : 0.55));
    c.w = c.w * 0.9 + 0.35;
    n = m;
  }
  return wet_light(c.rgb, aloft(n), v, c.w) + c.rgb * m_params.z;
}
#endif

#if SHADE == BLOOD
// Blood in the air: dark where it is deep, bright red where it is thin enough for light to come through,
// and as shiny as water. A drop mirrors the lamp over it and the warm lights round the wall.
vec3 blood(vec3 n, vec3 v) {
  vec3 l = e_sun.xyz;
  float nv = clamp(dot(n, v), 0.0, 1.0), nl = dot(n, l);
  float deep = nv * smoothstep(0.001, 0.016, v_one.x);
  vec3 c = mix(vec3(0.50, 0.0050, 0.0060), vec3(0.105, 0.0004, 0.0012), deep);
  vec3 light = c * (e_sun_color.rgb * smoothstep(-0.75, 1.0, nl) + mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5));
  // Light that went in at the far side gathers opposite the lamp.
  light += vec3(0.30, 0.0016, 0.0020) * e_sun_color.rgb * pow(clamp(0.5 - 0.5 * nl, 0.0, 1.0), 3.0) * (0.25 + 0.75 * nv);
  vec3 r = 2.0 * dot(n, v) * n - v;
  float edge = 0.03 + 0.80 * pow(1.0 - nv, 5.0);
  // A small thing is a mirror of the whole room: a pane of light above, a warm band beside, dark below.
  float pane = smoothstep(0.80, 0.93, dot(r, l));
  float band = smoothstep(0.28, 0.0, abs(r.y - 0.18)) * smoothstep(0.55, 1.0, sin(atan(r.x, -r.z) * 6.0 - 1.5708) * 0.5 + 0.5);
  light += e_sun_color.rgb * pane * 0.34;
  light += vec3(1.0, 0.52, 0.20) * band * (0.05 + edge * 0.9);
  light += sky(r.y, 0.1) * edge * 1.6;
  return light;
}
#endif

#if SHADE == TILE
// Glazed tile under one lamp. The mesh's uv is metres along the surface. m_params: the size of a tile,
// 0 for a wall and 1 for a floor, how much brass band there is, and how strong the lamps on the wall
// are. m_emissive is where the big lamp hangs. The instance param is how high the blood stands, 0 to 1,
// plus whole numbers of a slow clock.
vec3 tiled(vec3 n, vec3 v, vec2 uv, float dist) {
  float flat_ = m_params.y;
  float size = m_params.x;
  float clock = floor(v_two.w) * 0.02;
  float level = fract(v_two.w) * 1.02;
  vec3 side = flat_ > 0.5 ? vec3(1.0, 0.0, 0.0) : normalize(cross(vec3(0.0, 1.0, 0.0), n));
  vec3 up = flat_ > 0.5 ? vec3(0.0, 0.0, -1.0) : vec3(0.0, 1.0, 0.0);
  vec2 id;
  vec2 lean;   // which way the nearest edge lies
  float edge;  // metres to it
  if (flat_ > 0.5) {
    // Hexagons.
    vec2 p = uv / size, r = vec2(1.0, 1.7320508);
    vec2 a = mod(p, r) - r * 0.5, b = mod(p - r * 0.5, r) - r * 0.5;
    vec2 g = dot(a, a) < dot(b, b) ? a : b;
    id = p - g;
    vec2 q = abs(g);
    float d1 = q.x, d2 = dot(q, vec2(0.5, 0.8660254));
    lean = (d1 > d2 ? vec2(1.0, 0.0) : vec2(0.5, 0.8660254)) * sign(g + 1e-6);
    edge = (0.5 - max(d1, d2)) * size;
  } else {
    // Bricks twice as wide as they are high, and a row of upright ones now and then.
    // Or squares, one above the other.
    vec2 each = vec2(flat_ < -0.5 ? size : size * 2.0, size);
    vec2 p = uv / each;
    if (flat_ > -0.5) p.x += 0.5 * mod(floor(p.y), 2.0);
    id = floor(p);
    vec2 g = p - id - 0.5;
    vec2 q = (0.5 - abs(g)) * each;
    lean = q.x < q.y ? vec2(sign(g.x), 0.0) : vec2(0.0, sign(g.y));
    edge = min(q.x, q.y);
  }
  vec2 wide = fwidth(uv);
  float px = max(wide.x, wide.y);
  float seen = clamp(size * 0.35 / px - 0.6, 0.0, 1.0);
  float h1 = hash1(id * 7.13 + 3.1), h2 = hash1(id * 3.71 + 11.7);
  // An edge narrower than a pixel would only sparkle.
  float crisp = clamp(0.011 / px - 0.6, 0.0, 1.0);
  float grout = smoothstep(0.0024 + 0.7 * px, 0.0010, edge) * seen;
  float bevel = smoothstep(0.013, 0.003, edge) * seen;

  // The glaze: uneven in colour, pooled darker towards the edges, crazed here and there.
  vec3 c = m_color.rgb * (0.72 + 0.55 * h1 * mix(0.6, 1.0, seen));
  c = mix(c, c * vec3(0.72, 0.86, 1.05), h2 * 0.6);
  c *= 1.0 - 0.35 * smoothstep(0.022, 0.004, edge) * seen;
  float soil = gyr(v_at * 1.7) * 0.5 + 0.5 * gyr(v_at * 4.1 + 3.0);
  c *= 0.90 + 0.14 * soil;
  float craze = h2 > 0.72 ? smoothstep(0.05, 0.0, abs(gyr(vec3(uv * 60.0, h1 * 9.0)))) * seen : 0.0;
  c *= 1.0 - 0.45 * craze;
  c = mix(c, c * 0.22 + vec3(0.003), grout);
  float gloss = mix(1.0, 0.06, grout);

  vec2 tilt = lean * bevel * 0.55 * crisp + (vec2(h1, h2) - 0.5) * 0.055 * seen + 0.012 * gyr_rise(vec3(uv * 21.0, h1 * 7.0)).xy * seen;
  vec3 m = normalize(n + side * tilt.x + (flat_ > 0.5 ? -up : up) * tilt.y);

  // Blood finds the joints first, then the low places, then all of it.
  float pool = 0.0;
  if (flat_ > 0.5 && level > 0.003) {
    float high = 0.30 * smoothstep(0.0, 0.009, edge) * mix(0.8, 1.0, seen) + 0.27 * (1.0 + 0.62 * soil) + 0.05 * h1 + 0.030 * length(v_at.xz - v_from.xz);
    float deep = level - high;
    float soft = 0.012 + 0.6 * px;
    pool = smoothstep(-soft, soft, deep);
    vec3 thin = vec3(0.34, 0.003, 0.004), thick = vec3(0.072, 0.0006, 0.0014);
    c = mix(c, mix(thin, thick, smoothstep(0.0, 0.13, deep)), pool);
    vec3 wave = gyr_rise(vec3(v_at.x * 3.1, clock * 3.0, v_at.z * 3.1)) * 0.020 + gyr_rise(vec3(v_at.x * 9.0 + clock * 4.0, clock * 5.0, v_at.z * 8.0)) * 0.011;
    // The edge of a pool stands up a little and catches the light.
    float brim = pool * smoothstep(0.055, 0.0, deep);
    vec3 calm = normalize(vec3(wave.x, 1.0, wave.z) + vec3(m.x, 0.0, m.z) * brim * 1.2);
    m = normalize(mix(m, calm, pool));
    gloss = mix(gloss, 1.35, pool);
  } else if (flat_ < 0.5) {
    // Old runs down the wall from where it was splashed, and a tide mark.
    float low = smoothstep(0.30 * level + 0.05, 0.0, v_at.y + 0.05 * soil);
    c = mix(c, vec3(0.10, 0.001, 0.002), low * step(0.02, level));
  }

  vec3 to = m_emissive.rgb - v_at;
  float far = length(to);
  vec3 l = to / far;
  // The big lamp throws a round pool of light with a soft edge.
  float cone = smoothstep(0.30, 0.90, l.y);
  float fall = cone * 5.6 / (1.0 + far * far * 0.42);
  vec3 h = normalize(l + v);
  float nl = max(dot(m, l), 0.0), nv = clamp(dot(m, v), 0.0, 1.0), nh = max(dot(m, h), 0.0);
  float glaze = 0.045 + 0.62 * pow(1.0 - nv, 5.0);
  vec3 warm = vec3(1.0, 0.90, 0.74);
  vec3 light = c * warm * nl * fall;
  light += warm * fall * gloss * (0.55 * pow(nh, 90.0) + 3.2 * pow(nh, 900.0)) * step(0.001, nl);
  // Six gas lamps round the wall.
  float turn_ = atan(v_at.x, -v_at.z) / 1.0471976;
  float near_ = (floor(turn_) + 0.5) * 1.0471976;
  vec3 gas = vec3(sin(near_), 0.0, -cos(near_)) * m_params.z + vec3(0.0, 2.35, 0.0);
  vec3 g = gas - v_at;
  float reach = dot(g, g);
  vec3 to_gas = g / sqrt(reach);
  float glow = m_params.w / (0.10 + reach * 1.15);
  vec3 amber = vec3(1.0, 0.46, 0.14);
  light += (c * (0.35 + 0.65 * max(dot(m, to_gas), 0.0)) + 0.5 * gloss * pow(max(dot(m, normalize(to_gas + v)), 0.0), 60.0)) * amber * glow;
  light += c * mix(e_below.rgb, e_above.rgb, m.y * 0.5 + 0.5) * 0.45;
  vec3 r = 2.0 * dot(m, v) * m - v;
  light += sky(r.y, 0.15) * glaze * gloss;
  // The lamp itself, mirrored: a disc of small bulbs.
  float disc = smoothstep(0.970, 0.993, dot(r, l));
  light += warm * disc * glaze * gloss * 7.0 * cone;
  return light;
}
#endif

#if SHADE == SPLASH
// One splash of blood on a quad. The tint is a seed, how far it has run down, and how dry it is. The
// param is its age in seconds, or below zero for a puff of spray in the air.
vec4 splash(vec3 n, vec3 v, vec2 uv, float dist) {
  vec2 p = uv * 2.0 - 1.0;
  float seed = v_one.x * 40.0 + 1.0;
  float age = v_two.w;
  float run = v_one.y;
  float grown = 1.0 - exp(-age * 16.0);
  // A body, thin rays thrown out by how it landed, a bead at the end of each, and some that flew further.
  vec2 o = p;
  o.y -= run * 0.52;
  o /= mix(1.0, 0.62, run);
  float a = atan(o.y, o.x), r = length(o);
  float body = 0.33 + 0.060 * sin(a * 2.0 + seed * 3.0) + 0.045 * sin(a * 3.0 + seed * 7.0) + 0.022 * sin(a * 7.0 + seed * 11.0);
  float d = r - body * grown;
  float s = (a / 6.2831853 + 0.5) * 13.0, k0 = floor(s);
  float u0 = hash1(vec2(k0 + 0.5, seed)), w0 = hash1(vec2(seed + 1.7, k0 * 1.3));
  float mid = ((k0 + 0.5 + 0.36 * (w0 - 0.5)) / 13.0 - 0.5) * 6.2831853;
  vec2 way = vec2(cos(mid), sin(mid));
  float reach = body + 0.04 + 0.44 * u0 * u0;
  float t = clamp(dot(o, way), 0.0, reach * grown);
  d = join(d, length(o - way * t) - mix(0.055, 0.007, t / reach), 0.075);
  d = join(d, length(o - way * reach * grown) - 0.012 - 0.026 * w0, 0.022);
  d = min(d, length(o - way * min(reach + 0.07 + 0.16 * w0, 0.95) * grown) - 0.022 * fract(u0 * 7.3 + 0.2));
  if (run > 0.0) {
    // Trails that crawl down a wall, each at its own pace, with a bead at the end.
    float lane = floor((o.x + 1.0) * 5.5);
    for (int i = -1; i < 2; i++) {
      float k = lane + float(i), u = hash1(vec2(k, seed)), w = hash1(vec2(seed + 2.0, k));
      float x = (k + 0.3 + 0.4 * u) / 5.5 - 1.0;
      if (abs(x) > 0.34) continue;
      float long_ = run * (0.35 + 1.05 * w) * (1.0 - exp(-age * (0.10 + 0.5 * u)));
      float across = abs(o.x - x - 0.012 * sin(o.y * 17.0 + u * 9.0));
      float down = clamp(-o.y, 0.0, long_);
      float bead = 0.020 + 0.020 * w + 0.020 * smoothstep(long_ - 0.12, long_, down);
      d = join(d, length(vec2(across, o.y + down)) - bead, 0.035);
    }
  }
  float px = fwidth(d) + 0.0001;
  float cover = smoothstep(px, -px, d);
  float thick = smoothstep(0.0, -0.13, d);
  vec2 slope = vec2(dFdx(d), dFdy(d));
  // Up the slope of the edge, in the world.
  vec3 along = dFdx(v_at), up = dFdy(v_at);
  vec3 g = cross(up, n) * slope.x + cross(n, along) * slope.y;
  float size = max(length(g), 1e-9);
  float brim = smoothstep(-0.11, -0.01, d);
  float lumps = gyr(vec3(p * 9.0, seed)) * 0.5;
  vec3 m = normalize(n + g / size * brim * 0.85 * sign(dot(cross(along, up), n)) + 0.07 * lumps * n.yzx);
  float dry = v_one.z;
  vec3 c = mix(mix(vec3(0.21, 0.0016, 0.0026), vec3(0.070, 0.0004, 0.0010), thick), vec3(0.046, 0.0028, 0.0020), dry * 0.75);
  vec3 l = e_sun.xyz;
  vec3 h = normalize(l + v);
  float nv = clamp(dot(m, v), 0.0, 1.0), nh = max(dot(m, h), 0.0);
  float shine = 1.0 - 0.75 * dry;
  vec3 light = c * (e_sun_color.rgb * max(dot(m, l), 0.0) + mix(e_below.rgb, e_above.rgb, m.y * 0.5 + 0.5) * 1.2);
  light += e_sun_color.rgb * shine * (0.010 * pow(nh, 40.0) + 0.38 * pow(nh, 600.0));
  light += sky(2.0 * dot(m, v) * m.y - v.y, 0.15) * (0.05 + 0.7 * pow(1.0 - nv, 5.0)) * shine;
  // Whatever is bright on the far side of it, mirrored in patches.
  vec3 over = normalize(vec3(-v.x, 0.55, -v.z) + n * 0.4);
  float glint = max(dot(normalize(m + 0.10 * lumps * n.zxy), normalize(over + v)), 0.0);
  light += vec3(1.0, 0.82, 0.60) * shine * (0.005 * pow(glint, 30.0) + 0.34 * pow(glint, 900.0)) * (0.3 + 0.7 * thick);
  if (age < 0.0) {
    float cloud = smoothstep(1.0, 0.1, length(p) + 0.22 * gyr(vec3(p * 3.6, seed + age)));
    light = vec3(0.30, 0.004, 0.006) * (0.35 + 0.65 * e_sun_color.rgb * 0.3);
    cover = cloud * cloud;
  }
  return vec4(light, cover * v_one.w);
}
#endif

#if SHADE == STEEL
// A blade along -Z of its mesh, 0 at the hilt and -1 at the point, with an edge bright from grinding.
// The param is how bloody it is, 0 to 1, plus whole numbers of a slow clock.
vec3 steel(vec3 n, vec3 v, vec2 uv) {
  float amount = fract(v_one.x) * 1.02, clock = floor(v_one.x) * 0.02;
  float along = -v_at.z;
  float ground = smoothstep(0.62, 0.72, uv.x);
  float brushed = sin(along * 900.0 + 6.0 * sin(uv.x * 40.0)) * 0.5 + sin(uv.x * 160.0) * 0.5;
  vec3 c = mix(vec3(0.20, 0.215, 0.23), vec3(0.62, 0.64, 0.66), ground);
  // Etched veins, as in folded steel.
  float folded = gyr(vec3(uv.x * 7.0, along * 17.0, 0.0) + 1.6 * sin(vec3(along * 9.0, uv.x * 6.0, 2.0)));
  c *= 1.0 + 0.20 * smoothstep(-0.1, 0.1, folded) * (1.0 - ground);
  float spot = gyr(vec3(uv.x * 5.0, along * 9.0 - clock * 0.9, 3.0)) + 0.6 * gyr(vec3(uv.x * 13.0, along * 21.0 - clock * 1.7, 1.0));
  float lane = gyr(vec3(uv.x * 19.0, along * 1.3 - clock * 0.5, 7.0));
  float film = 0.5 + 0.22 * spot + 0.20 * lane + 0.32 * (along - 0.55);
  float cover = smoothstep(1.0 - amount * 1.1, 1.06 - amount * 1.1, film) * step(0.01, amount);
  float edge = cover * (1.0 - smoothstep(1.06 - amount * 1.1, 1.22 - amount * 1.1, film));
  vec3 l = e_sun.xyz, h = normalize(l + v);
  vec3 m = normalize(n + 0.03 * brushed * vec3(1.0, 0.0, 1.0) * (1.0 - cover) + 0.25 * edge * n.zxy);
  float nl = max(dot(m, l), 0.0), nh = max(dot(m, h), 0.0), nv = clamp(dot(m, v), 0.0, 1.0);
  float up = 2.0 * dot(m, v) * m.y - v.y;
  vec3 bare = c * (sky(up, 0.25) * 1.5 + 0.10 + e_sun_color.rgb * (0.10 * nl + 0.55 * pow(nh, 26.0) + 1.3 * pow(nh, 260.0)));
  vec3 red = mix(vec3(0.36, 0.003, 0.005), vec3(0.13, 0.001, 0.002), smoothstep(1.06 - amount * 1.1, 1.5 - amount * 1.1, film));
  vec3 wet = red * (e_sun_color.rgb * (0.25 + 0.75 * nl) + e_above.rgb) + sky(up, 0.1) * (0.05 + 0.7 * pow(1.0 - nv, 5.0));
  wet += e_sun_color.rgb * 0.9 * pow(nh, 300.0);
  return mix(bare, wet, cover);
}
#endif

precision mediump float;
`;
