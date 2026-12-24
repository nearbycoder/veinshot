// Where an immersive frame is drawn. Both targets render straight into the headset's own buffer: an
// intermediate one would lose foveation and MSAA.
//
// `ArrayTarget` draws both eyes in one pass into a texture array. `PairTarget` is the fallback, two
// passes side by side in one framebuffer.

/** Multiview entry points, the MSAA-capable extension first. */
export function multiviewSupport(gl) {
  const oculus = gl.getExtension('OCULUS_multiview');
  if (oculus) return { ext: oculus, msaa: true };
  const ovr = gl.getExtension('OVR_multiview2');
  return ovr ? { ext: ovr, msaa: false } : null;
}

/** Picks the best target a session allows. */
export function createTarget(gl, session, options) {
  const features = session.enabledFeatures;
  const layers = globalThis.XRWebGLBinding && (!features || features.includes('layers'));
  const support = layers && options.multiview ? multiviewSupport(gl) : null;
  if (support) {
    try {
      return new ArrayTarget(gl, session, support, options);
    } catch (error) {
      // Layers can be promised by the browser and refused by the runtime.
      console.warn(`Drawing each eye separately: ${error.message}`);
    }
  }
  return new PairTarget(gl, session, options);
}

export class ArrayTarget {
  constructor(gl, session, support, { scale, samples, depth }) {
    this.gl = gl;
    this.multiview = true;
    this.ext = support.ext;
    this.samples = support.msaa ? Math.min(samples, gl.getParameter(gl.MAX_SAMPLES)) : 0;
    if (this.samples < 2) this.samples = 0;
    this.binding = new XRWebGLBinding(session, gl);
    const init = {
      textureType: 'texture-array',
      colorFormat: gl.RGBA8,
      // Always the headset's own depth. Quest Browser gives a layer without any when asked, calls a
      // framebuffer with ours complete, and then refuses every draw: a black screen on a Quest 3.
      depthFormat: gl.DEPTH_COMPONENT24,
      scaleFactor: scale,
      // We clear at the start of the pass; a second clear would be another trip to memory.
      clearOnAccess: false,
    };
    this.layer = this.binding.createProjectionLayer(init);
    if ((this.layer.textureArrayLength ?? 2) !== 2) {
      this.layer.destroy?.();
      throw new Error('the headset did not give one layer per eye.');
    }
    this.wantsDepth = depth;
    this.keepDepth = false;
    this.framebuffer = null;
    this.ownDepth = null;
    /** True when the first view belongs to the second layer. */
    this.swapped = false;
    session.updateRenderState({ layers: [this.layer] });
  }

  isActive(session) {
    return session.renderState.layers?.[0] === this.layer;
  }

  /** Binds and sets the viewport. The colour texture is only valid during this frame. */
  bind(pose) {
    const { gl } = this;
    const { views } = pose;
    const image = this.binding.getViewSubImage(this.layer, views[0]);
    // Both eyes share the texture, but asking is what applies a view's requested viewport scale.
    if (views.length > 1) this.binding.getViewSubImage(this.layer, views[1]);
    this.swapped = image.imageIndex === 1;
    if (this.framebuffer === null) this.#create(image, pose);
    else gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.framebuffer);
    this.#attach(gl.COLOR_ATTACHMENT0, image.colorTexture);
    if (image.depthStencilTexture) this.#attach(gl.DEPTH_ATTACHMENT, image.depthStencilTexture);
    const { viewport } = image;
    gl.viewport(viewport.x, viewport.y, viewport.width, viewport.height);
  }

  #attach(point, texture) {
    const { gl, ext, samples } = this;
    if (samples > 0) {
      ext.framebufferTextureMultisampleMultiviewOVR(gl.DRAW_FRAMEBUFFER, point, texture, 0, samples, 0, 2);
    } else {
      ext.framebufferTextureMultiviewOVR(gl.DRAW_FRAMEBUFFER, point, texture, 0, 0, 2);
    }
  }

  #create(image, pose) {
    const { gl, layer } = this;
    this.framebuffer = gl.createFramebuffer();
    gl.bindFramebuffer(gl.DRAW_FRAMEBUFFER, this.framebuffer);
    if (!image.depthStencilTexture) {
      const width = image.colorTextureWidth ?? image.textureWidth ?? layer.textureWidth;
      const height = image.colorTextureHeight ?? image.textureHeight ?? layer.textureHeight;
      this.ownDepth = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, this.ownDepth);
      gl.texStorage3D(gl.TEXTURE_2D_ARRAY, 1, gl.DEPTH_COMPONENT24, width, height, 2);
      gl.bindTexture(gl.TEXTURE_2D_ARRAY, null);
      this.#attach(gl.DEPTH_ATTACHMENT, this.ownDepth);
    }
    this.keepDepth = this.wantsDepth && Boolean(image.depthStencilTexture) && !layer.ignoreDepthValues;
    this.#attach(gl.COLOR_ATTACHMENT0, image.colorTexture);
    // Asked once: the answer costs a round trip to the GPU process.
    const status = gl.checkFramebufferStatus(gl.DRAW_FRAMEBUFFER);
    if (status === gl.FRAMEBUFFER_COMPLETE || gl.isContextLost()) return;
    if (this.samples === 0) throw new Error(`The headset's buffer is incomplete (0x${status.toString(16)}).`);
    this.dispose(true);
    this.samples = 0;
    this.#create(image, pose);
  }

  /** Ends the pass. Depth is dropped before the tiles are written out. */
  end() {
    if (!this.keepDepth) this.gl.invalidateFramebuffer(this.gl.DRAW_FRAMEBUFFER, DEPTH);
  }

  dispose(keepLayer = false) {
    const { gl } = this;
    gl.deleteFramebuffer(this.framebuffer);
    gl.deleteTexture(this.ownDepth);
    this.framebuffer = this.ownDepth = null;
    if (!keepLayer) this.layer.destroy?.();
  }
}

export class PairTarget {
  constructor(gl, session, { scale, samples, depth }) {
    this.gl = gl;
    this.multiview = false;
    this.swapped = false;
    this.layer = new XRWebGLLayer(session, gl, {
      antialias: samples > 1,
      alpha: true,
      depth: true,
      stencil: false,
      ignoreDepthValues: !depth,
      framebufferScaleFactor: scale,
    });
    // The browser chooses the count; the attribute only says whether there is any.
    this.samples = this.layer.antialias ? 4 : 0;
    try {
      session.updateRenderState({ baseLayer: this.layer });
    } catch {
      // A session that was granted layers takes this one only as one of them.
      session.updateRenderState({ layers: [this.layer] });
    }
  }

  isActive({ renderState }) {
    return renderState.baseLayer === this.layer || renderState.layers?.[0] === this.layer;
  }

  bind() {
    this.gl.bindFramebuffer(this.gl.FRAMEBUFFER, this.layer.framebuffer);
  }

  viewport(view) {
    const v = this.layer.getViewport(view);
    this.gl.viewport(v.x, v.y, v.width, v.height);
  }

  // The browser owns this framebuffer and drops its depth itself when `ignoreDepthValues` is set.
  end() {}

  dispose() {}
}

const DEPTH = [0x8d00]; // DEPTH_ATTACHMENT
