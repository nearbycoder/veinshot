import assert from 'node:assert/strict';
import test from 'node:test';
import * as abi from '../abi.js';
import { createDepth } from './depth.js';
import { JOINTS, createXRInput } from './input.js';

const LEFT = abi.IN_HANDS;
const RIGHT = abi.IN_HANDS + abi.HAND_STRIDE;
const SPACE = { name: 'floor' };

const pose = (px, py, pz, [x, y, z, w] = [0, 0, 0, 1], more = {}) => ({
  transform: {
    matrix: new Float32Array([
      1 - 2 * (y * y + z * z), 2 * (x * y + z * w), 2 * (x * z - y * w), 0,
      2 * (x * y - z * w), 1 - 2 * (x * x + z * z), 2 * (y * z + x * w), 0,
      2 * (x * z + y * w), 2 * (y * z - x * w), 1 - 2 * (x * x + y * y), 0,
      px, py, pz, 1,
    ]),
  },
  ...more,
});
const button = (value = 0, touched = value > 0) => ({ value, pressed: value > 0.5, touched });
const pad = (values, axes = [0, 0, 0, 0], more = {}) => ({
  mapping: 'xr-standard', buttons: values.map((v) => button(v)), axes, ...more,
});

class FakeSession extends EventTarget {
  constructor(sources = [], more = {}) {
    super();
    this.inputSources = sources;
    Object.assign(this, more);
  }
  press(type, inputSource) { this.dispatchEvent(Object.assign(new Event(type), { inputSource })); }
}

/** Spaces hold their own pose, so a test moves something by changing it. */
const frame = (more = {}) => ({
  getPose: (space) => space.pose,
  fillPoses(spaces, base, out) {
    for (let i = 0; i < spaces.length; i++) {
      if (!spaces[i].matrix) return false;
      out.set(spaces[i].matrix, i * 16);
    }
    return true;
  },
  fillJointRadii(spaces, out) {
    for (let i = 0; i < spaces.length; i++) out[i] = spaces[i].radius;
    return true;
  },
  ...more,
});

const controller = (handedness, gamepad, profiles = ['meta-quest-touch-plus'], at = 1) => ({
  handedness, targetRayMode: 'tracked-pointer', profiles, gamepad,
  gripSpace: { pose: pose(at, 1, 0) }, targetRaySpace: { pose: pose(at, 2, 0) },
});
const bareHand = (handedness, gamepad = pad([0], [])) => ({
  ...controller(handedness, gamepad, ['generic-hand-select-grasp', 'generic-hand-select', 'generic-hand']),
  hand: new Map(JOINTS.map((name, i) => [name, {
    radius: i / 1000, matrix: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i, 1, 2, 1],
  }])),
});
const pointer = (handedness, targetRayMode = 'transient-pointer') => ({
  handedness, targetRayMode, profiles: ['generic-button'], targetRaySpace: { pose: pose(5, 6, 7) },
});

function setup(sources, xr = {}, more = {}) {
  const session = new FakeSession(sources, more);
  const io = createXRInput(session, SPACE, xr);
  const input = new Float32Array(abi.IN_WORDS).fill(9);
  return { session, io, input, step: (f = frame()) => io.write(f, null, input) };
}

test('the first write clears what the page view left behind', () => {
  const { input, step } = setup([]);
  step();
  for (let i = abi.IN_HANDS; i < abi.IN_WORDS; i++) assert.equal(input[i], 0, `word ${i}`);
});

