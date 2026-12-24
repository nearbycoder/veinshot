// WebGL2 renderer. Implements the renderer interface in docs/ARCHITECTURE.md.
//
// A frame is one upload of instances, one of cameras and environment, then one pass: solid draws,
// the sky behind them, blended draws. Nothing per draw goes through a uniform; a material is a range
// of one buffer.
import * as abi from '../abi.js';
import { OVERLAY_DEPTH, OVERLAY_MATERIALS, SLOTS } from '../overlay.js';
import { Mesh, StreamMesh, pointInstances } from './meshes.js';
import { Programs } from './programs.js';
import {
  BLOCK_ENV, BLOCK_MATERIAL, BLOCK_VIEWS, ENV_FLOATS, KEY_BLEND, KEY_CUT, KEY_DISSOLVE, KEY_FOG, KEY_MADE, KEY_MORPH, KEY_MULTIVIEW,
  KEY_ROUND, KEY_TEXTURE, KEY_TUBE, KEY_TWO_SIDED, PATTERNS, PATTERN_SHIFT, SHADE_SKY, VIEW_FLOATS, normalizeKey, shadeKey,
} from './shaders.js';
import { isSurface } from './surfaces.js';
import { createTarget, multiviewSupport } from './targets.js';
import { Textures } from './textures.js';
import { GpuTimer } from './timer.js';

// Frames in flight. Writing to a buffer the GPU is still reading would stall or make the driver copy
// it, so each frame writes to the one used longest ago. Orphaning one buffer would avoid the stall
// too, but asks the browser for zeroed storage of the full size every frame.
const RING = 3;
/** Every WebGL2 device accepts uniform ranges at this alignment. */
const ALIGN = 256;
const MATERIAL_FLOATS = ALIGN / 4;
// The two views together for multiview, then the second again where its own range may start.
const SECOND_VIEW_AT = 256;
const ENV_AT = 512;
const FRAME_FLOATS = ENV_AT / 4 + ENV_FLOATS;

const SOLID = 0;
const BLEND = 1;
const ADDITIVE = 2;
const DEFAULTS = { scale: 1, foveation: 0.5, samples: 4, multiview: true, depth: false };

/** Resolves to null without WebGL2. `options.font` is the font atlas's URL, if it isn't the engine's own. */
export async function createGLRenderer(canvas, options = {}) {
  const gl = canvas.getContext('webgl2', {
    xrCompatible: true, antialias: true, alpha: false, stencil: false, powerPreference: 'high-performance',
  });
  if (!gl) return null;
  return new GLRenderer(gl, options);
}

export class GLRenderer {
  #slot = 0;
  #count = 0;
  #overlayCount = 0;
  #program = null;
  #vao = null;
  #blend = -1;
  #cull = null;
  #depthWrite = null;
  #texture = null;
  #material = -1;
  #fog = 0;
  #dissolve = 0;
  #seeThrough = false;
  #stale = true;
  #warmed = 0;
  #session = null;
  #target = null;
  #next = null;
  /** True until the first pass into a new target has been seen to work. */
  #unproven = false;
  #options = { ...DEFAULTS };

