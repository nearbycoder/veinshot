// GLSL for the shades from SHADE_STONE on: surfaces lit beforehand that mirror a picture of their room,
// and light that comes through things or hangs in the air. host/gpu/surfaces.js holds the same formulas:
// change them together. Each shade is one function, and shaders.js calls the one its key names.

/** What the fragment stage needs besides the usual varyings. */
export const SURFACE_IN = `
in highp vec3 v_world;
in highp vec3 v_local;
flat in highp float v_param;
uniform mediump sampler2D u_noise;`;

export const SURFACE_OUT = `
out highp vec3 v_world;
out highp vec3 v_local;
flat out highp float v_param;`;

/** Turns a unit quad towards the eye around its own Y axis. Gives the point in the world. */
export const BEAM_VERTEX = `
vec3 beam(vec3 at, vec3 axis, vec3 eye, vec3 size, vec2 corner) {
  vec3 on = at + axis * (size.y * corner.y);
  vec3 side = cross(axis, eye - on);
  return on + side * (corner.x - 0.5) * mix(size.x, size.z, corner.y) / max(length(side), 1e-4);
}`;

const ROOM = `
// Undoes the coding of a room picture, see engine/abi/abi.blood.
vec3 unfold_light(vec3 t) { return t / (1.0 - 0.98 * t); }

// What is seen from a point of a room along a direction, blurred by rough. The picture was taken from
// the middle, so the ray is followed to the wall first and that place is looked up. The mip level comes
// from how fast the direction turns, because the folds of the picture would throw off the texture unit.
vec3 look(int room, highp vec3 from, highp vec3 dir, float rough) {
  if (textureSize(u_texture, 0).x < 2) return sky(dir.y, rough);
  highp vec3 half_size = e_rooms[room * 2 + 1].xyz;
  highp vec3 p = from - e_rooms[room * 2].xyz;
  highp vec3 inv = 1.0 / (dir + vec3(lessThan(abs(dir), vec3(1e-5))) * 2e-5);
  highp vec3 far = max((half_size - p) * inv, (-half_size - p) * inv);
  highp vec3 d = p + dir * max(min(far.x, min(far.y, far.z)), 0.0);
  d /= max(length(d), 1e-4);
  highp float size = float(textureSize(u_texture, 0).y);
  float turned = max(length(dFdx(d)), length(dFdy(d))) * size * 0.5;
  float level = max(log2(max(turned, 1.0)), rough * 6.5);
  highp vec2 o = d.xz / (abs(d.x) + abs(d.y) + abs(d.z));
  if (d.y < 0.0) o = (1.0 - abs(o.yx)) * vec2(o.x < 0.0 ? -1.0 : 1.0, o.y < 0.0 ? -1.0 : 1.0);
  // Off the edge, where a small mip mixes in the light map next to it.
  highp float edge = 1.0 - 1.5 * exp2(level) / size;
  o = clamp(o, vec2(-edge), vec2(edge)) * 0.5 + 0.5;
  return unfold_light(textureLod(u_texture, vec2(0.5 + 0.5 * o.x, o.y), level).rgb);
}`;

// Without a room picture there is only the sky to mirror.
const OUTSIDE = `
vec3 look(int room, highp vec3 from, highp vec3 dir, float rough) { return sky(dir.y, rough); }`;

const LAMP = `
// The moving lamp on a surface: how much arrives, and a highlight in x.
vec2 lamp(vec3 n, vec3 v, float shine) {
  highp vec3 to = e_lamp.xyz - v_world;
  highp float d2 = dot(to, to);
  if (d2 * e_lamp.w >= 1.0) return vec2(0.0);
  float fall = 1.0 - d2 * e_lamp.w;
  fall = fall * fall / (d2 + 0.12);
  vec3 l = to * inversesqrt(d2 + 1e-4);
  float along = max(dot(reflect(-v, n), l), 0.0);
  return fall * vec2(pow(along, shine), max(dot(n, l) * 0.85 + 0.15, 0.0));
}`;

