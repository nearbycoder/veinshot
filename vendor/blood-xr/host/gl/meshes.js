// Mesh storage. Positions get their own buffer because a tiled GPU reads only them when it sorts
// triangles into tiles; normals pack into 4 bytes, and small meshes use 16-bit indices. A vertex
// takes 24 bytes rather than 32.
import * as abi from '../abi.js';

const INSTANCE_BYTES = abi.INSTANCE_STRIDE * 4;
const snorm10 = (v) => Math.round(Math.max(-1, Math.min(1, v)) * 511) & 1023;

export class Mesh {
  constructor(gl, instanceBuffers) {
    this.count = 0;
    this.type = gl.UNSIGNED_SHORT;
    this.position = null;
    this.surface = null;
    this.index = null;
    this.create(gl, instanceBuffers);
  }

  /** Makes GPU objects, at first use and again after a lost context. */
  create(gl, instanceBuffers) {
    this.positionBuffer = gl.createBuffer();
    this.surfaceBuffer = gl.createBuffer();
    this.indexBuffer = gl.createBuffer();
    // One VAO per instance buffer, each remembering where its instances started, so a draw whose
    // offset has not moved costs one bind.
    this.vaos = instanceBuffers.map((instances) => {
      const vao = gl.createVertexArray();
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
      gl.vertexAttribPointer(0, 3, gl.FLOAT, false, 12, 0);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceBuffer);
      gl.vertexAttribPointer(1, 4, gl.INT_2_10_10_10_REV, true, 12, 0);
      gl.vertexAttribPointer(2, 2, gl.FLOAT, false, 12, 4);
      gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
      gl.bindBuffer(gl.ARRAY_BUFFER, instances);
      pointInstances(gl, 0);
      for (let slot = 0; slot < 7; slot++) gl.enableVertexAttribArray(slot);
      for (let slot = 3; slot < 7; slot++) gl.vertexAttribDivisor(slot, 1);
      return vao;
    });
    this.firsts = new Int32Array(instanceBuffers.length);
    this.morphing = false;
    gl.bindVertexArray(null);
    if (this.position) this.#upload(gl);
  }

  /** Repacks and uploads. The packed copy stays, so a lost context can be restored. */
  set(gl, vertices, indices) {
    const n = vertices.length / abi.VERTEX_STRIDE;
    if (this.position?.length !== n * 3) {
      this.position = new Float32Array(n * 3);
      this.surface = new Float32Array(n * 3);
    }
    const { position, surface } = this;
    const bits = new Uint32Array(surface.buffer);
    for (let i = 0, v = 0, o = 0; i < n; i++, v += abi.VERTEX_STRIDE, o += 3) {
      position[o] = vertices[v];
      position[o + 1] = vertices[v + 1];
      position[o + 2] = vertices[v + 2];
      bits[o] = snorm10(vertices[v + 3]) | (snorm10(vertices[v + 4]) << 10) | (snorm10(vertices[v + 5]) << 20);
      surface[o + 1] = vertices[v + 6];
      surface[o + 2] = vertices[v + 7];
    }
    const small = n <= 65535;
    this.index = small ? new Uint16Array(indices) : new Uint32Array(indices);
    this.type = small ? gl.UNSIGNED_SHORT : gl.UNSIGNED_INT;
    this.count = indices.length;
    this.#upload(gl);
  }

  /**
   * Points the last two attributes at the second half of the vertices, where a mesh with `MATF_MORPH`
   * keeps its other shape. Only the first draw after an upload has anything to do.
   */
  morph(gl) {
    if (this.morphing) return;
    this.morphing = true;
    const half = (this.position.length / 6) * 12;
    for (const vao of this.vaos) {
      gl.bindVertexArray(vao);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
      gl.vertexAttribPointer(7, 3, gl.FLOAT, false, 12, half);
      gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceBuffer);
      gl.vertexAttribPointer(8, 4, gl.INT_2_10_10_10_REV, true, 12, half);
      gl.enableVertexAttribArray(7);
      gl.enableVertexAttribArray(8);
    }
  }

  /** Gives everything back to the GPU. */
  free(gl) {
    for (const vao of this.vaos) gl.deleteVertexArray(vao);
    gl.deleteBuffer(this.positionBuffer);
    gl.deleteBuffer(this.surfaceBuffer);
    gl.deleteBuffer(this.indexBuffer);
  }

  // Fresh storage each time: a mesh being replaced may still be in use by the last frame.
  #upload(gl) {
    this.morphing = false;
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.positionBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.position, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ARRAY_BUFFER, this.surfaceBuffer);
    gl.bufferData(gl.ARRAY_BUFFER, this.surface, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, this.indexBuffer);
    gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, this.index, gl.STATIC_DRAW);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
  }
}

