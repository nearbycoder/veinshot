// Textures by id. A source is an ImageBitmap (or canvas), or `{ format, width, height, levels }`
// with a WebGL enum for a format. An id with nothing loaded yet reads as white, so its material shows its plain
// colour. Row 0 of a source is at v = 0; loaders flip whatever needs flipping.
import * as abi from '../abi.js';
import { NOISE_SIZE, noisePixels } from '../noise.js';

/** The font, which all experiences share, and what the host draws over them. */
export const isShared = (id) => id === abi.TEX_FONT || id >= abi.TEX_OVERLAY;

const COMPRESSED = ['astc', 'etc', 's3tc', 's3tc_srgb'].map((n) => `WEBGL_compressed_texture_${n}`)
  .concat('EXT_texture_compression_bptc');

export class Textures {
  constructor(gl, fontUrl) {
    this.fontUrl = fontUrl;
    this.fontAsked = false;
    this.sources = [];
    this.create(gl);
  }

  /** Makes GPU objects, at first use and again after a lost context. */
  create(gl) {
    this.gl = gl;
    this.handles = [];
    this.sizes = [];
    this.noise = null;
    for (const name of COMPRESSED) gl.getExtension(name);
    this.aniso = gl.getExtension('EXT_texture_filter_anisotropic');
    this.white = gl.createTexture();
    gl.activeTexture(gl.TEXTURE0);
    gl.bindTexture(gl.TEXTURE_2D, this.white);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, 1, 1, 0, gl.RGBA, gl.UNSIGNED_BYTE, new Uint8Array([255, 255, 255, 255]));
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
    for (let id = 0; id < this.sources.length; id++) {
      // A source its owner has closed has no width. It stays white until it is set again.
      if (this.sources[id]?.width) this.#upload(id, this.sources[id]);
    }
  }

  set(id, source) {
    this.sources[id] = source;
    this.#upload(id, source);
  }

  /** Frees every texture but those that don't belong to an experience. */
  reset() {
    for (let id = 0; id < this.handles.length; id++) {
      if (!isShared(id) && this.handles[id]) this.gl.deleteTexture(this.handles[id]);
    }
    for (const list of [this.handles, this.sizes, this.sources]) list.forEach((_, id) => { if (!isShared(id)) delete list[id]; });
  }

  /** Ids that were set once but have nothing to upload from. */
  missing() {
    return this.sources.flatMap((source, id) => (source && !source.width ? [id] : []));
  }

  /** Makes the pattern that surfaces share, the first time a material asks for it. */
  needNoise() {
    if (this.noise) return;
    const { gl } = this;
    this.noise = gl.createTexture();
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA8, NOISE_SIZE, NOISE_SIZE, 0, gl.RGBA, gl.UNSIGNED_BYTE, noisePixels());
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR);
    if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    gl.generateMipmap(gl.TEXTURE_2D);
    gl.activeTexture(gl.TEXTURE0);
  }

  /** It has a unit of its own, so a frame binds it once. */
  bindNoise() {
    if (!this.noise) return;
    const { gl } = this;
    gl.activeTexture(gl.TEXTURE1);
    gl.bindTexture(gl.TEXTURE_2D, this.noise);
  }

  get(id) {
    return this.handles[id] ?? this.white;
  }

  get font() {
    return this.handles[abi.TEX_FONT] ?? null;
  }

  /** Fetches the font once. Text stays invisible until it arrives. */
  async loadFont() {
    if (this.fontAsked || this.font) return;
    this.fontAsked = true;
    try {
      const response = await fetch(this.fontUrl);
      if (!response.ok) return;
      const options = { premultiplyAlpha: 'none', colorSpaceConversion: 'none' };
      const image = await createImageBitmap(await response.blob(), options);
      if (!this.font) this.set(abi.TEX_FONT, image);
    } catch {
      // Offline or not a picture: everything but text still works.
    }
  }

  #upload(id, source) {
    const { gl } = this;
    const levels = source.levels;
    const font = id === abi.TEX_FONT;
    const { width, height } = source;
    const format = levels ? source.format : font ? gl.R8 : gl.SRGB8_ALPHA8;
    // In smaller mips of the font, neighbouring glyphs run together.
    const mips = levels ? levels.length : Math.min(32 - Math.clz32(Math.max(width, height)), font ? 4 : 32);

    // A canvas or video set again keeps its storage; anything else gets a new texture, because
    // immutable storage can't be resized.
    const size = `${width}x${height}x${mips}x${format}`;
    gl.activeTexture(gl.TEXTURE0);
    if (this.handles[id] && this.sizes[id] === size) {
      gl.bindTexture(gl.TEXTURE_2D, this.handles[id]);
    } else {
      if (this.handles[id]) gl.deleteTexture(this.handles[id]);
      this.handles[id] = gl.createTexture();
      this.sizes[id] = size;
      gl.bindTexture(gl.TEXTURE_2D, this.handles[id]);
      gl.texStorage2D(gl.TEXTURE_2D, mips, format, width, height);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, mips > 1 ? gl.LINEAR_MIPMAP_LINEAR : gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      const wrap = font ? gl.CLAMP_TO_EDGE : gl.REPEAT;
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, wrap);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, wrap);
      // Enough for a floor or a slanted panel. A Quest 2 pays for every further step.
      if (this.aniso) gl.texParameterf(gl.TEXTURE_2D, this.aniso.TEXTURE_MAX_ANISOTROPY_EXT, 2);
    }

    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
    gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
    if (!levels) {
      gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, font ? gl.RED : gl.RGBA, gl.UNSIGNED_BYTE, source);
      gl.generateMipmap(gl.TEXTURE_2D);
      return;
    }
    const plain = format === gl.RGBA8 || format === gl.SRGB8_ALPHA8 || format === gl.R8;
    const layout = format === gl.R8 ? gl.RED : gl.RGBA;
    for (let i = 0; i < mips; i++) {
      const data = levels[i].data ?? levels[i];
      const w = Math.max(1, width >> i);
      const h = Math.max(1, height >> i);
      if (plain) gl.texSubImage2D(gl.TEXTURE_2D, i, 0, 0, w, h, layout, gl.UNSIGNED_BYTE, data);
      else gl.compressedTexSubImage2D(gl.TEXTURE_2D, i, 0, 0, w, h, format, data);
    }
  }
}