// Flattens a point of a mesh so that stripes run on unbroken from floor to wall and round a column: no
// flat surface that people build is edge-on to it, and one read does for every side.
const FLATTEN = `
highp vec2 flatten_out(highp vec3 p) { return vec2(p.x + 0.5 * p.y - 0.5 * p.z, 0.866 * (p.y + p.z)); }`;

const WORN = `
vec3 worn(vec3 paint, vec3 irradiance, vec2 wear, highp vec3 local, highp vec3 at, vec3 normal, vec3 v) {
  // Use the face with the largest projected area so grain keeps its scale on sloping panels.
  highp vec3 axis = abs(cross(dFdx(local), dFdy(local)));
  highp vec2 q = axis.y > max(axis.x, axis.z) ? local.xz : axis.x > axis.z ? local.zy : local.xy;
  highp vec2 st = q * 0.83;
  // Bend the grain over several metres. Different finishes sample different patches.
  highp vec2 drift = vec2(q.x + q.y * 0.46, q.y - q.x * 0.46) * 0.083 + paint.rg * 0.31;
  vec4 cloud = texture(u_noise, drift);
  vec4 broad = texture(u_noise, q * 0.63 + (cloud.ba - 0.5) * 0.34 + cloud.g * 0.11);
  float tracks = texture(u_noise, vec2(q.x * 3.6 + cloud.a * 0.13, q.y * 0.19)).g;
  vec4 fine = texture(u_noise, q * 4.6);
  float detail = 1.0 - smoothstep(0.004, 0.032, length(fwidth(q)));
  fine = mix(vec4(0.5), fine, 0.18 + 0.82 * detail);
  vec3 grit = vec3(0.5, 0.0, 0.5);
#ifdef TEXTURED
  if (textureSize(u_texture, 0).x > 1) {
    grit = textureGrad(u_texture, vec2(0.002, 0.0) + fract(st) * vec2(0.496, 1.0), dFdx(st) * vec2(0.5, 1.0), dFdy(st) * vec2(0.5, 1.0)).rgb;
  }
#endif
  float stain = broad.g * 0.33 + cloud.g * 0.23 + fine.g * 0.27 + grit.r * 0.17;
  float age = max(max(m_params.x, m_params.y), max(m_params.z, m_emissive.x));
  float upright = 1.0 - abs(normal.y);
  float foot = upright * (1.0 - smoothstep(0.0, 0.39, abs(at.y - (e_rooms[0].y - e_rooms[1].y))));
  float shelter = min(1.0, (1.0 - wear.x) * 1.6 + foot);
  float run = smoothstep(0.51, 0.88, tracks) * upright * (0.13 + shelter);
  float scar = grit.g * m_emissive.x;
  float chip = smoothstep(0.69, 0.84, stain + m_params.x * (0.06 + 0.46 * wear.y) + scar * 0.49) * min(1.0, m_params.x * 2.0);
  float oxide = smoothstep(0.69, 0.87, stain + m_params.y * (0.08 + 0.37 * shelter + 0.28 * run + 0.18 * chip)) * m_params.y;
  float dirt = clamp(0.19 * broad.g + 0.48 * shelter + 0.46 * run + 0.19 * cloud.g, 0.0, 0.88);
  float wet = smoothstep(0.47, 0.71, broad.g * 0.70 + fine.g * 0.08 + m_params.w * 0.28) * m_params.w;
  vec3 base = paint;
  if (v_param > 99.0) {
    float line = at.y - (v_param - 200.0) + (broad.g - 0.5) * 0.042;
    float damp = 1.0 - smoothstep(0.025, 0.12, line);
    wet = max(wet, damp);
    base *= 1.0 - 0.47 * damp;
  }
  if (m_emissive.z > 0.0) {
    highp float line = (local.x + local.y + local.z) / m_emissive.z;
    float w = min(fwidth(line), 0.25);
    base *= 0.045 + 0.955 * smoothstep(0.25 - w, 0.251 + w, abs(fract(line) - 0.5));
  }
  float joint = 0.0;
  if (m_emissive.y > 0.0) {
    highp vec2 cell = local.xz / m_emissive.y;
    vec2 gap = (0.5 - abs(fract(cell) - 0.5)) * m_emissive.y;
    vec2 cut = 1.0 - smoothstep(vec2(0.004), vec2(0.009) + fwidth(local.xz), gap);
    joint = max(cut.x, cut.y);
  }
  base = mix(base, vec3(0.25, 0.26, 0.27), chip);
  base = mix(base, vec3(0.21, 0.047, 0.012) * (0.3 + fine.g), oxide);
  base *= (1.0 + age * 0.59 * (grit.r - 0.5)) * (1.0 - m_params.z * dirt);
  float rough = clamp(m_info.w + age * 0.45 * (stain - 0.5) + oxide * 0.27 - wet * 0.51 - scar * 0.3, 0.06, 0.95);
  vec2 bump = (fine.ba - 0.5) * (age * 0.14 + rough * 0.07) + (grit.rb - 0.5) * (age * 0.05 + oxide * 0.13) + (broad.ba - 0.5) * (age + wet) * 0.035;
  vec3 n = normalize(normal + vec3(bump.x, bump.y, bump.x - bump.y));
  vec3 r = reflect(-v, n);
  vec3 mirror = look(0, at, r, rough);
  float rim = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float metal = max(chip, m_emissive.w) * (1.0 - oxide);
  float shine = (0.034 + 0.32 * wet + metal * 0.27 + rim * rim * rim * 0.47) * (1.0 - rough * 0.86);
  vec2 spot = lamp(n, v, 48.0);
  vec3 diffuse = base * (irradiance + e_lamp_color.rgb * spot.y) * (1.0 - wet * 0.53);
  vec3 spec = (mirror + e_lamp_color.rgb * spot.x) * shine;
  return (diffuse + spec) * (0.25 + 0.75 * wear.x * wear.x) * (1.0 - 0.91 * joint);
}
`;

