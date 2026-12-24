// Real-world depth in one form, whichever way the headset provides it. For a later occlusion pass:
// nothing here draws.

/**
 * What to ask for at session start. A GPU texture costs no copy, so it comes first. Chromium's
 * Android XR backend only offers `cpu-optimized` and takes the first format in the list
 * (device/vr/openxr/android/openxr_depth_sensor_android.cc), so `float32` leads.
 */
export const DEPTH_INIT = {
  usagePreference: ['gpu-optimized', 'cpu-optimized'],
  dataFormatPreference: ['float32', 'unsigned-short', 'luminance-alpha'],
};

/**
 * `null` when the session has no depth. Otherwise `read(frame, view, index)` returns this view's
 * depth, or `null` if there is none this frame. The record is reused, so don't keep it:
 *
 *   width, height     size of one view's map
 *   data              CPU: Float32Array or Uint16Array, row by row. GPU: null
 *   texture           GPU: WebGLTexture. CPU: null
 *   array, layer      whether `texture` is an array, and this view's layer in it
 *   format            'float32' or 'unsigned-short'; 'luminance-alpha' is the same 16-bit numbers
 *   metersPerUnit     metres = stored value * metersPerUnit
 *   uvFromView        Float32Array(16), column-major: view coordinates (0..1, origin top left) to
 *                     map coordinates
 *   near, far         0 unless the browser gives the map its own planes. When near is set, `texture`
 *                     holds window-space depth rather than distance, and metersPerUnit does not
 *                     apply: metres = near / (1 - value) for an infinite far plane. Quest Browser
 *                     does this, going by three.js and Meta's emulator; the specification does not
 *                     describe it, and it is unverified on a device.
 */
export function createDepth(session, gl = null) {
  let usage;
  let format;
  try {
    // Both throw on a session without depth.
    usage = session.depthUsage;
    format = session.depthDataFormat;
  } catch {
    return null;
  }
  if (!usage) return null;
  const onGpu = usage === 'gpu-optimized';
  if (onGpu && (!gl || !globalThis.XRWebGLBinding)) return null;
  const binding = onGpu ? new XRWebGLBinding(session, gl) : null;
  const Numbers = format === 'float32' ? Float32Array : Uint16Array;
  const record = () => ({
    width: 0, height: 0, data: null, texture: null, array: false, layer: 0, metersPerUnit: 1,
    format: format === 'float32' ? format : 'unsigned-short', uvFromView: null, near: 0, far: 0,
  });
  const records = [record(), record()];

  return {
    usage,
    read(frame, view, index) {
      const info = onGpu ? binding.getDepthInformation(view) : frame.getDepthInformation(view);
      if (!info) return null;
      const r = records[index];
      r.width = info.width;
      r.height = info.height;
      r.metersPerUnit = info.rawValueToMeters;
      r.uvFromView = info.normDepthBufferFromNormView.matrix;
      if (onGpu) {
        r.texture = info.texture;
        r.array = info.textureType === 'texture-array';
        r.layer = info.imageIndex ?? 0;
        r.near = info.depthNear ?? 0;
        r.far = info.depthFar ?? 0;
      } else {
        // The browser makes a new buffer each frame, so this view has to be new too.
        r.data = new Numbers(info.data);
      }
      return r;
    },
  };
}