  constructor(gl, options) {
    this.gl = gl;
    this.kind = 'webgl2';
    this.lost = false;
    /**
     * Called after a lost context with the ids of textures that must be set again, because their
     * sources have been closed. Until then their materials show a plain colour.
     */
    this.onTexturesLost = null;
    this.meshes = [];
    this.overlayMeshes = [];
    /**
     * What the host draws over the experience: `{ inst, draws, instanceCount, drawCount }`, laid out as an
     * experience's are, or null. Its ids are its own, from `setOverlayMesh` and `setOverlayMaterials`.
     */
    this.overlay = null;
    /** True until the overlay's meshes and materials have been given to this renderer. */
    this.overlayWanted = true;
    /** Draws, triangles and program switches of the last pass; `gpuMs` is 0 where it can't be measured. */
    this.stats = { draws: 0, triangles: 0, programSwitches: 0, gpuMs: 0, compiling: 0 };
    this.capabilities = { multiview: false, msaa: 0, foveation: false };
    this.table = new Float32Array(SLOTS * MATERIAL_FLOATS);
    this.keys = new Int32Array(SLOTS);
    this.blends = new Uint8Array(SLOTS);
    this.flags = new Uint8Array(SLOTS);
    this.textureIds = new Int32Array(SLOTS);
    this.frameData = new Float32Array(FRAME_FLOATS);
    this.clear = new Float32Array(3);
    this.textures = new Textures(gl, options.font ?? new URL('../../assets/font/atlas.png', import.meta.url).href);
    this.#create();
    const { canvas } = gl;
    canvas.addEventListener('webglcontextlost', (event) => {
      event.preventDefault();
      this.lost = true;
    });
    canvas.addEventListener('webglcontextrestored', () => this.#restore());
  }

  // ── GPU objects ──────────────────────────────────────────────────────────────────────────────

  #create() {
    const { gl } = this;
    const support = multiviewSupport(gl);
    this.capabilities.multiview = support !== null;
    this.capabilities.msaa = gl.getParameter(gl.MAX_SAMPLES);
    this.multiviewMsaa = support?.msaa ?? false;
    this.baseInstance = gl.getExtension('WEBGL_draw_instanced_base_vertex_base_instance');
    this.programs = new Programs(gl);
    this.timer = new GpuTimer(gl);
    this.instances = Array.from({ length: RING }, () => gl.createBuffer());
    this.instanceBytes = new Int32Array(RING);
    this.overlayInstances = Array.from({ length: RING }, () => gl.createBuffer());
    this.overlayBytes = new Int32Array(RING);
    this.frames = this.instances.map(() => {
      const buffer = gl.createBuffer();
      gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
      gl.bufferData(gl.UNIFORM_BUFFER, FRAME_FLOATS * 4, gl.DYNAMIC_DRAW);
      return buffer;
    });
    this.materialBuffer = gl.createBuffer();
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.materialBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.table, gl.DYNAMIC_DRAW);
    // The sky can be the first thing drawn, and its program names this block without reading it.
    gl.bindBufferRange(gl.UNIFORM_BUFFER, BLOCK_MATERIAL, this.materialBuffer, 0, abi.MATERIAL_STRIDE * 4);
    this.empty = gl.createVertexArray();
    this.#stale = true;
    this.#warmed = 0;
  }

  #restore() {
    this.#create();
    this.textures.create(this.gl);
    for (let id = 0; id < this.meshes.length; id++) this.meshes[id]?.create(this.gl, this.instances);
    for (const mesh of this.overlayMeshes) mesh.create(this.gl, this.overlayInstances);
    this.lost = false;
    const missing = this.textures.missing();
    if (missing.length > 0) this.onTexturesLost?.(missing);
    if (this.#session) {
      this.#target = this.#next = null;
      this.#makeTarget();
    }
  }

  /** Frees every mesh, material and texture, for the next experience. Programs, the font and the overlay stay. */
  reset() {
    for (const mesh of this.meshes) mesh?.free(this.gl);
    this.meshes.length = 0;
    this.textures.reset();
    this.#count = 0;
    this.#vao = this.#texture = null;
    this.#stale = true;
  }

  setMesh(id, vertices, indices) {
    const { gl } = this;
    this.#vao = null;
    this.#mesh(id, Mesh).set(gl, vertices, indices);
  }

  /**
   * Sets a mesh that changes all the time: the first `words` floats of `vertices` and the first
   * `count` of `indices`. The arrays keep their size from call to call.
   */
  streamMesh(id, vertices, words, indices, count) {
    const { gl } = this;
    this.#vao = null;
    this.#mesh(id, StreamMesh).set(gl, vertices, words, indices, count);
  }

  // A mesh can change kind when an edit to the experience renumbers them.
  #mesh(id, Kind) {
    const { gl, meshes } = this;
    if (meshes[id] instanceof Kind) return meshes[id];
    meshes[id]?.free(gl);
    return (meshes[id] = new Kind(gl, this.instances));
  }

  setMaterials(table, count) {
    const { gl } = this;
    this.#count = Math.min(count, abi.MAX_MATERIALS);
    for (let i = 0; i < this.#count; i++) this.#readMaterial(table, i);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.materialBuffer);
    // New storage, because the last frame may still be reading the old.
    gl.bufferData(gl.UNIFORM_BUFFER, this.table, gl.DYNAMIC_DRAW);
    this.#stale = true;
  }

  setOverlayMesh(id, vertices, indices) {
    const { gl } = this;
    this.#vao = null;
    (this.overlayMeshes[id] ??= new Mesh(gl, this.overlayInstances)).set(gl, vertices, indices);
  }

  setOverlayMaterials(table, count) {
    const { gl } = this;
    this.#overlayCount = Math.min(count, OVERLAY_MATERIALS);
    for (let i = 0; i < this.#overlayCount; i++) this.#readMaterial(table, abi.MAX_MATERIALS + i, i);
    gl.bindBuffer(gl.UNIFORM_BUFFER, this.materialBuffer);
    gl.bufferData(gl.UNIFORM_BUFFER, this.table, gl.DYNAMIC_DRAW);
    this.#stale = true;
  }

  #readMaterial(from, i, row = i) {
    const src = row * abi.MATERIAL_STRIDE;
    const at = i * MATERIAL_FLOATS;
    const { table } = this;
    for (let k = 0; k < abi.MATERIAL_STRIDE; k++) table[at + k] = from[src + k];
    const shade = from[src + abi.MAT_SHADE];
    const flags = from[src + abi.MAT_FLAGS];
    const texture = from[src + abi.MAT_TEXTURE];

    // Smoother than this and the highlight's peak leaves the range of a 16-bit float.
    table[at + abi.MAT_ROUGHNESS] = Math.max(table[at + abi.MAT_ROUGHNESS], 0.1);
    const p = at + abi.MAT_PARAMS;
    if (shade === abi.SHADE_GLOW) {
      table[p] ||= 1.8; // rim strength
      table[p + 1] ||= 2.5; // rim sharpness
    } else if (shade === abi.SHADE_GRID) {
      table[p] ||= 1;
      table[p + 1] ||= 0.02;
      if (table[p + 3] <= table[p + 2]) table[p + 3] = table[p + 2] + 40;
    }

    const additive = (flags & abi.MATF_ADDITIVE) !== 0;
    const letters = shade === abi.SHADE_TEXT || shade === abi.SHADE_INLAY;
    const coverage = letters || shade === abi.SHADE_GRID;
    this.blends[i] = additive ? ADDITIVE : flags & abi.MATF_BLEND || coverage ? BLEND : SOLID;
    this.flags[i] = coverage ? flags | abi.MATF_NO_DEPTH_WRITE : flags;
    this.textureIds[i] = letters ? abi.TEX_FONT : texture;
    const made = shade === abi.SHADE_MADE;
    this.keys[i] = (made ? abi.SHADE_LIT | KEY_MADE | (from[src + abi.MAT_PARAMS + 1] & PATTERNS) << PATTERN_SHIFT : shadeKey(shade))
      | (texture ? KEY_TEXTURE : 0)
      | (flags & abi.MATF_TWO_SIDED ? KEY_TWO_SIDED : 0)
      | (this.blends[i] !== SOLID ? KEY_BLEND : 0)
      | (flags & abi.MATF_TUBE ? KEY_TUBE : 0)
      | (additive ? KEY_DISSOLVE : 0)
      | (flags & abi.MATF_MORPH ? KEY_MORPH : 0)
      | (flags & abi.MATF_ROUND ? KEY_ROUND : 0)
      | (shade === abi.SHADE_LIT && flags & abi.MATF_CUT ? KEY_CUT : 0);
    if (letters) this.textures.loadFont();
    if (isSurface(abi, shade)) this.textures.needNoise();
  }

  /** Makes what any world may turn out to need, at a moment when no frame waits for it. */
  stock() { this.textures.needNoise(); }

  setTexture(id, source) {
    this.#texture = null;
    this.textures.set(id, source);
  }

  // ── Programs ─────────────────────────────────────────────────────────────────────────────────

  /** Asks for every program the current materials need, for one kind of target. */
  #compile(multiview) {
    for (let i = 0; i < this.#count; i++) {
      this.programs.get(normalizeKey(this.keys[i] | this.#fog | this.#dissolve | multiview));
    }
    for (let i = abi.MAX_MATERIALS; i < abi.MAX_MATERIALS + this.#overlayCount; i++) {
      this.programs.get(normalizeKey(this.keys[i] | this.#dissolve | multiview));
    }
    this.programs.get(SHADE_SKY | multiview);
  }

  // The headset's programs compile while the page is still flat, so entering doesn't wait for them.
  #warm() {
    const { programs, stats } = this;
    if (this.#stale) {
      this.#stale = false;
      this.#warmed = 0;
      this.#compile(this.#target?.multiview ? KEY_MULTIVIEW : 0);
    }
    if (programs.waiting.length > 0) stats.compiling = programs.poll();
    else if (this.#warmed === 0) {
      this.#warmed = 1;
      if (this.capabilities.multiview && this.#options.multiview) this.#compile(KEY_MULTIVIEW);
    }
  }

  /** Notes what decides which programs `x` needs. */
  #follow(x) {
    const { env } = x;
    const fog = env[abi.ENV_FOG_START] > 0 && env[abi.ENV_FOG_END] > env[abi.ENV_FOG_START] ? KEY_FOG : 0;
    // Where the room shows, distance fades things into it: there is no sky for them to take on.
    this.#seeThrough = x.input[abi.IN_BLEND] !== abi.BLEND_OPAQUE;
    const dissolve = this.#seeThrough ? KEY_DISSOLVE : 0;
    if (fog !== this.#fog || dissolve !== this.#dissolve) {
      this.#fog = fog;
      this.#dissolve = dissolve;
      this.#stale = true;
    }
  }

  /** Gets ready to draw `x`, whose materials it has been given. Returns how many programs are still compiling. */
  prepare(x) {
    this.#follow(x);
    this.#warm();
    return this.programs.waiting.length;
  }

  /** Resolves once everything the current materials need has compiled. */
  async ready() {
    this.#compile(this.#target?.multiview ? KEY_MULTIVIEW : 0);
    await this.programs.settle(5000);
    this.stats.compiling = this.programs.waiting.length;
  }

  // ── Frame ────────────────────────────────────────────────────────────────────────────────────

  /** Uploads this frame's instances once, however many views follow. */
  begin(x) {
    if (this.lost) return;
    const { gl } = this;
    // Between two worlds there is no fog to follow: that would compile everything again without it.
    if (!x.blank) this.#follow(x);
    this.#warm();

    const slot = (this.#slot = (this.#slot + 1) % RING);
    const used = Math.min(x.out[abi.OUT_INSTANCES] * abi.INSTANCE_STRIDE, x.inst.length);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances[slot]);
    if (this.instanceBytes[slot] < x.inst.byteLength) {
      this.instanceBytes[slot] = x.inst.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, x.inst.byteLength, gl.DYNAMIC_DRAW);
    }
    if (used > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, x.inst, 0, used);
    const { overlay } = this;
    if (!overlay) return;
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayInstances[slot]);
    if (this.overlayBytes[slot] < overlay.inst.byteLength) {
      this.overlayBytes[slot] = overlay.inst.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, overlay.inst.byteLength, gl.DYNAMIC_DRAW);
    }
    if (overlay.instanceCount > 0) gl.bufferSubData(gl.ARRAY_BUFFER, 0, overlay.inst, 0, overlay.instanceCount * abi.INSTANCE_STRIDE);
  }

  /** Draws view 0 to the canvas. */
  drawFlat(x) {
    if (this.lost) return;
    const { gl } = this;
    this.#upload(x, 1, false);
    this.timer.begin();
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight);
    this.#start();
    this.#pass(x, 0, 0);
    this.#finish();
  }

  drawXR(x, frame, pose) {
    if (this.lost || !this.#target) return;
    const { gl } = this;
    // A replaced layer takes effect when the browser says so, not when it was asked for.
    if (this.#next?.isActive(this.#session)) {
      this.#target.dispose();
      this.#adopt(this.#next);
    }
    const target = this.#target;
    const { views } = pose;
    const count = Math.min(views.length, 2);
    // A timer query makes a multiview draw fail, so that path has no GPU time.
    if (!target.multiview) this.timer.begin();
    target.bind(pose);
    this.#upload(x, count, target.swapped);
    this.#start();
    if (target.multiview) {
      this.#pass(x, 0, KEY_MULTIVIEW);
    } else {
      for (let i = 0; i < count; i++) {
        target.viewport(views[i]);
        this.#pass(x, i, 0);
      }
    }
    target.end();
    this.#finish();
    if (this.#unproven) this.#prove(target);
  }

  /**
   * A browser can call a framebuffer complete and still refuse to draw to it, which nobody sees but
   * the person in the dark. Asking costs a round trip to the GPU, so it happens once per target.
   */
  #prove(target) {
    const { gl } = this;
    this.#unproven = false;
    if (!target.multiview || gl.getError() !== gl.INVALID_FRAMEBUFFER_OPERATION) return;
    console.warn('Drawing each eye separately: the headset refused to draw both at once.');
    this.#options.multiview = false;
    this.#stale = true;
    this.#makeTarget();
  }

  /** Writes the cameras and environment, and binds them. */
  #upload(x, views, swapped) {
    const { gl, frameData } = this;
    const first = swapped && views === 2 ? 1 : 0;
    writeView(frameData, 0, x.input, first);
    // A lone view fills both layers, so an array target never shows a stale eye.
    writeView(frameData, VIEW_FLOATS, x.input, views === 2 ? 1 - first : 0);
    frameData.copyWithin(SECOND_VIEW_AT / 4, VIEW_FLOATS, VIEW_FLOATS * 2);
    writeEnv(frameData, ENV_AT / 4, x.env, this.#fog !== 0, x.input[abi.IN_TIME]);
    const h = abi.ENV_SKY_HORIZON;
    for (let i = 0; i < 3; i++) this.clear[i] = this.#seeThrough ? 0 : encode(x.env[h + i] * x.env[abi.ENV_EXPOSURE]);
    const buffer = this.frames[this.#slot];
    gl.bindBuffer(gl.UNIFORM_BUFFER, buffer);
    gl.bufferSubData(gl.UNIFORM_BUFFER, 0, frameData);
    gl.bindBufferRange(gl.UNIFORM_BUFFER, BLOCK_ENV, buffer, ENV_AT, ENV_FLOATS * 4);
  }

  // Other code shares this context (the page, a compositor), so a pass assumes nothing about state.
  #start() {
    const { gl, stats, clear } = this;
    this.#program = this.#vao = this.#texture = this.#cull = null;
    this.#blend = this.#material = -1;
    stats.draws = stats.triangles = stats.programSwitches = 0;
    gl.disable(gl.SCISSOR_TEST);
    gl.disable(gl.STENCIL_TEST);
    gl.enable(gl.DEPTH_TEST);
    gl.depthFunc(gl.LEQUAL);
    gl.depthMask(true);
    this.#depthWrite = true;
    gl.colorMask(true, true, true, true);
    gl.cullFace(gl.BACK);
    gl.frontFace(gl.CCW);
    this.textures.bindNoise();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances[this.#slot]);
    gl.clearColor(clear[0], clear[1], clear[2], this.#seeThrough ? 0 : 1);
    gl.clear(gl.COLOR_BUFFER_BIT | gl.DEPTH_BUFFER_BIT);
  }

  #finish() {
    this.timer.end();
    this.stats.gpuMs = this.#target?.multiview ? 0 : this.timer.ms;
    this.gl.bindVertexArray(null);
  }

  #pass(x, view, multiview) {
    const { gl } = this;
    const bytes = VIEW_FLOATS * 4;
    gl.bindBufferRange(
      gl.UNIFORM_BUFFER, BLOCK_VIEWS, this.frames[this.#slot], view * SECOND_VIEW_AT, multiview ? bytes * 2 : bytes,
    );
    const { draws } = x;
    const count = x.out[abi.OUT_DRAWS];
    const blended = this.#draws(draws, count, 0, false, multiview);
    if (!this.#seeThrough && !x.blank) this.#sky(multiview);
    if (blended) this.#draws(draws, count, 0, true, multiview);
    const { overlay } = this;
    if (!overlay || overlay.drawCount === 0) return;
    gl.depthRange(0, OVERLAY_DEPTH);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.overlayInstances[this.#slot]);
    if (this.#draws(overlay.draws, overlay.drawCount, abi.MAX_MATERIALS, false, multiview)) {
      this.#draws(overlay.draws, overlay.drawCount, abi.MAX_MATERIALS, true, multiview);
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, this.instances[this.#slot]);
    gl.depthRange(0, 1);
  }

  /**
   * Submits the solid or the blended ones of a list of draws. Returns whether any blended ones were seen.
   * `base` is where the list's materials start, which also says whose it is.
   */
  #draws(draws, count, base, wantBlended, multiview) {
    const { gl, stats, blends, baseInstance } = this;
    const meshes = base ? this.overlayMeshes : this.meshes;
    const materials = base ? base + this.#overlayCount : this.#count;
    const slot = this.#slot;
    let blended = false;
    for (let i = 0, d = 0; i < count; i++, d += abi.DRAW_STRIDE) {
      const material = draws[d + abi.DRAW_MATERIAL] + base;
      if (material >= materials) continue;
      if ((blends[material] !== SOLID) !== wantBlended) {
        blended = true;
        continue;
      }
      const mesh = meshes[draws[d + abi.DRAW_MESH]];
      const n = draws[d + abi.DRAW_COUNT];
      if (mesh === undefined || mesh.count === 0 || n === 0) continue;
      if (material !== this.#material && !this.#useMaterial(material, multiview)) continue;
      if (this.keys[material] & KEY_MORPH && !mesh.morphing) {
        mesh.morph(gl);
        gl.bindBuffer(gl.ARRAY_BUFFER, base ? this.overlayInstances[slot] : this.instances[slot]);
        this.#vao = null;
      }
      const vao = mesh.vaos[slot];
      if (vao !== this.#vao) {
        gl.bindVertexArray(vao);
        this.#vao = vao;
      }
      const first = draws[d + abi.DRAW_FIRST];
      if (baseInstance) {
        baseInstance.drawElementsInstancedBaseVertexBaseInstanceWEBGL(gl.TRIANGLES, mesh.count, mesh.type, 0, n, 0, first);
      } else {
        if (mesh.firsts[slot] !== first) {
          pointInstances(gl, first);
          mesh.firsts[slot] = first;
        }
        gl.drawElementsInstanced(gl.TRIANGLES, mesh.count, mesh.type, 0, n);
      }
      stats.draws++;
      stats.triangles += (mesh.count / 3) * n;
    }
    return blended;
  }

  /** Binds what a material needs. False while its program is compiling or its font is missing. */
  #useMaterial(i, multiview) {
    const { gl } = this;
    if (this.textureIds[i] === abi.TEX_FONT && this.textures.font === null) return false;
    const key = this.keys[i] | this.#dissolve | multiview;
    // The overlay isn't in the world, and so not in its fog.
    if (i >= abi.MAX_MATERIALS) {
      if (!this.#useProgram(normalizeKey(key))) return false;
    // While fog's programs compile, the ones without it are better than nothing, and the reverse.
    } else if (!this.#useProgram(normalizeKey(key | this.#fog)) && !this.#useProgram(normalizeKey(key | (this.#fog ^ KEY_FOG))) && !this.#useSimpler(key | this.#fog)) {
      return false;
    }
    this.#material = i;
    gl.bindBufferRange(gl.UNIFORM_BUFFER, BLOCK_MATERIAL, this.materialBuffer, i * ALIGN, abi.MATERIAL_STRIDE * 4);
    if (this.textureIds[i] !== 0) {
      const texture = this.textures.get(this.textureIds[i]);
      if (texture !== this.#texture) {
        this.#texture = texture;
        gl.bindTexture(gl.TEXTURE_2D, texture);
      }
    }
    const flags = this.flags[i];
    const cull = (flags & abi.MATF_TWO_SIDED) === 0 && !(this.keys[i] & KEY_CUT);
    this.#setState(this.blends[i], cull, (flags & abi.MATF_NO_DEPTH_WRITE) === 0);
    return true;
  }

  // A model that somebody watches being made gets materials all the time. Until its own program is
  // there, one without the pattern shows the surface plain, which is better than a car with no body.
  #useSimpler(key) {
    if (!(key & (KEY_MADE | KEY_TWO_SIDED))) return false;
    const plain = key & ~(KEY_TWO_SIDED | PATTERNS << PATTERN_SHIFT);
    return this.programs.has(normalizeKey(plain)) ? this.#useProgram(normalizeKey(plain))
      : this.programs.has(normalizeKey(plain & ~KEY_MADE)) && this.#useProgram(normalizeKey(plain & ~KEY_MADE));
  }

  #useProgram(key) {
    const program = this.programs.get(key);
    if (program === null) return false;
    if (program !== this.#program) {
      this.#program = program;
      this.gl.useProgram(program);
      this.stats.programSwitches++;
    }
    return true;
  }

  #setState(blend, cull, depthWrite) {
    const { gl } = this;
    if (blend !== this.#blend) {
      this.#blend = blend;
      if (blend === SOLID) gl.disable(gl.BLEND);
      else {
        gl.enable(gl.BLEND);
        // Shaders write premultiplied colour, which is also what a headset's room view expects. Added
        // light leaves alpha alone, so in AR it brightens the room instead of hiding it.
        if (blend === BLEND) gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
        else gl.blendFuncSeparate(gl.ONE, gl.ONE, gl.ZERO, gl.ONE);
      }
    }
    if (cull !== this.#cull) {
      this.#cull = cull;
      if (cull) gl.enable(gl.CULL_FACE);
      else gl.disable(gl.CULL_FACE);
    }
    if (depthWrite !== this.#depthWrite) {
      this.#depthWrite = depthWrite;
      gl.depthMask(depthWrite);
    }
  }

  // Drawn at the far plane after everything solid, so it only shades what is left.
  #sky(multiview) {
    const { gl } = this;
    if (!this.#useProgram(SHADE_SKY | multiview)) return;
    this.#setState(SOLID, false, false);
    this.#vao = this.empty;
    this.#material = -1;
    gl.bindVertexArray(this.empty);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  }

  // ── Session ──────────────────────────────────────────────────────────────────────────────────

  /**
   * Takes over an immersive session's output. `scale` multiplies the recommended resolution,
   * `foveation` runs 0 to 1, `samples` is the MSAA count (0 for none), `multiview: false` forces
   * two passes, `depth: true` hands our depth to the headset's compositor.
   */
  async bindSession(session, options = {}) {
    if (!this.gl.getContextAttributes()?.xrCompatible) await this.gl.makeXRCompatible();
    this.#options = { ...DEFAULTS };
    for (const name in DEFAULTS) if (options[name] !== undefined) this.#options[name] = options[name];
    this.#session = session;
    this.#target = this.#next = null;
    this.#makeTarget();
    // Known before the first frame, so its programs can be too.
    if (session.environmentBlendMode) this.#dissolve = session.environmentBlendMode === 'opaque' ? 0 : KEY_DISSOLVE;
    this.#compile(this.#target.multiview ? KEY_MULTIVIEW : 0);
    await this.programs.settle(3000);
    return this.capabilities;
  }

  unbindSession() {
    this.#target?.dispose();
    this.#next?.dispose();
    this.#session = this.#target = this.#next = null;
    this.capabilities.multiview = multiviewSupport(this.gl) !== null;
    this.capabilities.msaa = this.gl.getParameter(this.gl.MAX_SAMPLES);
    this.capabilities.foveation = false;
    this.#stale = true;
  }

  #makeTarget() {
    const target = createTarget(this.gl, this.#session, this.#options);
    if (this.#target) {
      this.#next?.dispose();
      this.#next = target;
    } else this.#adopt(target);
    target.layer.fixedFoveation = this.#options.foveation;
  }

  #adopt(target) {
    this.#target = target;
    this.#unproven = true;
    this.#stale = true;
    this.#next = null;
    this.capabilities.multiview = target.multiview;
    this.capabilities.msaa = target.samples;
    this.capabilities.foveation = typeof target.layer.fixedFoveation === 'number';
  }

  /** 0 for none, 1 for the most. Takes effect next frame, for free. */
  get foveation() {
    return this.#options.foveation;
  }

  set foveation(value) {
    this.#options.foveation = Math.max(0, Math.min(1, value));
    if (this.#target) this.#target.layer.fixedFoveation = this.#options.foveation;
    if (this.#next) this.#next.layer.fixedFoveation = this.#options.foveation;
  }

  /**
   * Multiplies the recommended resolution. Allocates new buffers, so expect a dropped frame. To follow
   * load from frame to frame, call `view.requestViewportScale` before `drawXR`; that costs nothing.
   */
  get scale() {
    return this.#options.scale;
  }

  set scale(value) {
    if (value === this.#options.scale) return;
    this.#options.scale = value;
    if (this.#session) this.#makeTarget();
  }

  /** Several of `foveation`, `scale` and `samples` at once, so that new buffers are made only once. */
  adjust({ foveation = this.foveation, scale = this.scale, samples = this.samples }) {
    this.foveation = foveation;
    if (scale === this.scale && samples === this.samples) return;
    this.#options.scale = scale;
    this.#options.samples = samples;
    if (this.#session) this.#makeTarget();
  }

  /** MSAA samples per pixel. Allocates, like `scale`. */
  get samples() {
    return this.#options.samples;
  }

  set samples(value) {
    if (value === this.#options.samples) return;
    this.#options.samples = value;
    if (this.#session) this.#makeTarget();
  }
}

/** Matches `encode` in the shaders, for the clear colour. */
function encode(v) {
  const c = v / (1 + v);
  return c < 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

/** Writes view `i` of a frame's input as a `View` block: view-projection, eye, and the sky's rays. */
export function writeView(out, at, input, i) {
  const v = abi.IN_VIEWS + i * abi.VIEW_STRIDE;
  const p = v + 16;
  for (let c = 0; c < 4; c++) {
    for (let r = 0; r < 4; r++) {
      out[at + c * 4 + r] = input[p + r] * input[v + c * 4] + input[p + 4 + r] * input[v + c * 4 + 1]
        + input[p + 8 + r] * input[v + c * 4 + 2] + input[p + 12 + r] * input[v + c * 4 + 3];
    }
  }
  const tx = input[v + 12], ty = input[v + 13], tz = input[v + 14];
  // Half the width and height of the view at one metre, and where its centre lies.
  const w = 1 / input[p], h = 1 / input[p + 5];
  const cx = input[p + 8] * w, cy = input[p + 9] * h;
  for (let k = 0; k < 3; k++) {
    // Rows of the view matrix are the camera's axes in the world.
    const right = input[v + k * 4], up = input[v + k * 4 + 1], back = input[v + k * 4 + 2];
    out[at + 16 + k] = -(right * tx + up * ty + back * tz);
    out[at + 20 + k] = right * cx + up * cy - back;
    out[at + 24 + k] = right * w;
    out[at + 28 + k] = up * h;
  }
}

/** Writes the `Env` block. */
export function writeEnv(out, at, env, foggy, time) {
  const top = abi.ENV_SKY_TOP, horizon = abi.ENV_SKY_HORIZON, ground = abi.ENV_SKY_GROUND;
  for (let k = 0; k < 3; k++) {
    out[at + k] = -env[abi.ENV_SUN_DIR + k];
    out[at + 4 + k] = env[abi.ENV_SUN_COLOR + k];
    out[at + 8 + k] = env[top + k];
    out[at + 12 + k] = env[horizon + k];
    out[at + 16 + k] = env[ground + k];
    // The sky fades from horizon to top quickly, so its average leans towards the top.
    out[at + 20 + k] = env[top + k] * 0.65 + env[horizon + k] * 0.35;
    out[at + 24 + k] = env[ground + k] * 0.8 + env[horizon + k] * 0.2;
  }
  out[at + 3] = env[abi.ENV_EXPOSURE];
  out[at + 7] = env[abi.ENV_FOG_START];
  // Zero makes a program compiled for fog draw none, so either kind can stand in for the other.
  out[at + 11] = !foggy ? 0 : 1 / Math.max(env[abi.ENV_FOG_END] - env[abi.ENV_FOG_START], 1e-3);
  const reach = env[abi.ENV_LAMP_REACH];
  for (let k = 0; k < 3; k++) {
    out[at + 28 + k] = env[abi.ENV_LAMP + k];
    out[at + 32 + k] = reach > 0 ? env[abi.ENV_LAMP_COLOR + k] : 0;
  }
  // Off, the lamp reaches a hundredth of a millimetre.
  out[at + 31] = reach > 0 ? 1 / (reach * reach) : 1e10;
  out[at + 35] = time;
  for (let i = 0; i < abi.MAX_ROOMS * abi.ROOM_STRIDE; i++) out[at + 36 + i] = env[abi.ENV_ROOMS + i];
}
