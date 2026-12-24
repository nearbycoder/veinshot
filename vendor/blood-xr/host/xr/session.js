// Opens and closes headset sessions, and hides what each browser refuses, lacks or names its own way.
import * as abi from '../abi.js';
import { DEPTH_INIT } from './depth.js';
import { askFormFactors, detectProfile } from './profiles.js';

const EYE_HEIGHT = 1.6;

/** Why a session didn't open. `message` is fit to show; `code` is for branching. */
export class SessionError extends Error {
  /**
   * 'renderer' means the headset works but not with this renderer: try again with a WebGL2 one.
   * @param {'unsupported'|'insecure'|'no-headset'|'renderer'|'denied'|'gesture'|'busy'|'ended'|'failed'} code
   */
  constructor(code, message, cause) {
    super(message, { cause });
    this.name = 'SessionError';
    this.code = code;
  }
}

/** Whether each kind of session can start here. Never rejects. */
export async function supportedModes() {
  const { xr } = navigator;
  if (!xr) return { vr: false, ar: false };
  // Asked now so the answer is ready by the time someone presses the button.
  askFormFactors();
  const can = (mode) => xr.isSessionSupported(mode).then(Boolean, () => false);
  const [vr, ar] = await Promise.all([can('immersive-vr'), can('immersive-ar')]);
  return { vr, ar };
}

/**
 * The options for `requestSession`. Android XR asks the person about each permission separately, so
 * a feature is only named when the experience wants it and this mode can grant it.
 */
export function sessionInit({ mode, wants = 0, renderer = null, features = [], foveation = 0, quest = false }) {
  const optional = ['local-floor', 'layers'];
  const init = { optionalFeatures: optional };
  if (wants & abi.WANT_HANDS) optional.push('hand-tracking');
  if (wants & abi.WANT_ANCHORS) optional.push('anchors');
  if (mode === 'immersive-ar') {
    if (wants & abi.WANT_PLANES) optional.push('plane-detection');
    if (wants & abi.WANT_LIGHT) optional.push('light-estimation');
    if (wants & abi.WANT_DEPTH) {
      optional.push('depth-sensing');
      init.depthSensing = DEPTH_INIT;
    }
  }
  if (quest && foveation > 0) {
    // Quest Browser's way to foveate from the first frame:
    // developers.meta.com/horizon/documentation/web/webxr-ffr
    const level = foveation > 0.67 ? 'high' : foveation > 0.34 ? 'medium' : 'low';
    optional.push(`${level}-fixed-foveation-level`);
  }
  for (const feature of features) if (!optional.includes(feature)) optional.push(feature);
  // Without these the renderer has nothing to draw into, so they can't be optional.
  const required = renderer?.sessionFeatures ?? [];
  if (required.length) init.requiredFeatures = [...required];
  return init;
}

/**
 * The rate to run at. An experience tuned for a rate gets the closest one on offer, or the faster of
 * two equally close. Otherwise it gets the fastest up to `maxHz`.
 */
export function chooseFrameRate(rates, targetHz = 0, maxHz = Infinity) {
  let best = 0;
  let fastest = 0;
  for (const hz of rates) {
    if (targetHz) {
      const gain = Math.abs(best - targetHz) - Math.abs(hz - targetHz);
      if (!best || gain > 0 || (gain === 0 && hz > best)) best = hz;
    } else if (hz <= maxHz && hz > best) {
      best = hz;
    }
    fastest = Math.max(fastest, hz);
  }
  return best || fastest;
}

const wrongRenderer = (cause) => new SessionError(
  'renderer', 'This headset\'s browser cannot show this renderer.', cause,
);

async function explain(error, mode, init) {
  const { name } = error;
  const kind = mode === 'immersive-ar' ? 'mixed reality' : 'VR';
  if (name === 'SecurityError') {
    return new SessionError('gesture', `Press the button to enter ${kind}.`, error);
  }
  if (name === 'InvalidStateError') {
    return new SessionError('busy', 'A headset session is already open.', error);
  }
  // Chromium reports a refused permission as NotSupportedError, the same as having no headset, so
  // ask again whether the mode works to tell them apart.
  const supported = await navigator.xr.isSessionSupported(mode).catch(() => false);
  // It is also how a missing required feature looks. If it was a permission after all, trying again
  // without the feature says so.
  if (name === 'NotSupportedError' && supported && init.requiredFeatures) return wrongRenderer(error);
  if (name === 'NotAllowedError' || (name === 'NotSupportedError' && supported)) {
    return new SessionError(
      'denied', `The browser did not allow ${kind}. Check this site's permissions, then try again.`, error,
    );
  }
  if (!supported) return new SessionError('no-headset', `No headset that can show ${kind} was found.`, error);
  return new SessionError('failed', `The headset could not start ${kind}: ${error.message}`, error);
}

/** Resolves to the session and the options that worked. */
async function requestSession(mode, init) {
  try {
    return { session: await navigator.xr.requestSession(mode, init), asked: init };
  } catch (error) {
    // Optional features should never fail a session, but a browser that doesn't know a depth
    // setting throws a TypeError. Asking again after any other error could prompt someone twice.
    if (!(error instanceof TypeError) || !init.depthSensing) throw await explain(error, mode, init);
  }
  const { depthSensing, ...rest } = init;
  rest.optionalFeatures = init.optionalFeatures.filter((f) => f !== 'depth-sensing');
  try {
    return { session: await navigator.xr.requestSession(mode, rest), asked: rest };
  } catch (error) {
    throw await explain(error, mode, rest);
  }
}