const STONE = `
vec3 stone(vec3 tint, vec3 light, vec3 n, vec3 v) {
  float rough = m_info.w;
  float metal = m_emissive.w;
  highp vec3 at = v_local;
  highp vec2 shift = vec2(0.37, 0.71) * v_param;
  float joint = 0.0;
  highp vec2 q = flatten_out(at);
  if (m_params.y > 0.0) {
    // The side of the slab this is, from the mesh's own shape.
    vec3 f = abs(cross(dFdx(at), dFdy(at)) * 4096.0);
    highp vec2 p = f.y > max(f.x, f.z) ? at.xz : f.x > f.z ? at.zy : at.xy;
    // Cut flat, so the pattern lies square on each side.
    q = p;
    highp vec2 size = m_params.yz;
    highp vec2 cell = p / size;
    highp vec2 id = floor(cell);
    vec2 px = max(fwidth(p), vec2(1e-4));
    vec2 near = (0.5 - abs(cell - id - 0.5)) * size;
    // Four millimetres wide. Thinner than a pixel, it dims instead of breaking up.
    vec2 line = (1.0 - smoothstep(vec2(0.0), px + 0.002, near)) * min(0.004 / px, vec2(1.0));
    joint = max(line.x, line.y);
    shift += fract(id * vec2(0.618, 0.325) + id.yx * vec2(0.137, 0.719));
  }
  q = q / m_params.x + shift;
  vec4 wide = texture(u_noise, q);
  vec4 fine = texture(u_noise, q.yx * 2.63 + 0.31);
  float cloud = wide.g * 0.7 + fine.g * 0.3;
  float crack = 1.0 - smoothstep(0.0, 0.055 + 0.7 * fwidth(wide.r), wide.r * (0.55 + 0.9 * fine.g));
  float hair = 1.0 - smoothstep(0.0, 0.05 + 0.7 * fwidth(fine.r), fine.r);
  // A vein fades in and out along its way, with a stain either side of it.
  float stain = 1.0 - smoothstep(0.0, 0.42, wide.r);
  float vein = clamp(crack * (0.12 + 0.88 * smoothstep(0.38, 0.66, fine.g)) + stain * stain * 0.22
    + hair * 0.30 * smoothstep(0.50, 0.75, wide.g), 0.0, 1.0);
  vec3 c = tint * mix(1.35, 0.42, smoothstep(0.25, 0.78, cloud));
  c = mix(c, m_emissive.rgb, vein) * (1.0 - 0.8 * joint);

  vec2 near = lamp(n, v, 2.0 / (rough * rough + 0.004));
  vec3 lit = c * (1.0 - metal) * (light + e_lamp_color.rgb * near.y);
  int room = int(m_params.w) - 1;
  if (room < 0) return lit;
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float slant = past * past;
  slant *= slant * past;
  float gloss = 1.0 - rough;
  vec3 mirror = mix(vec3(0.045 + 0.955 * slant), c * (1.0 - 0.6 * slant) + 0.6 * slant, metal);
  mirror *= mix(gloss * gloss, 1.0, metal) * (1.0 - joint);
  vec3 seen = look(room, v_world, reflect(-v, n), min(rough * (1.15 - 0.3 * cloud), 1.0));
  return lit + mirror * (seen + e_lamp_color.rgb * near.x * (0.4 + 2.0 * gloss));
}`;

