import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../abi.js';
import { chooseFrameRate, openSession, sessionInit, supportedModes } from './session.js';

const ALL = abi.WANT_HANDS | abi.WANT_PLANES | abi.WANT_DEPTH | abi.WANT_LIGHT | abi.WANT_ANCHORS;

class FakeSession extends EventTarget {
  visibilityState = 'visible';
  environmentBlendMode = 'opaque';
  inputSources = [];
  spaces = ['local', 'local-floor'];
  async requestReferenceSpace(type) {
    if (!this.spaces.includes(type)) throw new DOMException('no', 'NotSupportedError');
    return { type, getOffsetReferenceSpace: (offset) => ({ type, offset }) };
  }
  async end() { this.dispatchEvent(new Event('end')); }
}

function browser(xr, more = {}) {
  Object.defineProperty(globalThis, 'navigator', { value: { userAgent: '', xr, ...more }, configurable: true });
  globalThis.isSecureContext = more.secure ?? true;
  globalThis.XRRigidTransform = class { constructor(position) { this.position = position; } };
}

const refusing = (error, supported = true) => ({
  isSessionSupported: async () => supported,
  requestSession: async () => { throw error; },
});

const code = (promise) => promise.then(() => 'opened', (e) => e.code);

test('only wanted features are asked for', () => {
  assert.deepEqual(sessionInit({ mode: 'immersive-vr' }), { optionalFeatures: ['local-floor', 'layers'] });
  const vr = sessionInit({ mode: 'immersive-vr', wants: ALL });
  assert.deepEqual(vr.optionalFeatures, ['local-floor', 'layers', 'hand-tracking', 'anchors']);
  assert.equal(vr.depthSensing, undefined);
  const ar = sessionInit({ mode: 'immersive-ar', wants: ALL });
  assert.deepEqual(ar.optionalFeatures, [
    'local-floor', 'layers', 'hand-tracking', 'anchors', 'plane-detection', 'light-estimation', 'depth-sensing',
  ]);
  assert.ok(ar.depthSensing.usagePreference.length > 0);
});

test('Quest is told how strongly to foveate, others are not', () => {
  const has = (o) => sessionInit({ mode: 'immersive-vr', ...o }).optionalFeatures.filter((f) => f.includes('foveation'));
  assert.deepEqual(has({ foveation: 1, quest: false }), []);
  assert.deepEqual(has({ foveation: 0, quest: true }), []);
  assert.deepEqual(has({ foveation: 1 / 3, quest: true }), ['low-fixed-foveation-level']);
  assert.deepEqual(has({ foveation: 1, quest: true }), ['high-fixed-foveation-level']);
});

test('a session requires what its renderer needs', () => {
  assert.deepEqual(sessionInit({ mode: 'immersive-vr', renderer: { sessionFeatures: ['webgpu'] } }).requiredFeatures, ['webgpu']);
  assert.equal(sessionInit({ mode: 'immersive-vr', renderer: { kind: 'webgl2' } }).requiredFeatures, undefined);
});

test('the frame rate follows the experience, then the device', () => {
  const quest = new Float32Array([72, 80, 90, 120, 207]);
  assert.equal(chooseFrameRate(quest, 90), 90);
  assert.equal(chooseFrameRate(quest, 0, 120), 120);
  assert.equal(chooseFrameRate(quest, 0, 90), 90);
  assert.equal(chooseFrameRate([60, 72], 90), 72);
  assert.equal(chooseFrameRate([80, 100], 90), 100);
  assert.equal(chooseFrameRate([144], 0, 120), 144);
});

test('each failure says what went wrong', async () => {
  browser(undefined);
  assert.equal(await code(openSession({})), 'unsupported');
  assert.deepEqual(await supportedModes(), { vr: false, ar: false });
  browser(undefined, { secure: false });
  assert.equal(await code(openSession({})), 'insecure');
  browser(refusing(new DOMException('', 'NotSupportedError'), false));
  assert.equal(await code(openSession({})), 'no-headset');
  browser(refusing(new DOMException('', 'NotSupportedError'), true));
  assert.equal(await code(openSession({})), 'denied', 'how Chrome reports a refused permission');
  browser(refusing(new DOMException('', 'NotAllowedError')));
  assert.equal(await code(openSession({})), 'denied');
  browser(refusing(new DOMException('', 'SecurityError')));
  assert.equal(await code(openSession({})), 'gesture');
  browser(refusing(new DOMException('', 'InvalidStateError')));
  assert.equal(await code(openSession({})), 'busy');
  browser({ isSessionSupported: async () => { throw new DOMException('', 'SecurityError'); } });
  assert.deepEqual(await supportedModes(), { vr: false, ar: false });
});