async function floorSpace(session) {
  try {
    return { space: await session.requestReferenceSpace('local-floor'), floorGuessed: false };
  } catch {
    // `local` starts near the eyes, so put the floor a standing person's eye height below it.
    const local = await session.requestReferenceSpace('local');
    return { space: local.getOffsetReferenceSpace(new XRRigidTransform({ y: -EYE_HEIGHT })), floorGuessed: true };
  }
}

/**
 * Opens a session and gives it to the renderer. Call it straight from a click, before awaiting
 * anything, or the browser will refuse. Rejects with a `SessionError`.
 *
 * `features` adds feature names that no `WANT_*` covers, such as 'mesh-detection', 'hit-test' or
 * 'space-warp'. `onVisibility(visible)` runs when a system menu covers the experience or leaves it.
 * `onEnd()` runs once however the session ends, after the renderer has let go of it.
 */
export async function openSession({
  mode = 'immersive-vr', wants = 0, renderer = null, targetHz = 0, features = [], onVisibility, onEnd,
}) {
  if (!globalThis.isSecureContext) {
    throw new SessionError('insecure', 'Headsets only work on pages served over HTTPS.');
  }
  if (!navigator.xr) throw new SessionError('unsupported', 'This browser cannot open a headset session.');

  // Known before asking, so the click is still good for another try.
  if (renderer?.capabilities?.xr === false) throw wrongRenderer();

  const early = detectProfile();
  const init = sessionInit({
    mode, wants, renderer, features, foveation: early.foveation, quest: early.device === abi.DEVICE_QUEST,
  });
  const { session, asked } = await requestSession(mode, init);
  const granted = session.enabledFeatures;

  let ended = false;
  let bound = false;
  let hz = session.frameRate || 0;
  const over = new Promise((done) => {
    session.addEventListener('end', () => {
      ended = true;
      if (bound) renderer.unbindSession();
      done();
    }, { once: true });
  });

  try {
    if (granted && init.requiredFeatures?.some((f) => !granted.includes(f))) throw wrongRenderer();
    await askFormFactors();
    const profile = detectProfile(session);
    let { device } = profile;
    const { space, floorGuessed } = await floorSpace(session);
    if (renderer) {
      await renderer.bindSession(session, {
        scale: profile.scale, foveation: profile.foveation, samples: profile.samples,
      });
      // An end that arrived while binding found nothing to unbind.
      if (ended) renderer.unbindSession();
      bound = true;
    }
    if (ended) throw new SessionError('ended', 'The session closed while it was starting.');

    const xr = {
      session,
      space,
      /** One of `MODE_*`. */
      mode: mode === 'immersive-ar' ? abi.MODE_AR : abi.MODE_VR,
      profile,
      /** What the browser granted, or what was asked for if it is too old to say. */
      features: new Set(granted ?? [...(asked.requiredFeatures ?? []), ...asked.optionalFeatures]),
      /** True when the floor's height is an assumption. */
      floorGuessed,
      /** True when `XRView.projectionMatrix` maps depth to 0..1, as it does in a WebGPU session. */
      zeroToOne: renderer?.kind === 'webgpu',
      visible: session.visibilityState === 'visible',
      /** Set by `createQuality` from frame timing. */
      measuredHz: 0,
      /** One of `DEVICE_*`. Gets surer once a controller or hand connects. */
      get device() { return device; },
      /** What the browser reports, else what was measured, else 0. */
      get refreshHz() { return hz || xr.measuredHz; },
      get ended() { return ended; },
      /** Resolves once the session is over, however it ends. */
      over,
      /** Resolves once the session is over. Safe to call twice. */
      async end() {
        if (!ended) await session.end().catch(() => {});
        await over;
      },
    };

    session.addEventListener('visibilitychange', () => {
      xr.visible = session.visibilityState === 'visible';
      onVisibility?.(xr.visible);
    });
    session.addEventListener('inputsourceschange', () => {
      const seen = detectProfile(session).device;
      if (seen !== abi.DEVICE_UNKNOWN) device = seen;
    });
    session.addEventListener('frameratechange', () => {
      hz = session.frameRate || hz;
    });
    over.then(() => onEnd?.());

    const rates = session.supportedFrameRates;
    if (rates?.length && session.updateTargetFrameRate) {
      const wanted = chooseFrameRate(rates, targetHz, profile.maxHz);
      if (wanted !== session.frameRate) {
        // Not awaited: the first frame shouldn't wait for the display, and a refusal, for example
        // to save power, leaves the rate as it was.
        session.updateTargetFrameRate(wanted).then(() => { hz = session.frameRate || wanted; }, () => {});
      }
    }
    return xr;
  } catch (error) {
    if (!ended) await session.end().catch(() => {});
    throw error instanceof SessionError ? error : new SessionError('failed', `The headset could not start: ${error.message}`, error);
  }
}