const WATER = `
vec4 water(vec3 v) {
  highp vec2 p = v_world.xz;
  highp float t = e_lamp_color.w;
  vec2 slope = (texture(u_noise, p / m_params.y + vec2(0.011, 0.007) * t).ba
    + texture(u_noise, p.yx / (m_params.y * 0.43) - vec2(0.013, 0.009) * t).ab - 1.0) * m_params.x;
  float cover = 1.0;
#ifdef BLEND
  // Three crests behind one front, dying out as it widens.
  highp vec2 to = v_uv * vec2(2.0, -2.0) + vec2(-1.0, 1.0);
  highp float r = length(to);
  highp float behind = (v_param - r) * 9.0;
  float ring = smoothstep(-0.9, 0.0, behind) * (1.0 - smoothstep(1.0, 3.4, behind)) * (1.0 - v_param);
  cover = ring * (1.0 - smoothstep(0.85, 1.0, r)) * min(v_param * 12.0, 1.0);
  if (v_param >= 0.0) slope += vec2(to / max(r, 1e-3)) * cos(behind * 3.7) * 0.20 * cover;
  cover = v_param < 0.0 ? 1.0 : min(cover * 2.5, 1.0);
#endif
  vec3 n = normalize(vec3(-slope.x, 1.0, -slope.y));
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  float slant = past * past;
  slant *= slant * past;
  float mirror = clamp(0.03 + m_params.z * slant + 0.25 * m_params.z * past * past, 0.0, 1.0);
  // Straight down it is nearly black. The swell shows the light under the skin.
  float skin = 0.35 + 0.65 * past + 6.0 * dot(slope, vec2(0.7, 0.7));
  vec2 near = lamp(n, v, 500.0);
  vec3 c = mix(m_color.rgb, m_emissive.rgb, clamp(skin * 0.5, 0.0, 1.0));
  c += m_emissive.rgb * e_lamp_color.rgb * near.y * 1.6;
  int room = int(m_params.w) - 1;
  vec3 up = reflect(-v, n);
  up.y = abs(up.y);
  vec3 seen = room < 0 ? sky(up.y, 0.0) : look(room, v_world, up, 0.06);
  return vec4(mix(c, seen, mirror) + e_lamp_color.rgb * near.x * 3.0, cover);
}`;

const BEAM = `
float beam(float dist) {
  float x = v_uv.x * 2.0 - 1.0;
  float soft = 1.0 - x * x;
  float ends = smoothstep(0.0, max(m_params.x, 1e-3), v_uv.y) * smoothstep(0.0, max(m_params.y, 1e-3), 1.0 - v_uv.y);
  highp float t = e_lamp_color.w;
  // Long along the light and drifting across it, as dust does.
  float streak = texture(u_noise, vec2(v_uv.x * 0.21 + v_param * 0.37 + t * 0.0021, v_uv.y * 0.05 + t * 0.0013)).g;
  float drift = texture(u_noise, v_world.xy * 0.13 + vec2(t * 0.004, v_world.z * 0.09 - t * 0.006)).g;
  float dust = mix(1.0, streak * drift * 4.0, m_params.z);
  return soft * soft * ends * dust * smoothstep(m_params.w, m_params.w * 2.5 + 0.01, dist);
}`;

