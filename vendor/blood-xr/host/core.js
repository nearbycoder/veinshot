// Runs a Blood experience: loads the wasm, owns the shared buffers and steps it once per frame.
// Nothing here touches the DOM, WebXR or a GPU, so it runs in Node, a worker or a page.
import * as abi from './abi.js';

const decoder = new TextDecoder();
const encoder = new TextEncoder();

/** Why an experience didn't start. `message` is fit to show; `code` is for branching. */
export class ExperienceError extends Error {
  /** @param {'network'|'missing'|'broken'|'version'|'memory'|'mode'|'graphics'|'world'} code */
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'ExperienceError';
    this.code = code;
  }
}

/**
 * Compiles an experience from a `Response`, a promise of one, or its bytes. `arrived(have, of)` hears how many
 * bytes have come and how many there will be, or 0 where the server doesn't say. Rejects with an `ExperienceError`.
 */
export async function compile(source, arrived = null) {
  try {
    if (!(source instanceof Response || source instanceof Promise)) return await WebAssembly.compile(source);
    let response;
    try {
      response = await source;
    } catch (error) {
      throw new ExperienceError('network', 'The experience could not be downloaded. Check the connection.', error);
    }
    if (!response.ok) {
      throw new ExperienceError('missing', `The experience is not on the server (it answered ${response.status}).`);
    }
    if (arrived) response = counted(response, arrived);
    // Compiling while it downloads only works when the server names the type, and many don't.
    if (response.headers.get('content-type')?.startsWith('application/wasm')) return await WebAssembly.compileStreaming(response);
    return await WebAssembly.compile(await response.arrayBuffer());
  } catch (error) {
    throw told(error);
  }
}

function counted(response, arrived) {
  // The length of something packed says nothing about how much comes out of it.
  const packed = response.headers.get('content-encoding');
  const of = Number(response.headers.get('x-bxr-bytes') ?? (packed ? 0 : response.headers.get('content-length'))) || 0;
  let have = 0;
  arrived(0, of);
  const count = new TransformStream({
    transform(chunk, to) {
      have += chunk.byteLength;
      arrived(have, of);
      to.enqueue(chunk);
    },
  });
  return new Response(response.body.pipeThrough(count), { headers: response.headers });
}

/** Any error of starting an experience as an `ExperienceError`. */
export function told(error) {
  if (error instanceof ExperienceError) return error;
  if (error instanceof WebAssembly.CompileError || error instanceof WebAssembly.LinkError || error instanceof WebAssembly.RuntimeError) {
    return new ExperienceError('broken', 'The experience is damaged, or could not start.', error);
  }
  // `WebAssembly.Memory` and typed arrays say it this way when there is no room.
  if (error instanceof RangeError) return new ExperienceError('memory', 'There is not enough memory for the experience.', error);
  // A download that breaks off half way fails as a TypeError or an AbortError.
  return new ExperienceError('network', 'The experience could not be downloaded. Check the connection.', error);
}

export class Experience {
  /**
   * Compiles and starts one, all on this thread. A page uses host/start.js, which doesn't hold up its frames.
   * Rejects with an `ExperienceError`.
   */
  static async load(source) {
    const module = await compile(source);
    try {
      return Experience.of(module);
    } catch (error) {
      throw told(error);
    }
  }

  /** Starts another instance of a compiled one, at once. */
  static of(module) {
    const x = new Experience(new WebAssembly.Instance(module, {}).exports);
    x.module = module;
    return x;
  }

