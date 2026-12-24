// Writes a headset's head, hands, pointers, planes and light into the input buffer.
//
// `write` runs every frame and allocates nothing itself. The browser still makes the poses it
// returns; `fillPoses` gets all 25 joints in one call without any.
import * as abi from '../abi.js';

/** The order the contract stores joints in. */
export const JOINTS = [
  'wrist',
  'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate',
  'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate',
  'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate',
  'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate',
  'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];

/** What a plane's label number means. The names are the W3C semantic labels; 0 is anything else. */
export const PLANE_LABELS = {
  floor: 1, wall: 2, ceiling: 3, table: 4, desk: 4, couch: 5, door: 6, window: 7, shelf: 8, bed: 9,
  screen: 10, lamp: 11, plant: 12, 'wall art': 13,
};

// Where each control sits in an `xr-standard` gamepad, from the W3C input profiles registry. Quest
// Touch Plus and the Galaxy XR controllers have the same layout. -1 is a control that isn't there.
const TOUCH = { stick: 3, axis: 2, primary: 4, secondary: 5, menu: -1 };
const TOUCH_MENU = { ...TOUCH, menu: 7 };
const TOUCHPAD = { stick: 2, axis: 0, primary: -1, secondary: -1, menu: -1 };
// A hand's extra buttons are gestures, such as Quest's menu pinch on 4 and thumb swipes from 5.
const HAND = { stick: -1, axis: -1, primary: -1, secondary: -1, menu: -1 };
// Button 5 is how hard the tip presses.
const PEN = { stick: -1, axis: -1, primary: 4, secondary: -1, menu: -1 };
// ☰ is the eighth button of these, on the left. Older browsers don't report it, and list seven.
const WITH_MENU = new Set(['meta-quest-touch-plus-v2', 'meta-quest-touch-plus', 'oculus-touch-v3', 'samsung-galaxyxr']);
/** Whether a left controller's button 7 is ☰. Some versions of the Touch Pro list more, in another order. */
function hasMenu({ handedness, profiles, gamepad }) {
  if (handedness !== 'left' || !gamepad) return false;
  if (profiles.includes('meta-quest-touch-pro')) return gamepad.buttons.length === 8;
  return profiles.some((name) => WITH_MENU.has(name));
}

function layoutOf(source, isHand) {
  if (isHand) return HAND;
  if (source.profiles.includes('logitech-mx-ink')) return PEN;
  if (source.gamepad?.axes.length < 4) return TOUCHPAD;
  return hasMenu(source) ? TOUCH_MENU : TOUCH;
}

const BLENDS = { opaque: abi.BLEND_OPAQUE, 'alpha-blend': abi.BLEND_ALPHA, additive: abi.BLEND_ADDITIVE };

/** What is worth working out once about an input source. */
function describe(source) {
  // Without the hand-tracking permission a hand still points and pinches, but has no joints.
  const isHand = Boolean(source.hand) || /(^|-)hand(-|$)/.test(source.profiles[0] ?? '');
  return {
    isHand,
    joints: source.hand ? JOINTS.map((name) => source.hand.get(name)) : null,
    layout: layoutOf(source, isHand),
    pressed: 0,
    /** Buttons that `tell` has heard of, one bit each, or -1 before it knows the controller. */
    told: -1,
  };
}

const LIGHT_EVERY = 16; // frames; room light changes slowly, and each estimate allocates
const FIRST_BAND = 0.282095; // the constant spherical harmonic, which turns its coefficient into light

const ignore = () => {};

/**
 * Poses are read through their matrix: one array, where `position` and `orientation` are two objects
 * and seven boxed numbers.
 */
function writePose(out, at, transform) {
  writeMatrixPose(out, at, transform.matrix, 0);
}

function writeVector(out, at, v) {
  out[at] = v ? v.x : 0; out[at + 1] = v ? v.y : 0; out[at + 2] = v ? v.z : 0;
}

/** The view matrix is the inverse of the eye's pose. For a rigid pose that is a transpose. */
function writeInverse(out, at, m) {
  const x = m[12];
  const y = m[13];
  const z = m[14];
  for (let i = 0; i < 3; i++) {
    const c = i * 4;
    out[at + i] = m[c];
    out[at + 4 + i] = m[c + 1];
    out[at + 8 + i] = m[c + 2];
    out[at + 12 + i] = -(m[c] * x + m[c + 1] * y + m[c + 2] * z);
  }
  out[at + 3] = 0; out[at + 7] = 0; out[at + 11] = 0; out[at + 15] = 1;
}

/** Writes the rigid matrix at `m[a]` as position and quaternion. */
function writeMatrixPose(out, at, m, a) {
  out[at] = m[a + 12]; out[at + 1] = m[a + 13]; out[at + 2] = m[a + 14];
  const m00 = m[a]; const m11 = m[a + 5]; const m22 = m[a + 10];
  let x; let y; let z; let w;
  // Divide by the largest component, so nothing is lost near 180 degrees.
  if (m00 + m11 + m22 > 0) {
    const s = 2 * Math.sqrt(1 + m00 + m11 + m22);
    w = s / 4; x = (m[a + 6] - m[a + 9]) / s; y = (m[a + 8] - m[a + 2]) / s; z = (m[a + 1] - m[a + 4]) / s;
  } else if (m00 > m11 && m00 > m22) {
    const s = 2 * Math.sqrt(1 + m00 - m11 - m22);
    w = (m[a + 6] - m[a + 9]) / s; x = s / 4; y = (m[a + 4] + m[a + 1]) / s; z = (m[a + 8] + m[a + 2]) / s;
  } else if (m11 > m22) {
    const s = 2 * Math.sqrt(1 + m11 - m00 - m22);
    w = (m[a + 8] - m[a + 2]) / s; x = (m[a + 4] + m[a + 1]) / s; y = s / 4; z = (m[a + 9] + m[a + 6]) / s;
  } else {
    const s = 2 * Math.sqrt(1 + m22 - m00 - m11);
    w = (m[a + 1] - m[a + 4]) / s; x = (m[a + 8] + m[a + 2]) / s; y = (m[a + 9] + m[a + 6]) / s; z = s / 4;
  }
  out[at + 3] = x; out[at + 4] = y; out[at + 5] = z; out[at + 6] = w;
}

/** Writes (x, y, z) turned by the quaternion at `q[qa]`. The two may overlap. */
function rotate(out, at, x, y, z, q, qa) {
  const qx = q[qa]; const qy = q[qa + 1]; const qz = q[qa + 2]; const qw = q[qa + 3];
  const tx = 2 * (qy * z - qz * y);
  const ty = 2 * (qz * x - qx * z);
  const tz = 2 * (qx * y - qy * x);
  out[at] = x + qw * tx + qy * tz - qz * ty;
  out[at + 1] = y + qw * ty + qz * tx - qx * tz;
  out[at + 2] = z + qw * tz + qx * ty - qy * tx;
}

class XRInput {
  constructor(session, space, xr) {
    this.session = session;
    this.space = space;
    this.xr = xr;
    this.fresh = true;
    this.blend = BLENDS[session.environmentBlendMode] ?? abi.BLEND_OPAQUE;
    this.records = new WeakMap(); // input source -> what is worth knowing about it
    this.hands = [null, null]; // the source behind each hand record
    this.pointers = [null, null]; // the source behind each pointer record
    this.spokenFor = [false, false]; // hands whose current pinch a pointer reports
    this.joints = new Float32Array(abi.JOINT_COUNT * 16);
    this.radii = new Float32Array(abi.JOINT_COUNT);

    this.hasPlanes = xr.features?.has('plane-detection') ?? false;
    this.planes = new WeakMap();
    this.nextPlane = 1;
    this.planeCount = 0;
    this.frame = null;
    this.input = null;
    this.eachPlane = (plane) => this.writePlane(plane);

    /** Called with a line about each controller, for whoever has to find out what a headset reports. */
    this.tell = null;
    /** Whether a controller has been seen that reports ☰. */
    this.menuButton = false;

    this.probe = null;
    this.lightIn = 0;
    if (xr.features?.has('light-estimation') && session.requestLightProbe) {
      session.requestLightProbe().then((probe) => { this.probe = probe; }, ignore);
    }

    // A source with no usable gamepad only says it is pressed through events.
    session.addEventListener('selectstart', (e) => { this.record(e.inputSource).pressed |= abi.BTN_TRIGGER; });
    session.addEventListener('selectend', (e) => { this.record(e.inputSource).pressed &= ~abi.BTN_TRIGGER; });
    session.addEventListener('squeezestart', (e) => { this.record(e.inputSource).pressed |= abi.BTN_SQUEEZE; });
    session.addEventListener('squeezeend', (e) => { this.record(e.inputSource).pressed &= ~abi.BTN_SQUEEZE; });
  }

  /**
   * Fills everything about the headset for this frame: all of `input` but the time and `dt`.
   * Call it before every `bxr_frame`, which moves the head and views it finds into the world. In a
   * frame with no viewer pose there are none to write, so skip `bxr_frame` too.
   */
  write(frame, pose, input) {
    if (this.fresh) {
      this.fresh = false;
      this.clear(input);
    }
    const { xr } = this;
    if (xr.mode !== undefined) input[abi.IN_MODE] = xr.mode;
    if (xr.device !== undefined) input[abi.IN_DEVICE] = xr.device;
    if (xr.refreshHz !== undefined) input[abi.IN_REFRESH_HZ] = xr.refreshHz;
    input[abi.IN_BLEND] = this.blend;
    if (pose) this.writeViews(pose, input);
    this.writeSources(frame, input);
    if (this.hasPlanes) this.writePlanes(frame, input);
    if (this.probe) this.writeLight(frame, input);
  }

  /** Forgets every headset input, so nothing is left held when the page view takes over. */
  clear(input) {
    // Also drops the mouse button that was down when "Enter VR" was clicked.
    input.fill(0, abi.IN_HANDS, abi.IN_WORDS);
  }

  /** Vibrates a controller: hand 0 is left. False when that hand has nothing to vibrate. */
  pulse(hand, strength, ms) {
    const pad = this.hands[hand]?.gamepad;
    if (!pad) return false;
    const actuator = pad.hapticActuators?.[0];
    if (actuator?.pulse) {
      actuator.pulse(strength, ms)?.catch?.(ignore);
      return true;
    }
    if (pad.vibrationActuator?.playEffect) {
      pad.vibrationActuator
        .playEffect('dual-rumble', { duration: ms, strongMagnitude: strength, weakMagnitude: strength })
        .catch(ignore);
      return true;
    }
    return false;
  }

  record(source) {
    let record = this.records.get(source);
    if (!record) {
      record = describe(source);
      this.records.set(source, record);
    }
    return record;
  }

  writeViews(pose, input) {
    writePose(input, abi.IN_HEAD, pose.transform);
    const { views } = pose;
    // A third view is a spectator camera, which the contract has no room for.
    const count = views.length < 2 ? views.length : 2;
    input[abi.IN_VIEW_COUNT] = count;
    for (let i = 0; i < count; i++) {
      const at = abi.IN_VIEWS + i * abi.VIEW_STRIDE;
      writeInverse(input, at, views[i].transform.matrix);
      input.set(views[i].projectionMatrix, at + 16);
      if (this.xr.zeroToOne) {
        // The contract has depth at -1..1, which Blood culls with.
        for (let c = at + 16; c < at + 32; c += 4) input[c + 2] = 2 * input[c + 2] - input[c + 3];
      }
    }
  }

  writeSources(frame, input) {
    const sources = this.session.inputSources;
    let left = null;
    let right = null;
    let either = null;
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (source.targetRayMode !== 'tracked-pointer') continue;
      const side = source.handedness;
      // Should one hand hold a controller and be tracked bare as well, the controller has buttons.
      if (side === 'left') {
        if (!left || (left.hand && !source.hand)) left = source;
      } else if (side === 'right') {
        if (!right || (right.hand && !source.hand)) right = source;
      } else {
        either = source;
      }
    }
    if (either) {
      if (!right) right = either;
      else if (!left) left = either;
    }
    this.writeHand(0, left, frame, input);
    this.writeHand(1, right, frame, input);
    this.writePointers(sources, frame, input);
  }

  writeHand(side, source, frame, input) {
    const at = abi.IN_HANDS + side * abi.HAND_STRIDE;
    if (source !== this.hands[side]) {
      this.hands[side] = source;
      input.fill(0, at, at + abi.HAND_STRIDE);
    }
    if (!source) return;
    const record = this.record(source);
    input[at + abi.HAND_KIND] = record.isHand ? abi.HAND_TRACKED_HAND : abi.HAND_CONTROLLER;

    // Out of sight, a pose keeps its last value and only the tracked bit goes, so that a held
    // object stays put instead of jumping to the origin.
    let tracked = 0;
    const grip = source.gripSpace ? frame.getPose(source.gripSpace, this.space) : null;
    if (grip) {
      tracked |= abi.TRACKED_GRIP;
      writePose(input, at + abi.HAND_GRIP, grip.transform);
    }
    // Exactly zero means "not reported", and the engine then works it out from the poses. Chrome
    // keeps these behind a flag.
    writeVector(input, at + abi.HAND_LINEAR_VEL, grip?.linearVelocity);
    writeVector(input, at + abi.HAND_ANGULAR_VEL, grip?.angularVelocity);
    const aim = frame.getPose(source.targetRaySpace, this.space);
    if (aim) {
      tracked |= abi.TRACKED_AIM;
      writePose(input, at + abi.HAND_AIM, aim.transform);
    }
    if (record.joints && this.writeJoints(record.joints, frame, input, at + abi.HAND_JOINTS)) {
      tracked |= abi.TRACKED_JOINTS;
    }
    input[at + abi.HAND_TRACKED] = tracked;
    this.writeButtons(source, record, input, at);
  }

  writeJoints(joints, frame, input, at) {
    if (!frame.fillPoses) return this.writeJointsSingly(joints, frame, input, at);
    const { joints: matrices, radii } = this;
    if (!frame.fillPoses(joints, this.space, matrices)) return false;
    frame.fillJointRadii(joints, radii);
    for (let i = 0; i < abi.JOINT_COUNT; i++) {
      const joint = at + i * abi.JOINT_STRIDE;
      writeMatrixPose(input, joint, matrices, i * 16);
      input[joint + 7] = radii[i] > 0 ? radii[i] : 0; // NaN when the headset doesn't measure it
    }
    return true;
  }

  /** For browsers too old to fill all joints in one call. */
  writeJointsSingly(joints, frame, input, at) {
    for (let i = 0; i < abi.JOINT_COUNT; i++) {
      const pose = frame.getJointPose?.(joints[i], this.space);
      if (!pose) return false;
      writePose(input, at + i * abi.JOINT_STRIDE, pose.transform);
      input[at + i * abi.JOINT_STRIDE + 7] = pose.radius > 0 ? pose.radius : 0;
    }
    return true;
  }

  writeButtons(source, record, input, at) {
    const pad = source.gamepad;
    let buttons = 0;
    let touches = 0;
    let trigger = 0;
    let squeeze = 0;
    let x = 0;
    let y = 0;
    if (pad && pad.mapping === 'xr-standard') {
      const { layout } = record;
      const list = pad.buttons;
      const n = list.length;
      if (n > 0) {
        const b = list[0];
        trigger = b.value;
        if (b.pressed) buttons |= abi.BTN_TRIGGER;
        if (b.touched) touches |= abi.BTN_TRIGGER;
      }
      if (n > 1) {
        const b = list[1];
        squeeze = b.value;
        if (b.pressed) buttons |= abi.BTN_SQUEEZE;
        if (b.touched) touches |= abi.BTN_SQUEEZE;
      }
      if (layout.stick >= 0 && layout.stick < n) {
        const b = list[layout.stick];
        if (b.pressed) buttons |= abi.BTN_STICK;
        if (b.touched) touches |= abi.BTN_STICK;
      }
      if (layout.primary >= 0 && layout.primary < n) {
        const b = list[layout.primary];
        if (b.pressed) buttons |= abi.BTN_PRIMARY;
        if (b.touched) touches |= abi.BTN_PRIMARY;
      }
      if (layout.secondary >= 0 && layout.secondary < n) {
        const b = list[layout.secondary];
        if (b.pressed) buttons |= abi.BTN_SECONDARY;
        if (b.touched) touches |= abi.BTN_SECONDARY;
      }
      if (layout.menu >= 0 && layout.menu < n) {
        this.menuButton = true;
        if (list[layout.menu].pressed) buttons |= abi.BTN_MENU;
      }
      if (layout.axis >= 0) {
        const { axes } = pad;
        if (axes.length > layout.axis + 1) {
          x = axes[layout.axis];
          y = axes[layout.axis + 1];
        }
      }
    } else {
      buttons = record.pressed;
      if (buttons & abi.BTN_TRIGGER) trigger = 1;
      if (buttons & abi.BTN_SQUEEZE) squeeze = 1;
    }
    if (this.tell && pad && !record.isHand) this.report(source, record);
    input[at + abi.HAND_BUTTONS] = buttons;
    input[at + abi.HAND_TOUCHES] = touches;
    input[at + abi.HAND_TRIGGER] = trigger;
    input[at + abi.HAND_SQUEEZE] = squeeze;
    input[at + abi.HAND_STICK_X] = x;
    input[at + abi.HAND_STICK_Y] = y;
  }

  /** Tells of a controller once, and once of each button that it presses and nothing here has a name for. */
  report({ handedness, profiles, gamepad }, record) {
    const { layout } = record;
    const { buttons } = gamepad;
    if (record.told < 0) {
      record.told = 0;
      this.tell(`${handedness} controller: ${profiles.join(', ')}. ${buttons.length} buttons, ${gamepad.axes.length} axes, mapping "${gamepad.mapping}".`);
    }
    for (let i = 2; i < buttons.length && i < 31; i++) {
      if (!buttons[i].pressed || record.told & (1 << i)) continue;
      if (i === layout.stick || i === layout.primary || i === layout.secondary) continue;
      record.told |= 1 << i;
      this.tell(`${handedness} controller: button ${i} was pressed. ${i === layout.menu ? 'It opens the menu.' : 'Nothing uses it.'}`);
    }
  }

  /** Gives each gaze, pinch or tap a record of its own and keeps it there until it ends. */
  writePointers(sources, frame, input) {
    const seats = this.pointers;
    for (let k = 0; k < 2; k++) {
      let present = false;
      for (let i = 0; i < sources.length; i++) if (sources[i] === seats[k]) present = true;
      if (present) continue;
      seats[k] = null;
      const at = abi.IN_POINTERS + k * abi.POINTER_STRIDE;
      input.fill(0, at, at + abi.POINTER_STRIDE);
    }
    for (let i = 0; i < sources.length; i++) {
      const source = sources[i];
      if (source.targetRayMode === 'tracked-pointer' || source === seats[0] || source === seats[1]) continue;
      if (!seats[0]) seats[0] = source;
      else if (!seats[1]) seats[1] = source;
    }
    this.writePointer(0, frame, input);
    this.writePointer(1, frame, input);
    this.quietHands(input);
  }

  writePointer(k, frame, input) {
    const source = this.pointers[k];
    if (!source) return;
    const at = abi.IN_POINTERS + k * abi.POINTER_STRIDE;
    // A pinch or tap exists only while it is held. A gaze is always there, pressed or not.
    const held = source.targetRayMode !== 'gaze' || (this.record(source).pressed & abi.BTN_TRIGGER) !== 0;
    const pose = frame.getPose(source.targetRaySpace, this.space);
    if (pose) writePose(input, at + 1, pose.transform);
    if (!held) {
      input[at] = abi.POINTER_NONE;
    } else if (pose) {
      const side = source.handedness;
      input[at] = side === 'left' ? abi.POINTER_LEFT : side === 'right' ? abi.POINTER_RIGHT : abi.POINTER_ANY;
    }
  }

  /**
   * One pinch can arrive as both a hand's button and a pointer. The pointer reports it, because its
   * ray is where the person looked, and the hand's trigger reads as open until the fingers part.
   */
  quietHands(input) {
    let left = false;
    let right = false;
    for (let k = 0; k < 2; k++) {
      const who = input[abi.IN_POINTERS + k * abi.POINTER_STRIDE];
      if (who === abi.POINTER_LEFT) left = true;
      else if (who === abi.POINTER_RIGHT) right = true;
      // Nobody said whose it is, so it belongs to a hand that is pinching.
      else if (who === abi.POINTER_ANY && !right && this.pinches(1, input)) right = true;
      else if (who === abi.POINTER_ANY && this.pinches(0, input)) left = true;
    }
    this.quietHand(0, left, input);
    this.quietHand(1, right, input);
  }

  pinches(side, input) {
    const at = abi.IN_HANDS + side * abi.HAND_STRIDE;
    return input[at + abi.HAND_KIND] === abi.HAND_TRACKED_HAND
      && (input[at + abi.HAND_BUTTONS] & abi.BTN_TRIGGER) !== 0;
  }

  quietHand(side, hasPointer, input) {
    const pinching = this.pinches(side, input);
    if (hasPointer) this.spokenFor[side] = true;
    else if (!pinching) this.spokenFor[side] = false;
    if (!pinching || !this.spokenFor[side]) return;
    const at = abi.IN_HANDS + side * abi.HAND_STRIDE;
    input[at + abi.HAND_BUTTONS] &= ~abi.BTN_TRIGGER;
    input[at + abi.HAND_TRIGGER] = 0;
  }

  writePlanes(frame, input) {
    const before = this.planeCount;
    this.planeCount = 0;
    this.frame = frame;
    this.input = input;
    frame.detectedPlanes?.forEach(this.eachPlane);
    this.frame = null;
    this.input = null;
    const count = this.planeCount;
    if (count < before) {
      input.fill(0, abi.IN_PLANES + count * abi.PLANE_STRIDE, abi.IN_PLANES + before * abi.PLANE_STRIDE);
    }
    input[abi.IN_PLANE_COUNT] = count;
  }

  writePlane(plane) {
    if (this.planeCount === abi.MAX_PLANES) return;
    const { input } = this;
    const pose = this.frame.getPose(plane.planeSpace, this.space);
    if (!pose) return;
    let known = this.planes.get(plane);
    if (!known) {
      known = { id: this.nextPlane++, changed: NaN, x: 0, z: 0, halfX: 0, halfZ: 0, label: 0 };
      this.planes.set(plane, known);
    }
    if (known.changed !== plane.lastChangedTime) {
      known.changed = plane.lastChangedTime;
      known.label = PLANE_LABELS[plane.semanticLabel] ?? 0;
      const { polygon } = plane;
      let minX = Infinity; let maxX = -Infinity; let minZ = Infinity; let maxZ = -Infinity;
      for (let i = 0; i < polygon.length; i++) {
        const p = polygon[i];
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.z < minZ) minZ = p.z;
        if (p.z > maxZ) maxZ = p.z;
      }
      const real = polygon.length > 0;
      known.x = real ? (minX + maxX) / 2 : 0;
      known.z = real ? (minZ + maxZ) / 2 : 0;
      known.halfX = real ? (maxX - minX) / 2 : 0;
      known.halfZ = real ? (maxZ - minZ) / 2 : 0;
    }
    const at = abi.IN_PLANES + this.planeCount++ * abi.PLANE_STRIDE;
    writePose(input, at, pose.transform);
    // The browser's origin can be anywhere on the plane; the contract's is the middle.
    const x = input[at]; const y = input[at + 1]; const z = input[at + 2];
    rotate(input, at, known.x, 0, known.z, input, at + 3);
    input[at] += x; input[at + 1] += y; input[at + 2] += z;
    input[at + 7] = known.halfX;
    input[at + 8] = known.halfZ;
    input[at + 9] = known.label;
    input[at + 10] = known.id;
  }

  writeLight(frame, input) {
    if (this.lightIn-- > 0) return;
    this.lightIn = LIGHT_EVERY - 1;
    const at = abi.IN_LIGHT;
    const estimate = frame.getLightEstimate(this.probe);
    const pose = estimate && frame.getPose(this.probe.probeSpace, this.space);
    if (!pose) {
      input[at] = 0;
      return;
    }
    const towards = estimate.primaryLightDirection;
    const colour = estimate.primaryLightIntensity;
    const harmonics = estimate.sphericalHarmonicsCoefficients;
    // WebXR points at the light. The contract, like ENV_SUN_DIR, follows the light's travel.
    writePose(input, at + 1, pose.transform);
    rotate(input, at + 1, -towards.x, -towards.y, -towards.z, input, at + 4);
    input[at + 4] = colour.x; input[at + 5] = colour.y; input[at + 6] = colour.z;
    for (let i = 0; i < 3; i++) input[at + 7 + i] = Math.max(0, harmonics[i] * FIRST_BAND);
    input[at] = 1;
  }
}

/**
 * Reads `session` into the input buffer. `xr` is what `openSession` returned; without it the mode,
 * device, refresh rate, planes and light are left alone.
 */
export function createXRInput(session, space, xr = {}) {
  return new XRInput(session, space, xr);
}