test('controls land in the right words for both headsets', () => {
  for (const profile of ['meta-quest-touch-plus', 'samsung-galaxyxr']) {
    const right = controller('right', pad([0.25, 1, 0, 1, 1, 0, 1], [0, 0, 0.5, -1]), [profile], 1);
    const left = controller('left', pad([1, 0, 0, 0, 0, 1, 0, 1], [0, 0, -0.25, 0]), [profile], -1);
    const { input, step } = setup([right, left]);
    step();
    assert.equal(input[LEFT + abi.HAND_GRIP], -1);
    assert.equal(input[RIGHT + abi.HAND_GRIP], 1);
    assert.equal(input[RIGHT + abi.HAND_KIND], abi.HAND_CONTROLLER);
    assert.equal(input[RIGHT + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM);
    assert.equal(input[RIGHT + abi.HAND_TRIGGER], 0.25);
    assert.equal(input[RIGHT + abi.HAND_SQUEEZE], 1);
    assert.equal(input[RIGHT + abi.HAND_BUTTONS], abi.BTN_SQUEEZE | abi.BTN_STICK | abi.BTN_PRIMARY);
    assert.equal(input[RIGHT + abi.HAND_TOUCHES], abi.BTN_TRIGGER | abi.BTN_SQUEEZE | abi.BTN_STICK | abi.BTN_PRIMARY);
    assert.equal(input[RIGHT + abi.HAND_STICK_X], 0.5);
    assert.equal(input[RIGHT + abi.HAND_STICK_Y], -1);
    assert.equal(input[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER | abi.BTN_SECONDARY | abi.BTN_MENU);
    assert.equal(input[LEFT + abi.HAND_STICK_X], -0.25);
  }
});

test('a touchpad stands in for a stick, and a hand gesture is never a button', () => {
  const vive = controller('right', pad([0, 0, 1], [0.5, 0.25]), ['htc-vive']);
  const hand = bareHand('left', pad([0, 0, 0, 1, 1, 1], []));
  const { input, step } = setup([vive, hand]);
  step();
  assert.equal(input[RIGHT + abi.HAND_STICK_X], 0.5);
  assert.equal(input[RIGHT + abi.HAND_BUTTONS], abi.BTN_STICK);
  assert.equal(input[LEFT + abi.HAND_KIND], abi.HAND_TRACKED_HAND);
  assert.equal(input[LEFT + abi.HAND_BUTTONS], 0);
});

test('joints keep their order, pose and radius', () => {
  const { input, step } = setup([bareHand('right')]);
  step();
  assert.equal(input[RIGHT + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM | abi.TRACKED_JOINTS);
  for (let i = 0; i < abi.JOINT_COUNT; i++) {
    const at = RIGHT + abi.HAND_JOINTS + i * abi.JOINT_STRIDE;
    assert.deepEqual([...input.subarray(at, at + 7)], [i, 1, 2, 0, 0, 0, 1]);
    assert.equal(input[at + 7], Math.fround(i / 1000));
  }
});

test('joint matrices become the right quaternions, near half turns too', () => {
  const s = Math.SQRT1_2;
  const cases = [
    [[1, 0, 0, 0, 0, 0, 1, 0, 0, -1, 0, 0, 0, 0, 0, 1], [s, 0, 0, s]], // quarter turn about x
    [[1, 0, 0, 0, 0, -1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], [1, 0, 0, 0]], // half turn about x
    [[-1, 0, 0, 0, 0, 1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1], [0, 1, 0, 0]],
    [[-1, 0, 0, 0, 0, -1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1], [0, 0, 1, 0]],
  ];
  const hand = bareHand('left');
  cases.forEach(([matrix], i) => { hand.hand.get(JOINTS[i]).matrix = matrix; });
  const { input, step } = setup([hand]);
  step();
  cases.forEach(([, q], i) => {
    const at = LEFT + abi.HAND_JOINTS + i * abi.JOINT_STRIDE + 3;
    q.forEach((v, k) => assert.ok(Math.abs(input[at + k] - v) < 1e-6, `case ${i} component ${k}`));
  });
});

test('joints that vanish or can only be read singly are handled', () => {
  const hand = bareHand('right');
  const { input, step } = setup([hand]);
  step();
  const kept = input[RIGHT + abi.HAND_JOINTS + 8];
  hand.hand.get('thumb-tip').matrix = null;
  step();
  assert.equal(input[RIGHT + abi.HAND_TRACKED] & abi.TRACKED_JOINTS, 0);
  assert.equal(input[RIGHT + abi.HAND_JOINTS + 8], kept);

  const old = setup([bareHand('right')]);
  old.step({ getPose: (s) => s.pose, getJointPose: (s) => pose(s.matrix[12], 1, 2, [0, 0, 0, 1], { radius: s.radius }) });
  assert.equal(old.input[RIGHT + abi.HAND_TRACKED] & abi.TRACKED_JOINTS, abi.TRACKED_JOINTS);
  assert.equal(old.input[RIGHT + abi.HAND_JOINTS + 4 * abi.JOINT_STRIDE], 4);
});

test('lost tracking keeps the pose, a lost source clears the record', () => {
  const right = controller('right', pad([1]));
  const { session, input, step } = setup([right]);
  step();
  right.gripSpace.pose = null;
  right.targetRaySpace.pose = null;
  step();
  assert.equal(input[RIGHT + abi.HAND_TRACKED], 0);
  assert.equal(input[RIGHT + abi.HAND_KIND], abi.HAND_CONTROLLER);
  assert.equal(input[RIGHT + abi.HAND_GRIP], 1);
  assert.equal(input[RIGHT + abi.HAND_TRIGGER], 1);
  session.inputSources = [];
  step();
  for (let i = RIGHT; i < RIGHT + abi.HAND_STRIDE; i++) assert.equal(input[i], 0);
});

test('switching from a hand to a controller leaves no joints behind', () => {
  const { session, input, step } = setup([bareHand('left')]);
  step();
  assert.notEqual(input[LEFT + abi.HAND_JOINTS + 8], 0);
  session.inputSources = [controller('left', pad([0]))];
  step();
  assert.equal(input[LEFT + abi.HAND_KIND], abi.HAND_CONTROLLER);
  for (let i = LEFT + abi.HAND_JOINTS; i < LEFT + abi.HAND_STRIDE; i++) assert.equal(input[i], 0);
});

test('velocity is the browser\'s, or exactly zero', () => {
  const right = controller('right', pad([0]));
  const { input, step } = setup([right]);
  step();
  right.gripSpace.pose = pose(2, 1, 0);
  step();
  for (let i = 0; i < 8; i++) assert.equal(input[RIGHT + abi.HAND_LINEAR_VEL + i], 0);
  right.gripSpace.pose = pose(2, 1, 0, undefined, {
    linearVelocity: { x: 1, y: 2, z: 3 }, angularVelocity: { x: 4, y: 5, z: 6 },
  });
  step();
  const at = RIGHT + abi.HAND_LINEAR_VEL;
  assert.deepEqual([...input.subarray(at, at + 7)], [1, 2, 3, 0, 4, 5, 6]);
});

test('☰ is button 7 on the left, on the controllers that are known to have it there', () => {
  const down = (...at) => Array.from({ length: Math.max(8, ...at.map((i) => i + 1)) }, (_, i) => Number(at.includes(i)));
  const pressed = (source, hand = LEFT) => { const { input, step } = setup([source]); step(); return input[hand + abi.HAND_BUTTONS]; };
  const quest3 = ['meta-quest-touch-plus-v2', 'meta-quest-touch-plus', 'oculus-touch-v3', 'oculus-touch', 'generic-trigger-squeeze-thumbstick'];
  assert.equal(pressed(controller('left', pad(down(7)), quest3)), abi.BTN_MENU);
  assert.equal(pressed(controller('left', pad(down(7, 5)), ['oculus-touch-v3'])), abi.BTN_MENU | abi.BTN_SECONDARY);
  assert.equal(pressed(controller('right', pad(down(7)), quest3), RIGHT), 0);
  assert.equal(pressed(controller('left', pad(down(7)), ['generic-trigger-squeeze-thumbstick'])), 0);
  assert.equal(pressed(controller('left', pad(down(7)), ['meta-quest-touch-pro', 'oculus-touch-v3'])), abi.BTN_MENU);
  assert.equal(pressed(controller('left', pad([...down(7), 0, 0, 0, 0]), ['meta-quest-touch-pro', 'oculus-touch-v3'])), 0, 'one that lists twelve');
  assert.equal(pressed(bareHand('left', pad(down(4, 7), []))), 0, 'gestures of a bare hand');
});

test('a controller is told of once, and a button without a name once', () => {
  const left = controller('left', pad([0, 0, 0, 0, 0, 0, 0, 0]), ['meta-quest-touch-plus-v2', 'oculus-touch-v3']);
  const { io, step } = setup([left, bareHand('right')]);
  const lines = [];
  io.tell = (line) => lines.push(line);
  assert.equal(io.menuButton, false);
  step(); step();
  assert.equal(io.menuButton, true, 'before it is ever pressed');
  assert.deepEqual(lines, ['left controller: meta-quest-touch-plus-v2, oculus-touch-v3. 8 buttons, 4 axes, mapping "xr-standard".']);
  left.gamepad = pad([1, 1, 0, 1, 1, 1, 1, 1]);
  step(); step();
  assert.deepEqual(lines.slice(1), ['left controller: button 6 was pressed. Nothing uses it.', 'left controller: button 7 was pressed. It opens the menu.']);
});

test('a hand without a gamepad presses through events', () => {
  const hand = bareHand('left', null);
  const { session, input, step } = setup([hand]);
  session.press('selectstart', hand);
  session.press('squeezestart', hand);
  step();
  assert.equal(input[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER | abi.BTN_SQUEEZE);
  assert.equal(input[LEFT + abi.HAND_TRIGGER], 1);
  session.press('selectend', hand);
  step();
  assert.equal(input[LEFT + abi.HAND_BUTTONS], abi.BTN_SQUEEZE);
});

test('a hand without the hand-tracking permission still points and pinches', () => {
  const hand = controller('left', pad([1, 0], []), ['generic-hand-select-grasp', 'generic-hand-select', 'generic-fixed-hand']);
  const { input, step } = setup([hand]);
  step();
  assert.equal(input[LEFT + abi.HAND_KIND], abi.HAND_TRACKED_HAND);
  assert.equal(input[LEFT + abi.HAND_TRACKED], abi.TRACKED_GRIP | abi.TRACKED_AIM);
  assert.equal(input[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER);
});

test('pointers say which hand they came from and keep their place', () => {
  const left = pointer('left');
  const any = pointer('none', 'screen');
  const { session, input, step } = setup([left, any]);
  step();
  const [a, b] = [abi.IN_POINTERS, abi.IN_POINTERS + abi.POINTER_STRIDE];
  assert.deepEqual([...input.subarray(a, a + 8)], [abi.POINTER_LEFT, 5, 6, 7, 0, 0, 0, 1]);
  assert.equal(input[b], abi.POINTER_ANY);
  session.inputSources = [any];
  step();
  assert.deepEqual([...input.subarray(a, a + 8)], [0, 0, 0, 0, 0, 0, 0, 0]);
  assert.equal(input[b], abi.POINTER_ANY);
  const right = pointer('right');
  session.inputSources = [any, right];
  step();
  assert.equal(input[a], abi.POINTER_RIGHT);
  assert.equal(input[b], abi.POINTER_ANY);
});

test('a gaze is only active while it is pressed', () => {
  const gaze = pointer('none', 'gaze');
  const { session, input, step } = setup([gaze]);
  step();
  assert.equal(input[abi.IN_POINTERS], abi.POINTER_NONE);
  session.press('selectstart', gaze);
  step();
  assert.equal(input[abi.IN_POINTERS], abi.POINTER_ANY);
  session.press('selectend', gaze);
  step();
  assert.equal(input[abi.IN_POINTERS], abi.POINTER_NONE);
});

test('one pinch is never reported by a hand and a pointer at once', () => {
  for (const side of ['right', 'none']) {
    const right = bareHand('right', pad([1, 0], []));
    const left = bareHand('left', pad([0, 0], []));
    const { session, input, step } = setup([left, right]);
    const reports = () => [
      (input[RIGHT + abi.HAND_BUTTONS] & abi.BTN_TRIGGER) !== 0 || input[RIGHT + abi.HAND_TRIGGER] > 0,
      input[abi.IN_POINTERS] !== 0,
    ];
    step();
    assert.deepEqual(reports(), [true, false]);
    session.inputSources = [left, right, pointer(side)];
    step();
    assert.deepEqual(reports(), [false, true]);
    // The pointer ends a frame before the fingers part.
    session.inputSources = [left, right];
    step();
    assert.deepEqual(reports(), [false, false]);
    right.gamepad = pad([0, 0], []);
    step();
    right.gamepad = pad([1, 0], []);
    step();
    assert.deepEqual(reports(), [true, false], 'the next pinch counts again');
    left.gamepad = pad([1, 0], []);
    session.inputSources = [left, right, pointer('right')];
    step();
    assert.equal(input[LEFT + abi.HAND_BUTTONS], abi.BTN_TRIGGER, 'the other hand is unaffected');
  }
});

test('views are inverted, and a third is ignored', () => {
  const { io, input } = setup([]);
  const s = Math.SQRT1_2;
  const eye = (matrix) => ({ transform: { matrix: new Float32Array(matrix) }, projectionMatrix: new Float32Array(16).fill(3) });
  // A quarter turn about y, then a translation.
  const turned = eye([0, 0, -1, 0, 0, 1, 0, 0, 1, 0, 0, 0, 1, 2, 3, 1]);
  io.write(frame(), { ...pose(1, 2, 3, [0, s, 0, s]), views: [turned, turned, turned] }, input);
  assert.equal(input[abi.IN_VIEW_COUNT], 2);
  [1, 2, 3, 0, s, 0, s].forEach((v, i) => assert.ok(Math.abs(input[abi.IN_HEAD + i] - v) < 1e-6));
  for (const at of [abi.IN_VIEWS, abi.IN_VIEWS + abi.VIEW_STRIDE]) {
    const v = input.subarray(at, at + 16);
    // The eye itself must land on the origin, and what is ahead of it on -z.
    const apply = (x, y, z) => [0, 1, 2].map((r) => v[r] * x + v[4 + r] * y + v[8 + r] * z + v[12 + r]);
    assert.deepEqual(apply(1, 2, 3).map((n) => n + 0), [0, 0, 0]);
    assert.deepEqual(apply(0, 2, 3).map((n) => n + 0), [0, 0, -1]);
    assert.equal(input[at + 16], 3);
  }
  assert.equal(input[abi.IN_HANDS], 0);
});

test('WebGPU projections are written the way the contract has them', () => {
  const near = 0.1;
  const far = 100;
  // Off-centre, as headsets are. Column-major, depth 0..1.
  const gpu = [1, 0, 0, 0, 0, 1.2, 0, 0, 0.1, -0.2, far / (near - far), -1, 0, 0, (far * near) / (near - far), 0];
  const gl = [...gpu];
  gl[10] = (far + near) / (near - far);
  gl[14] = (2 * far * near) / (near - far);
  const eye = (m) => ({ transform: pose(0, 0, 0).transform, projectionMatrix: new Float32Array(m) });
  for (const [xr, matrix] of [[{ zeroToOne: true }, gpu], [{}, gl]]) {
    const { io, input } = setup([], xr);
    // Twice, since the buffer keeps last frame's.
    for (let n = 0; n < 2; n++) io.write(frame(), { ...pose(0, 0, 0), views: [eye(matrix), eye(matrix)] }, input);
    for (const at of [abi.IN_VIEWS + 16, abi.IN_VIEWS + abi.VIEW_STRIDE + 16]) {
      gl.forEach((v, i) => assert.ok(Math.abs(input[at + i] - v) < 1e-5, `word ${i}`));
    }
  }
});

test('what the session knows about itself is passed on', () => {
  const xr = { mode: abi.MODE_AR, device: abi.DEVICE_ANDROID_XR, refreshHz: 72 };
  const { input, step } = setup([], xr, { environmentBlendMode: 'additive' });
  step();
  assert.equal(input[abi.IN_MODE], abi.MODE_AR);
  assert.equal(input[abi.IN_DEVICE], abi.DEVICE_ANDROID_XR);
  assert.equal(input[abi.IN_REFRESH_HZ], 72);
  assert.equal(input[abi.IN_BLEND], abi.BLEND_ADDITIVE);
});

test('planes are centred, labelled, numbered and cleared', () => {
  const s = Math.SQRT1_2;
  const plane = (more) => ({ planeSpace: { pose: pose(1, 0, 2) }, lastChangedTime: 1, ...more });
  const square = [{ x: 0, z: 0 }, { x: 2, z: 0 }, { x: 2, z: 4 }, { x: 0, z: 4 }];
  const floor = plane({ polygon: square, semanticLabel: 'floor' });
  // Turned a quarter about y, so the plane's own +x runs along -z.
  const wall = plane({ polygon: square, planeSpace: { pose: pose(0, 0, 0, [0, s, 0, s]) }, semanticLabel: 'wall' });
  const { input, step } = setup([], { features: new Set(['plane-detection']) });
  step(frame({ detectedPlanes: new Set([floor, wall]) }));
  const read = (i) => [...input.subarray(abi.IN_PLANES + i * 12, abi.IN_PLANES + i * 12 + 12)];
  assert.equal(input[abi.IN_PLANE_COUNT], 2);
  assert.deepEqual(read(0), [2, 0, 4, 0, 0, 0, 1, 1, 2, 1, 1, 0]);
  assert.ok(Math.abs(read(1)[0] - 2) < 1e-6 && Math.abs(read(1)[2] + 1) < 1e-6);
  assert.deepEqual(read(1).slice(9, 11), [2, 2]);
  step(frame({ detectedPlanes: new Set([wall]) }));
  assert.equal(input[abi.IN_PLANE_COUNT], 1);
  assert.equal(read(0)[10], 2, 'a plane keeps its number');
  assert.deepEqual(read(1), new Array(12).fill(0));
  const many = new Set(Array.from({ length: 40 }, () => plane({ polygon: square })));
  step(frame({ detectedPlanes: many }));
  assert.equal(input[abi.IN_PLANE_COUNT], abi.MAX_PLANES);
  assert.equal(input[abi.IN_PLANES + abi.MAX_PLANES * abi.PLANE_STRIDE], 0);
});

test('light travels away from its source', async () => {
  const probe = { probeSpace: { pose: pose(0, 0, 0, [0, 1, 0, 0]) } };
  const { input, step } = setup([], { features: new Set(['light-estimation']) }, { requestLightProbe: async () => probe });
  await new Promise(setImmediate);
  let estimate = {
    primaryLightDirection: { x: 0.6, y: 0.8, z: 0 }, primaryLightIntensity: { x: 3, y: 2, z: 1 },
    sphericalHarmonicsCoefficients: new Float32Array(27).fill(1),
  };
  const f = frame({ getLightEstimate: () => estimate });
  step(f);
  const got = [...input.subarray(abi.IN_LIGHT, abi.IN_LIGHT + 10)];
  // The probe faces the other way, so its +x is the room's -x.
  const want = [1, 0.6, -0.8, 0, 3, 2, 1, 0.282095, 0.282095, 0.282095];
  want.forEach((v, i) => assert.ok(Math.abs(got[i] - v) < 1e-6, `word ${i}: ${got[i]}`));
  estimate = null;
  for (let i = 0; i < 16; i++) step(f);
  assert.equal(input[abi.IN_LIGHT], 0);
});

test('haptics use whichever actuator exists', () => {
  const calls = [];
  const quest = controller('left', pad([0], undefined, { hapticActuators: [{ pulse: async (...a) => calls.push(a) }] }));
  const other = controller('right', pad([0], undefined, {
    vibrationActuator: { playEffect: async (kind, o) => { calls.push([kind, o.strongMagnitude, o.duration]); throw new Error('no'); } },
  }));
  const { io, session, step } = setup([quest, other]);
  step();
  assert.equal(io.pulse(0, 0.5, 20), true);
  assert.equal(io.pulse(1, 0.25, 30), true);
  assert.deepEqual(calls, [[0.5, 20], ['dual-rumble', 0.25, 30]]);
  session.inputSources = [bareHand('left')];
  step();
  assert.equal(io.pulse(0, 1, 10), false);
  assert.equal(io.pulse(1, 1, 10), false);
});

test('depth reads the same from memory and from a texture', () => {
  const matrix = new Float32Array(16);
  const info = { width: 2, height: 1, rawValueToMeters: 0.001, normDepthBufferFromNormView: { matrix } };
  assert.equal(createDepth({ get depthUsage() { throw new Error('off'); } }), null);
  assert.equal(createDepth({}), null);

  const cpu = createDepth({ depthUsage: 'cpu-optimized', depthDataFormat: 'luminance-alpha' });
  const a = cpu.read({ getDepthInformation: () => ({ ...info, data: new Uint16Array([1500, 300]).buffer }) }, {}, 0);
  assert.equal(a.data[0] * a.metersPerUnit, 1.5);
  assert.equal(a.texture, null);
  assert.equal(cpu.read({ getDepthInformation: () => null }, {}, 0), null);

  const texture = {};
  const session = { depthUsage: 'gpu-optimized', depthDataFormat: 'float32' };
  assert.equal(createDepth(session, {}), null, 'no binding in this browser');
  globalThis.XRWebGLBinding = class {
    getDepthInformation(view) { return { ...info, texture, textureType: 'texture-array', imageIndex: view.eye }; }
  };
  const gpu = createDepth(session, {});
  const b = gpu.read({}, { eye: 1 }, 1);
  assert.equal(b.texture, texture);
  assert.deepEqual([b.array, b.layer, b.data, b.metersPerUnit], [true, 1, null, 0.001]);
  delete globalThis.XRWebGLBinding;
});