test('a session the renderer cannot use is told apart, so the page can fall back', async () => {
  const bound = [];
  const gpu = {
    kind: 'webgpu', sessionFeatures: ['webgpu'], capabilities: { xr: true },
    bindSession: async () => bound.push('bind'), unbindSession() {},
  };
  const refused = () => new DOMException('', 'NotSupportedError');
  browser(refusing(refused()));
  assert.equal(await code(openSession({ renderer: gpu })), 'renderer');
  browser(refusing(refused(), false));
  assert.equal(await code(openSession({ renderer: gpu })), 'no-headset');
  browser(refusing(new DOMException('', 'NotAllowedError')));
  assert.equal(await code(openSession({ renderer: gpu })), 'denied');

  const session = new FakeSession();
  session.enabledFeatures = ['local-floor'];
  let ended = false;
  session.addEventListener('end', () => { ended = true; });
  let asked = 0;
  browser({ isSessionSupported: async () => true, requestSession: async () => { asked++; return session; } });
  assert.equal(await code(openSession({ renderer: gpu })), 'renderer');
  assert.ok(ended, 'the useless session is closed');
  assert.deepEqual(bound, []);
  assert.equal(await code(openSession({ renderer: { ...gpu, capabilities: { xr: false } } })), 'renderer');
  assert.equal(asked, 1, 'a renderer that knows it cannot does not use up the click');

  session.enabledFeatures = ['local-floor', 'webgpu'];
  const xr = await openSession({ renderer: gpu });
  assert.equal(xr.zeroToOne, true);
  await xr.end();
});

test('a browser that does not know the depth settings still opens, without depth', async () => {
  const asked = [];
  browser({
    isSessionSupported: async () => true,
    requestSession: async (mode, init) => {
      asked.push(init);
      if (init.depthSensing) throw new TypeError('unknown enum');
      return new FakeSession();
    },
  });
  const xr = await openSession({ mode: 'immersive-ar', wants: ALL });
  assert.equal(asked.length, 2);
  assert.ok(!asked[1].optionalFeatures.includes('depth-sensing'));
  assert.equal(xr.mode, abi.MODE_AR);
  assert.ok(!xr.features.has('depth-sensing'));
  await xr.end();
});

test('without a floor, one is placed a standing eye height down', async () => {
  const session = new FakeSession();
  session.spaces = ['local'];
  browser({ isSessionSupported: async () => true, requestSession: async () => session });
  const xr = await openSession({});
  assert.equal(xr.floorGuessed, true);
  assert.deepEqual(xr.space.offset.position, { y: -1.6 });
});

test('a refused frame rate leaves the session running', async () => {
  const session = new FakeSession();
  session.frameRate = 72;
  session.supportedFrameRates = new Float32Array([72, 90]);
  session.updateTargetFrameRate = async (hz) => {
    session.asked = hz;
    throw new DOMException('', 'InvalidStateError');
  };
  browser({ isSessionSupported: async () => true, requestSession: async () => session });
  const xr = await openSession({ targetHz: 90 });
  await new Promise(setImmediate);
  assert.equal(session.asked, 90);
  assert.equal(xr.refreshHz, 72);
});

test('an old browser that reports nothing gets the measured rate', async () => {
  browser({ isSessionSupported: async () => true, requestSession: async () => new FakeSession() });
  const xr = await openSession({ targetHz: 90 });
  assert.equal(xr.refreshHz, 0);
  xr.measuredHz = 72;
  assert.equal(xr.refreshHz, 72);
});

test('the renderer is always let go, whenever the session ends', async () => {
  const log = [];
  const renderer = { bindSession: async () => { log.push('bind'); }, unbindSession: () => log.push('unbind') };
  let session = new FakeSession();
  browser({ isSessionSupported: async () => true, requestSession: async () => session });
  const xr = await openSession({ renderer, onEnd: () => log.push('end') });
  await xr.end();
  await xr.end();
  assert.deepEqual(log, ['bind', 'unbind', 'end']);

  log.length = 0;
  session = new FakeSession();
  renderer.bindSession = async () => { log.push('bind'); await session.end(); };
  assert.equal(await code(openSession({ renderer })), 'ended');
  assert.deepEqual(log, ['bind', 'unbind']);

  session = new FakeSession();
  let ended = false;
  session.addEventListener('end', () => { ended = true; });
  renderer.bindSession = async () => { throw new Error('lost context'); };
  assert.equal(await code(openSession({ renderer })), 'failed');
  assert.ok(ended, 'a session with nothing to draw it is closed');
});

test('covering the experience is reported', async () => {
  const session = new FakeSession();
  const seen = [];
  browser({ isSessionSupported: async () => true, requestSession: async () => session });
  const xr = await openSession({ onVisibility: (v) => seen.push(v) });
  session.visibilityState = 'visible-blurred';
  session.dispatchEvent(new Event('visibilitychange'));
  assert.equal(xr.visible, false);
  session.visibilityState = 'visible';
  session.dispatchEvent(new Event('visibilitychange'));
  assert.deepEqual(seen, [false, true]);
});