/**
 * A mesh rewritten every frame or so. It is uploaded as it comes, 32 bytes a vertex: packing would
 * cost more than the memory it saves. It keeps a few copies and writes the one used longest ago, so
 * it never waits for a frame the GPU is still drawing.
 */
export class StreamMesh {
  constructor(gl, instanceBuffers) {
    this.count = 0;
    this.type = gl.UNSIGNED_INT;
    this.turn = 0;
    this.vertices = null;
    this.indices = null;
    this.words = 0;
    this.create(gl, instanceBuffers);
  }

  create(gl, instanceBuffers) {
    this.copies = instanceBuffers.map(() => {
      const vertexBuffer = gl.createBuffer();
      const indexBuffer = gl.createBuffer();
      const vaos = instanceBuffers.map((instances) => {
        const vao = gl.createVertexArray();
        gl.bindVertexArray(vao);
        gl.bindBuffer(gl.ARRAY_BUFFER, vertexBuffer);
        const bytes = abi.VERTEX_STRIDE * 4;
        gl.vertexAttribPointer(0, 3, gl.FLOAT, false, bytes, 0);
        gl.vertexAttribPointer(1, 3, gl.FLOAT, false, bytes, 12);
        gl.vertexAttribPointer(2, 2, gl.FLOAT, false, bytes, 24);
        gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, indexBuffer);
        gl.bindBuffer(gl.ARRAY_BUFFER, instances);
        pointInstances(gl, 0);
        for (let slot = 0; slot < 7; slot++) gl.enableVertexAttribArray(slot);
        for (let slot = 3; slot < 7; slot++) gl.vertexAttribDivisor(slot, 1);
        return vao;
      });
      return { vertexBuffer, indexBuffer, vaos, firsts: new Int32Array(instanceBuffers.length), vertexBytes: 0, indexBytes: 0 };
    });
    gl.bindVertexArray(null);
    this.#use(this.copies[0]);
    // After a lost context, what was last sent is still in the module's memory.
    if (this.vertices?.length) this.set(gl, this.vertices, this.words, this.indices, this.count);
    else this.count = 0;
  }

  /** Gives everything back to the GPU. */
  free(gl) {
    for (const { vaos, vertexBuffer, indexBuffer } of this.copies) {
      for (const vao of vaos) gl.deleteVertexArray(vao);
      gl.deleteBuffer(vertexBuffer);
      gl.deleteBuffer(indexBuffer);
    }
  }

  #use(copy) {
    this.vaos = copy.vaos;
    this.firsts = copy.firsts;
  }

  /** Sends the first `words` of `vertices` and the first `count` of `indices`. Makes no objects. */
  set(gl, vertices, words, indices, count) {
    this.vertices = vertices;
    this.indices = indices;
    this.words = words;
    this.count = count;
    if (count === 0) return;
    this.turn = (this.turn + 1) % this.copies.length;
    const copy = this.copies[this.turn];
    gl.bindVertexArray(null);
    gl.bindBuffer(gl.ARRAY_BUFFER, copy.vertexBuffer);
    if (copy.vertexBytes !== vertices.byteLength) {
      copy.vertexBytes = vertices.byteLength;
      gl.bufferData(gl.ARRAY_BUFFER, copy.vertexBytes, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, vertices, 0, words);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, copy.indexBuffer);
    if (copy.indexBytes !== indices.byteLength) {
      copy.indexBytes = indices.byteLength;
      gl.bufferData(gl.ELEMENT_ARRAY_BUFFER, copy.indexBytes, gl.DYNAMIC_DRAW);
    }
    gl.bufferSubData(gl.ELEMENT_ARRAY_BUFFER, 0, indices, 0, count);
    gl.bindBuffer(gl.ELEMENT_ARRAY_BUFFER, null);
    this.#use(copy);
  }
}

/** Aims the bound VAO's instance attributes at instance `first` of the bound array buffer. */
export function pointInstances(gl, first) {
  const at = first * INSTANCE_BYTES;
  gl.vertexAttribPointer(3, 3, gl.FLOAT, false, INSTANCE_BYTES, at + abi.INST_POS * 4);
  gl.vertexAttribPointer(4, 4, gl.UNSIGNED_BYTE, true, INSTANCE_BYTES, at + abi.INST_COLOR * 4);
  gl.vertexAttribPointer(5, 4, gl.FLOAT, false, INSTANCE_BYTES, at + abi.INST_ROT * 4);
  gl.vertexAttribPointer(6, 4, gl.FLOAT, false, INSTANCE_BYTES, at + abi.INST_SCALE * 4);
}