  /**
   * `booted` is the same field of an experience that was started elsewhere, when `exports` belong to an
   * instance that has been given a copy of that one's memory. Nothing of it runs again.
   */
  constructor(exports, booted = null) {
    this.e = exports;
    /** What there is to know about a started experience besides its memory. */
    this.booted = booted ?? this.#boot();
    this.h = this.booted.h;
    const { words } = this.booted;
    this.wants = words[abi.CFG_WANTS];
    this.targetHz = words[abi.CFG_TARGET_HZ];
    this.maxInstances = words[abi.CFG_MAX_INSTANCES];

    // One allocation per buffer, for the life of the experience.
    this.size = {
      input: abi.IN_WORDS,
      out: abi.OUT_WORDS,
      inst: words[abi.CFG_MAX_INSTANCES] * abi.INSTANCE_STRIDE,
      draws: words[abi.CFG_MAX_DRAWS] * abi.DRAW_STRIDE,
      events: words[abi.CFG_MAX_EVENTS] * abi.EVENT_STRIDE,
      env: abi.ENV_WORDS,
      materials: abi.MAX_MATERIALS * abi.MATERIAL_STRIDE,
      scratch: 1024,
    };
    this.at = this.booted.at ??= this.#buffers();
    /** URLs of the files it has asked for, by `${kind} ${id}`. */
    this.loads = new Map();
    this.meshRevs = [];
    this.meshRev = 0;
    /** Meshes that change all the time, each with buffers of its own that are filled again and again. */
    this.streams = [];
    this.streamRev = 0;
    this.materialRev = 0;
    this.#view();
  }