const THIN = `
vec3 thin(vec3 tint, vec3 n, vec3 v) {
  highp vec2 q = flatten_out(v_local) / m_params.x + vec2(0.37, 0.71) * v_param;
  vec4 grain = texture(u_noise, q);
  float vein = 1.0 - smoothstep(0.0, 0.16, grain.r);
  float thick = m_params.y * (1.0 + m_params.z * (grain.g * 2.0 - 1.0 + vein));
  vec3 left = pow(max(tint, vec3(1e-3)), vec3(max(thick, 0.0)));
  int room = int(m_params.w) - 1;
  vec3 behind = m_emissive.rgb;
  vec3 front;
  if (room < 0) {
    front = mix(e_below.rgb, e_above.rgb, n.y * 0.5 + 0.5);
    behind += sky(-v.y, 0.8);
  } else {
    front = look(room, v_world, n, 1.0);
    behind += look(room, v_world, normalize(-v - n * 0.4), 0.55);
  }
  // Sunlight on the far side comes through, on the near side it bounces off.
  float sun = dot(n, e_sun.xyz);
  vec3 sunlight = e_sun_color.rgb * (1.0 - m_emissive.w);
  behind += sunlight * max(-sun, 0.0);
  front += sunlight * max(sun, 0.0);
  vec2 near = lamp(n, v, 24.0);
  front += e_lamp_color.rgb * near.y;
  // A waxy skin that catches the light at a slant.
  float past = 1.0 - clamp(dot(n, v), 0.0, 1.0);
  return left * behind + tint * front * 0.55 + front * (0.02 + 0.10 * past * past * past);
}`;

const INLAY = `
vec4 inlay(vec3 tint, vec3 n, vec3 v) {
  float edge = texture(u_texture, v_uv).r;
  float w = max(0.7 * fwidth(edge), softness(v_uv));
  // The slope of the letter's edge, turned from the screen into the world.
  highp vec3 dx = dFdx(v_world), dy = dFdy(v_world);
  highp vec3 a = cross(dy, n), b = cross(n, dx);
  highp vec3 out_ward = (a * dFdx(edge) + b * dFdy(edge)) * sign(dot(dx, a));
  float slope = (1.0 - smoothstep(0.5, 0.68, edge)) * m_params.x;
  vec3 m = normalize(n - vec3(out_ward / max(length(out_ward), 1e-9)) * slope);
  vec3 r = reflect(-v, m);
  vec2 near = lamp(m, v, 40.0);
  vec3 seen = sky(r.y, 0.45) + e_sun_color.rgb * pow(max(dot(r, e_sun.xyz), 0.0), 12.0) * 0.5;
  vec3 c = tint * (seen + mix(e_below.rgb, e_above.rgb, m.y * 0.5 + 0.5) * 0.3 + e_lamp_color.rgb * (near.x * 2.0 + near.y));
  // A dark seam where the metal meets the stone.
  c *= smoothstep(0.42, 0.54, edge);
  return vec4(c, smoothstep(0.42 - w, 0.42 + w, edge));
}`;

/** The functions one shade needs, for the top of its fragment stage. */
export function surfaceSource(abi, shade) {
  const parts = { [abi.SHADE_WORN]: WORN, [abi.SHADE_STONE]: STONE, [abi.SHADE_WATER]: WATER, [abi.SHADE_BEAM]: BEAM, [abi.SHADE_THIN]: THIN, [abi.SHADE_INLAY]: INLAY };
  const body = parts[shade];
  if (!body) return '';
  const looks = shade !== abi.SHADE_BEAM && shade !== abi.SHADE_INLAY;
  return `${looks ? `#ifdef TEXTURED${ROOM}\n#else${OUTSIDE}\n#endif` : ''}${LAMP}${FLATTEN}${body}`;
}

/** Shades from here on have their functions in this file. */
export const isSurface = (abi, shade) => shade === abi.SHADE_WORN || shade >= abi.SHADE_STONE && shade <= abi.SHADE_INLAY;
