import * as a from '../xr/host/abi.js'
import { Experience } from '../xr/host/core.js'

export const State = Object.freeze({ lobby:0, play:1, pause:2, won:3, lost:4, finished:5, armory:6, map:7, settings:8, trophies:9, help:10, viewer:11 })
export const Action = Object.freeze({ begin:1, series:2, pause:3, back:4, home:5, retry:6, next:7, open:8, page:9, equip:10, buy:11, option:12, reload:13, focus:14, today:15, inspect:16, angle:17, tilt:18, cycle:19, center:20, sound:21, resume:22, practice:23 })
export const STATUS = 74
export const SAVE = 'veinshot.profile.v1'
// The final save word holds reach, rail height, lesson completion and two
// four-bit attenuations. A pre-spotter save leaves both channels at 100%.
export const optionAt = (p,k) => k<17 ? p[18+k] : k<19 ? (p[127]>>((k-17)*2))&3 :
  10-((p[127]>>(5+(k-19)*4))&15)
export const dayNumber = () => Math.floor(Date.now()/86400000)
const decoder = new TextDecoder()

// All arrays are owned by the WebAssembly instance. Use the engine's scratch
// area only between sync() calls and refresh views after potential memory growth.
export class GameBridge {
  static async create(source = fetch(new URL('../veinshot.wasm',import.meta.url))) {
    return new GameBridge(await Experience.load(source))
  }
  constructor(x) {
    this.x = x
    this.status = new Float32Array(STATUS)
    this.profile = new Uint32Array(128)
    this.labels = new Map()
    this.revision = -1
    this.day = 0
    this.action(Action.today, dayNumber())
    this.read()
  }
  action(kind, value = 0) {
    const {e,h} = this.x
    e.bxr_action(h,kind,value)
    // A change of level can grow memory. Rebind all views before writing the next input.
    this.x.refresh()
  }
  read() {
    const x = this.x, base = x.at.scratch
    x.e.bxr_status(x.h,base,STATUS)
    x.refresh()
    if (this.view?.buffer !== x.buffer) this.view = new Float32Array(x.buffer,base,STATUS)
    this.status.set(this.view)
    if (this.revision === this.status[29]) return false
    this.revision = this.status[29]
    x.e.bxr_save(x.h,base,128)
    x.refresh()
    this.profile.set(x.scratch.subarray(0,128))
    return true
  }
  load(values) {
    if (!Array.isArray(values) && !(values instanceof Uint32Array)) return false
    if (values.length !== 128 || values[0] !== 0x56530101 || !values.every(v=>Number.isInteger(v) && v>=0 && v<=4294967295) || this.status[0] !== State.lobby) return false
    const x = this.x
    x.scratch.set(values)
    x.e.bxr_load(x.h,x.at.scratch,128)
    x.refresh()
    this.revision = -1
    this.read()
    return true
  }
  label(kind,id) {
    const key = kind * 10000 + id
    if (!this.labels.has(key)) {
      const x = this.x
      const n = x.e.bxr_label(kind,id,x.at.scratch,4096)
      x.refresh()
      this.labels.set(key,decoder.decode(new Uint8Array(x.buffer,x.at.scratch,n)))
    }
    return this.labels.get(key)
  }
  frame() {
    this.x.frame()
    return this.read()
  }
}

// Symmetric off-headset projection with a minimum horizontal field of view.
// Pointer rays use the very same tangent and camera pitch as this projection.
export function flatInput(input, aspect, point, time, dt, viewer = false, camera = null) {
  input.fill(0)
  const tanY = camera?.tanY ?? (viewer ? Math.max(0.35,0.52/aspect) : Math.max(0.45,0.648/aspect))
  const tanX = tanY*aspect
  const pitch = camera?.pitch ?? (viewer ? 0 : 0.099)
  const y = camera?.y ?? 1.55, x = camera?.x ?? 0, z = camera?.z ?? 0
  const c = Math.cos(pitch), s = Math.sin(pitch)
  input[a.IN_TIME] = time
  input[a.IN_DT] = dt
  input[a.IN_VIEW_COUNT] = 1
  input[a.IN_DEVICE] = a.DEVICE_DESKTOP
  input[a.IN_BEAT] = -1
  let i = a.IN_HEAD
  input[i] = x
  input[i+1] = y
  input[i+2] = z
  input[i+3] = Math.sin(pitch/2)
  input[i+6] = Math.cos(pitch/2)
  i = a.IN_VIEWS
  input[i] = 1
  input[i+5] = c
  input[i+6] = -s
  input[i+9] = s
  input[i+10] = c
  input[i+12] = -x
  input[i+13] = -y*c-z*s
  input[i+14] = y*s-z*c
  input[i+15] = 1
  i += 16
  input[i] = 1/tanX
  input[i+5] = 1/tanY
  input[i+10] = -1.00080032
  input[i+11] = -1
  input[i+14] = -0.080032
  if (viewer) return
  const sx = (point.u*2-1)*tanX
  const sy = (1-2*point.v)*tanY
  const len = Math.sqrt(1+sx*sx+sy*sy)
  const dy = c*sy+s
  const qw = len-(s*sy-c)
  const qlen = Math.sqrt(dy*dy+sx*sx+qw*qw)
  i = a.IN_HANDS + a.HAND_STRIDE
  input[i] = a.HAND_CONTROLLER
  input[i+a.HAND_TRACKED] = a.TRACKED_GRIP | a.TRACKED_AIM
  input[i+a.HAND_TRIGGER] = point.down ? 1 : 0
  for (let k=0;k<2;k++) {
    const j = i + (k ? a.HAND_GRIP : a.HAND_AIM)
    input[j] = x
    input[j+1] = y
    input[j+2] = z
    input[j+3] = dy/qlen
    input[j+4] = -sx/qlen
    input[j+6] = qw/qlen
  }
  input[a.IN_DESKTOP+a.DESK_MOVE_X] = point.dx || 0
  input[a.IN_DESKTOP+a.DESK_MOVE_Z] = point.dz || 0
}