  #boot() {
    const { e } = this;
    e.__wasm_call_ctors?.();
    const cfg = this.#alloc(abi.CFG_WORDS);
    const h = e.bxr_boot(cfg, abi.CFG_WORDS);
    const words = new Uint32Array(e.memory.buffer, cfg, abi.CFG_WORDS).slice();
    if (words[abi.CFG_VERSION] !== abi.VERSION) {
      throw new ExperienceError(
        'version', `This experience uses host contract ${words[abi.CFG_VERSION]}; this host speaks ${abi.VERSION}.`,
      );
    }
    return { h, words, at: null };
  }

  #buffers() {
    const at = Object.fromEntries(Object.entries(this.size).map(([name, n]) => [name, this.#alloc(n)]));
    // Setting up leaves freed memory behind, and a host only writes the inputs it has.
    for (const name in at) new Uint32Array(this.e.memory.buffer, at[name], this.size[name]).fill(0);
    return at;
  }

  #alloc(words) {
    const at = this.e.blood_alloc(words * 4, 16) >>> 0;
    if (!at) throw new ExperienceError('memory', `Out of memory allocating ${words * 4} bytes.`);
    return at;
  }

  // Growing wasm memory detaches every view, so rebuild them only when that happens.
  #view() {
    const b = this.e.memory.buffer;
    if (b === this.buffer) return;
    this.buffer = b;
    const f32 = (name) => new Float32Array(b, this.at[name], this.size[name]);
    const u32 = (name) => new Uint32Array(b, this.at[name], this.size[name]);
    this.input = f32('input');
    this.inst = f32('inst');
    this.env = f32('env');
    this.materials = f32('materials');
    this.out = u32('out');
    this.outFloats = f32('out');
    this.draws = u32('draws');
    this.events = u32('events');
    this.eventFloats = f32('events');
    this.scratch = u32('scratch');
    this.streams.forEach((s) => this.#viewStream(s));
  }

  #viewStream(s) {
    s.vertices = new Float32Array(this.buffer, s.verticesAt, s.vertexRoom * abi.VERTEX_STRIDE);
    s.indices = new Uint32Array(this.buffer, s.indicesAt, s.indexRoom);
  }

  /** Game-specific exports can grow memory too. Rebind views after calling them. */
  refresh() { this.#view(); }

  /** Steps the experience. Fill `this.input` first; read `out`, `inst`, `draws`, `env` after. */
  frame() {
    const { at, size } = this;
    this.e.bxr_frame(
      this.h, at.input, size.input, at.out, size.out, at.inst, size.inst,
      at.draws, size.draws, at.events, size.events, at.env, size.env,
    );
    this.#view();
  }

  /** Hands new meshes and materials to a renderer. Costs three comparisons when nothing changed. */
  sync(renderer) { this.syncSome(renderer, Infinity); }

  /**
   * The same, a little at a time: it stops after the mesh that takes it past `until`, a `performance.now()`.
   * Returns whether everything has been handed over. Don't step the experience before it has.
   */
  syncSome(renderer, until) {
    if (this.out[abi.OUT_MESH_REV] !== this.meshRev && !this.#syncMeshes(renderer, until)) return false;
    if (this.out[abi.OUT_STREAM_REV] !== this.streamRev) this.#syncStreams(renderer);
    if (this.out[abi.OUT_MATERIAL_REV] !== this.materialRev) {
      this.materialRev = this.out[abi.OUT_MATERIAL_REV];
      this.e.bxr_copy_materials(this.h, this.at.materials, this.size.materials);
      this.#view();
      renderer.setMaterials(this.materials, this.out[abi.OUT_MATERIAL_COUNT]);
    }
    return true;
  }

  /** The next mesh to look at, while they are handed over a few at a time. */
  #nextMesh = 0;

  #syncMeshes(renderer, until) {
    const count = this.out[abi.OUT_MESH_COUNT];
    for (let id = this.#nextMesh; id < count; id++) {
      this.scratch[abi.MESH_VERTEX_ROOM] = 0;
      this.e.bxr_mesh_info(this.h, id, this.at.scratch, abi.MESH_INFO_WORDS);
      this.#view();
      const [vertices, indices, rev, vertexRoom, indexRoom] = this.scratch;
      if (vertexRoom) {
        this.#addStream(id, vertexRoom, indexRoom);
        continue;
      }
      if (this.meshRevs[id] === rev) continue;
      this.meshRevs[id] = rev;
      // Nothing draws an empty mesh, and the renderer may hold one loaded from a file under this id.
      if (!indices) continue;
      const words = vertices * abi.VERTEX_STRIDE;
      const v = this.#alloc(words);
      const i = this.#alloc(indices);
      this.e.bxr_copy_mesh(this.h, id, v, words, i, indices);
      this.#view();
      renderer.setMesh(id, new Float32Array(this.buffer, v, words), new Uint32Array(this.buffer, i, indices));
      this.e.blood_free(v, words * 4);
      this.e.blood_free(i, indices * 4);
      if (until !== Infinity && performance.now() >= until) {
        this.#nextMesh = id + 1;
        return false;
      }
    }
    this.#nextMesh = 0;
    this.meshRev = this.out[abi.OUT_MESH_REV];
    // A renderer that has lost its meshes has lost the streamed ones too.
    this.streamRev = -1;
    return true;
  }

  #addStream(id, vertexRoom, indexRoom) {
    let s = this.streams.find((known) => known.id === id);
    if (!s) {
      const verticesAt = this.#alloc(vertexRoom * abi.VERTEX_STRIDE);
      const indicesAt = this.#alloc(indexRoom);
      s = { id, rev: 0, vertexRoom, indexRoom, verticesAt, indicesAt, vertices: null, indices: null };
      this.#view();
      this.#viewStream(s);
      this.streams.push(s);
    }
    s.rev = -1;
  }

  // Runs nearly every frame, so it makes no objects.
  #syncStreams(renderer) {
    this.streamRev = this.out[abi.OUT_STREAM_REV];
    const { streams, e, h, at } = this;
    for (let i = 0; i < streams.length; i++) {
      const s = streams[i];
      e.bxr_mesh_info(h, s.id, at.scratch, abi.MESH_INFO_WORDS);
      this.#view();
      const { scratch } = this;
      if (scratch[2] === s.rev) continue;
      s.rev = scratch[2];
      const words = scratch[0] * abi.VERTEX_STRIDE;
      const count = scratch[1];
      e.bxr_copy_mesh(h, s.id, s.verticesAt, words, s.indicesAt, count);
      this.#view();
      renderer.streamMesh(s.id, s.vertices, words, s.indices, count);
    }
  }

  text(id) {
    const bytes = this.size.scratch * 4;
    const n = this.e.bxr_copy_text(this.h, id, this.at.scratch, bytes) >>> 0;
    this.#view();
    if (n <= bytes) return decoder.decode(new Uint8Array(this.buffer, this.at.scratch, n));
    // Longer than what is kept ready for it, such as a saved world or a sound.
    const at = this.#alloc(Math.ceil(n / 4));
    this.e.bxr_copy_text(this.h, id, at, n);
    this.#view();
    const long = decoder.decode(new Uint8Array(this.buffer, at, n));
    this.e.blood_free(at, Math.ceil(n / 4) * 4);
    return long;
  }

  /** Tells the experience that something it asked for has arrived. */
  loaded(kind, id, radius = 0, triangles = 0) {
    this.e.bxr_loaded(this.h, kind, id, radius, triangles);
    this.#view();
  }

  /** Gives back a value the experience saved on an earlier visit. */
  restore(key, value) {
    const k = encoder.encode(key);
    const v = encoder.encode(value);
    const words = Math.ceil((k.length + v.length) / 4);
    const long = words > this.size.scratch;
    const at = long ? this.#alloc(words) : this.at.scratch;
    const bytes = new Uint8Array(this.e.memory.buffer, at, k.length + v.length);
    bytes.set(k);
    bytes.set(v, k.length);
    this.e.bxr_restore(this.h, at, k.length, at + k.length, v.length);
    if (long) this.e.blood_free(at, words * 4);
    this.#view();
    return true;
  }

  /** Whether it was made for a kind of session. One that doesn't say is taken to work in any. */
  supports(mode) {
    const wanted = this.wants & (abi.WANT_VR | abi.WANT_AR);
    return wanted === 0 || (wanted & (mode === 'immersive-ar' ? abi.WANT_AR : abi.WANT_VR)) !== 0;
  }

  // ── Changing a running world. What visitors download first has only `snapshot`; see engine/live. ──

  /** Calls a live export with arrays as arguments and returns the bytes of its reply. */
  #live(name, ...args) {
    const { e } = this;
    const at = args.map((given) => {
      if (!given.length) return 0;
      const p = e.blood_alloc(given.byteLength, 16) >>> 0;
      if (!p) throw new ExperienceError('memory', `Out of memory allocating ${given.byteLength} bytes.`);
      new given.constructor(e.memory.buffer, p, given.length).set(given);
      return p;
    });
    const n = e[name](this.h, ...args.flatMap((given, i) => [at[i], given.length])) >>> 0;
    args.forEach((given, i) => at[i] && e.blood_free(at[i], given.byteLength));
    const p = e.blood_alloc(n, 16) >>> 0;
    if (!p) throw new ExperienceError('memory', `Out of memory allocating ${n} bytes.`);
    e.bxr_reply(this.h, p, n);
    const reply = new Uint8Array(e.memory.buffer, p, n).slice();
    e.blood_free(p, n);
    this.#view();
    return reply;
  }

  /** Whether this is a build in which things can be changed. */
  get changeable() { return typeof this.e.bxr_edit === 'function'; }

  /** One live-editing request, JSON in and JSON out. Call between frames. */
  command(request) {
    return decoder.decode(this.#live('bxr_command', encoder.encode(request)));
  }

  /** Hands over what live editing asked for with `LOAD_FIGURE`. Returns the reply. */
  fill(bytes) {
    return JSON.parse(decoder.decode(this.#live('bxr_command', bytes)));
  }

  /** One press of what changes things by hand: `{ do, arg }`. Returns how things stand; see engine/live/hand_acts.blood. */
  edit(request) {
    const head = this.input.slice(abi.IN_HEAD, abi.IN_HEAD + 7);
    return JSON.parse(decoder.decode(this.#live('bxr_edit', encoder.encode(JSON.stringify(request)), head)));
  }

  /** The running world as bytes, for `resume` on another build of it. */
  snapshot() {
    return this.#live('bxr_snapshot');
  }

  /** Brings a running world into this fresh one. `base` is how the old module starts. */
  resume(base, now) {
    return JSON.parse(decoder.decode(this.#live('bxr_resume', base, now)));
  }

  /** Lets go of its state. One that has trapped can't be freed; its memory goes with this object. */
  free() {
    try {
      this.e.bxr_free(this.h);
    } catch { /* see above */ }
  }
}
