// Compiles programs without blocking. Where KHR_parallel_shader_compile exists the driver works on
// its own threads and we ask once a frame whether it has finished.
import { BLOCK_ENV, BLOCK_MATERIAL, BLOCK_VIEWS, programSource } from './shaders.js';

const BLOCKS = [['Views', BLOCK_VIEWS], ['Env', BLOCK_ENV], ['Material', BLOCK_MATERIAL]];

export class Programs {
  constructor(gl) {
    this.gl = gl;
    this.parallel = gl.getExtension('KHR_parallel_shader_compile');
    this.byKey = new Map();
    this.waiting = [];
  }

  /** Starts compiling if needed. Returns the WebGLProgram once it can be used, or null. */
  get(key) {
    const entry = this.byKey.get(key);
    if (entry !== undefined) return entry.ready;
    this.#start(key);
    return null;
  }

  /** True if it can be used now. Asks for nothing. */
  has(key) { return this.byKey.get(key)?.ready != null; }

  #start(key) {
    const { gl } = this;
    const source = programSource(key);
    const shader = (type, text) => {
      const s = gl.createShader(type);
      gl.shaderSource(s, text);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram();
    const vertex = shader(gl.VERTEX_SHADER, source.vertex);
    const fragment = shader(gl.FRAGMENT_SHADER, source.fragment);
    gl.attachShader(program, vertex);
    gl.attachShader(program, fragment);
    gl.linkProgram(program);
    const entry = { key, program, vertex, fragment, ready: null };
    this.byKey.set(key, entry);
    this.waiting.push(entry);
  }

  /** Moves finished programs to ready. Returns how many are still compiling. */
  poll() {
    const { gl, waiting, parallel } = this;
    for (let i = waiting.length - 1; i >= 0; i--) {
      const entry = waiting[i];
      if (parallel && !gl.getProgramParameter(entry.program, parallel.COMPLETION_STATUS_KHR)) continue;
      waiting.splice(i, 1);
      this.#finish(entry);
      // Here finishing one may mean compiling it, on this thread. The others wait for the next frame.
      if (!parallel) break;
    }
    return waiting.length;
  }

  #finish(entry) {
    const { gl } = this;
    const { program, vertex, fragment, key } = entry;
    if (gl.getProgramParameter(program, gl.LINK_STATUS)) {
      for (const [name, binding] of BLOCKS) {
        const index = gl.getUniformBlockIndex(program, name);
        if (index !== gl.INVALID_INDEX) gl.uniformBlockBinding(program, index, binding);
      }
      const noise = gl.getUniformLocation(program, 'u_noise');
      if (noise) {
        gl.useProgram(program);
        gl.uniform1i(noise, 1);
      }
      entry.ready = program;
    } else if (!gl.isContextLost()) {
      const log = [vertex, fragment].map((s) => gl.getShaderInfoLog(s)).concat(gl.getProgramInfoLog(program));
      console.error(`Shader ${key} failed: ${log.filter(Boolean).join('\n')}`);
    }
    gl.deleteShader(vertex);
    gl.deleteShader(fragment);
  }

  /** Waits for every started program, but not forever: a slow driver should not hold a session. */
  async settle(ms) {
    const end = performance.now() + ms;
    while (this.poll() > 0 && performance.now() < end) await new Promise((r) => setTimeout(r, 4));
  }
}
