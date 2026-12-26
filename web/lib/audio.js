import * as a from '../xr/host/abi.js'
import { State as S, optionAt } from './bridge.js'

// These are recordings. Pitch and position come from Blood, including the
// firing hand, a bouncing round, and the exact point where the glass broke.
export const clips = ['vesper','choir','needle','volta','cylinder','bank','glass','rupture','switch','break','bell','bolt','forge','dusk','lament','dart','thump','lance','revenant','seat','dry','draw','dread','chime','parallax','ricochetlow','ricochetmid','ricochethigh','rail','hit','crush','mirror','clean','clear','keeper']
const loops = [12,13,14,24]
const SPOTTER = 31
export const clipURL = i => new URL('../assets/audio/'+clips[i]+'.mp3',import.meta.url)
const trim = [1,1,1,0.55,1,1.42,1,0.88,1.34,1,0.73,1,0,0,0,0.62,0.9,0.72,0.8,0.86,0.6,0.7,0.62,0.4]
const MAX_SOURCES = 18
// Music and air step back for heavy impacts, ricochets and the spotter.
const LOUD = new Set([1,7,16,17,25,26,27])
const HALL = 0.2, HALL_SECONDS = 1.4, OPEN = 20000, CLOSED = 620

// Seeded noise that decays 60 dB and grows darker, at unit energy per channel.
function hall(ctx) {
  const rate = ctx.sampleRate, n = Math.floor(rate*HALL_SECONDS)
  const room = ctx.createBuffer(2,n,rate)
  let seed = 0x5eed
  for (let c=0;c<2;c++) {
    const data = room.getChannelData(c)
    let low = 0, energy = 0
    for (let i=Math.floor(rate*0.012);i<n;i++) {
      seed = Math.imul(seed,1664525)+1013904223|0
      const t = i/n
      low += (seed/0x80000000-low)*(0.62-0.5*t)
      data[i] = low*Math.pow(10,-3*t)
      energy += data[i]*data[i]
    }
    const scale = 1/Math.sqrt(energy)
    for (let i=0;i<n;i++) data[i] *= scale
  }
  return room
}

export class AudioRack {
  constructor() {
    this.context = null
    this.voices = new Set()
    this.buffers = []
    this.loading = new Set()
    this.waiting = new Map()
    this.music = []
    this.targets = []
    this.stopped = false
    this.silent = false
    this.audible = false
    this.duckEnd = 0
    this.lastHead = new Float32Array(7)
    this.lastHead.fill(NaN)
  }
  // Decode the short recordings in parallel with the textures. This
  // decoder has no speaker output. A real audio device opens on input only.
  warm() {
    if (!globalThis.OfflineAudioContext) return
    try {
      const decoder = new OfflineAudioContext(2,1,48000)
      for (let i=0;i<clips.length;i++) if (!loops.includes(i)) this.load(i,decoder)
    } catch { /* Some browsers need a gesture even to decode. */ }
  }
  unlock() {
    if (this.stopped || this.silent || !globalThis.AudioContext) return
    if (this.context) {
      if (this.context.state !== 'running') this.context.resume().catch(()=>{})
      return
    }
    try {
      const ctx = this.context = new AudioContext({latencyHint:'interactive'})
      this.main = ctx.createGain()
      this.main.gain.value = 0
      const limit = ctx.createDynamicsCompressor()
      limit.threshold.value = -6
      limit.ratio.value = 5
      limit.knee.value = 5
      limit.attack.value = 0.002
      limit.release.value = 0.18
      // The compressor can overshoot on a cluster of explosions. Give its
      // output 6 dB of headroom into the same soft knee as native/audio.c.
      const pad = ctx.createGain(), ceiling = ctx.createWaveShaper()
      pad.gain.value = 0.5
      ceiling.curve = Float32Array.from({length:4097},(_,i)=>{
        const x = i/1024-2, level = Math.abs(x)
        return level<=0.72 ? x : Math.sign(x)*(1-0.0784/(level-0.44))
      })
      this.main.connect(limit).connect(pad).connect(ceiling).connect(ctx.destination)
      this.bed = ctx.createGain()
      this.veil = ctx.createBiquadFilter()
      this.veil.type = 'lowpass'
      this.veil.Q.value = 0.5
      this.veil.frequency.value = OPEN
      this.bed.connect(this.veil).connect(this.main)
      this.effects = ctx.createGain()
      this.effects.connect(this.main)
      this.speech = ctx.createGain()
      this.speech.connect(this.main)
      this.hall = ctx.createGain()
      this.hall.gain.value = HALL
      this.impulse = hall(ctx)
      ctx.resume().catch(()=>{})
      for (let i=0;i<clips.length;i++) this.load(i)
    } catch {
      this.stopped = true
    }
  }
  async load(i,decoder=this.context) {
    if (this.buffers[i] || this.loading.has(i)) return
    this.loading.add(i)
    try {
      const res = await fetch(clipURL(i))
      if (!res.ok) return
      const buf = await decoder.decodeAudioData(await res.arrayBuffer())
      this.buffers[i] = buf
      const queued = this.waiting.get(i)
      if (queued && performance.now()-queued.time < 160) this.play(i,...queued.args)
      const index = loops.indexOf(i)
      if (index >= 0) {
        const gain = this.context.createGain()
        gain.gain.value = 0
        const src = this.context.createBufferSource()
        src.buffer = buf
        src.loop = true
        src.connect(gain).connect(this.bed)
        src.start()
        this.music[index] = gain.gain
        this.targets[index] = -1
      }
    } catch (e) { console.warn('Silent clip',clips[i],e.message) }
    finally {
      this.loading.delete(i)
      this.waiting.delete(i)
      if (!this.buffers[i] && this.context && decoder!==this.context) this.load(i)
    }
  }
  setSilent(mute) {
    this.silent = mute
    if (!this.context || this.stopped) return
    if (mute) {
      this.reset()
      this.context.suspend().catch(()=>{})
    }
    else this.context.resume().catch(()=>{})
  }
  // Discard queued decodes as well as live sources. A suspended context would
  // otherwise replay the last shot and any unfinished words on return.
  reset() {
    this.waiting.clear()
    for (const src of this.voices) src.stop()
    this.voices.clear()
    this.speaker = null
    if (this.room) {
      this.hall.disconnect()
      this.room.disconnect()
      this.room = null
    }
    this.duckEnd = 0
    if (this.bed) {
      const now = this.context.currentTime
      this.bed.gain.cancelScheduledValues(now)
      this.bed.gain.setTargetAtTime(1,now,0.04)
    }
  }
  listen(input) {
    const p = this.lastHead, base = a.IN_HEAD
    let moved = false
    for (let i=0;i<7;i++) {
      if (input[base+i] !== p[i]) moved = true
      p[i] = input[base+i]
    }
    if (!moved) return
    const l = this.context.listener
    const x = p[3], y = p[4], z = p[5], w = p[6]
    const fx = -2*(x*z+w*y), fy = 2*(w*x-y*z), fz = 2*(x*x+y*y)-1
    const ux = 2*(x*y-w*z), uy = 1-2*(x*x+z*z), uz = 2*(y*z+w*x)
    if (l.forwardX) {
      l.positionX.value = p[0]
      l.positionY.value = p[1]
      l.positionZ.value = p[2]
      l.forwardX.value = fx
      l.forwardY.value = fy
      l.forwardZ.value = fz
      l.upX.value = ux
      l.upY.value = uy
      l.upZ.value = uz
    } else {
      l.setPosition(p[0],p[1],p[2])
      l.setOrientation(fx,fy,fz,ux,uy,uz)
    }
  }
  play(id, volume, pitch = 1, x = NaN, y, z) {
    const ctx = this.context, buffer = this.buffers[id]
    const voice = id >= SPOTTER
    if (!ctx || this.silent || !this.audible ||
        (voice ? !this.voiceLevel || this.speaker : !this.fxLevel)) return
    if (!buffer) {
      if (!voice && this.loading.has(id)) this.waiting.set(id,{time:performance.now(),args:[volume,pitch,x,y,z]})
      return
    }
    if (this.voices.size >= MAX_SOURCES) {
      if (!voice) return
      // A late Keeper call can arrive while all slots hold impact tails.
      const oldest = this.voices.values().next().value
      oldest.stop()
      this.voices.delete(oldest)
    }
    const src = ctx.createBufferSource()
    src.buffer = buffer
    src.playbackRate.value = Math.max(0.2,pitch)
    const gain = ctx.createGain()
    gain.gain.value = volume * (trim[id] || 1)
    if (Number.isFinite(x)) {
      const at = ctx.createPanner()
      at.panningModel = this.voices.size < 6 ? 'HRTF' : 'equalpower'
      at.distanceModel = 'inverse'
      at.refDistance = 5.5
      at.rolloffFactor = 0.82
      at.setPosition(x,y,z)
      src.connect(at).connect(gain)
      if (!this.room) {
        this.room = ctx.createConvolver()
        this.room.normalize = false
        this.room.buffer = this.impulse
        this.hall.connect(this.room).connect(this.effects)
      }
      gain.connect(this.hall)
    } else src.connect(gain)
    gain.connect(voice ? this.speech : this.effects)
    this.voices.add(src)
    if (voice) this.speaker = src
    src.onended = () => {
      if (this.speaker === src) this.speaker = null
      this.voices.delete(src)
      gain.disconnect()
      src.disconnect()
    }
    src.start()
    if (voice || LOUD.has(id)) this.duck(voice ? buffer.duration : 0.2)
  }
  duck(seconds) {
    const g = this.bed.gain, now = this.context.currentTime
    if (this.duckEnd >= now+seconds) return
    this.duckEnd = now+seconds
    g.cancelScheduledValues(now)
    g.setTargetAtTime(0.42,now,0.015)
    g.setTargetAtTime(1,this.duckEnd,0.36)
  }
  fade(index, level) {
    if (!this.music[index] || this.targets[index] === level) return
    this.targets[index] = level
    this.music[index].setTargetAtTime(level,this.context.currentTime,0.26)
  }
  tick(game, xr) {
    const {x,status:s,profile:p} = game
    if (this.context && !this.stopped) {
      const master = p[28] / 10
      const music = p[29] / 10
      const effects = optionAt(p,19)/10, voice = optionAt(p,20)/10
      const play = s[0] === S.play
      const result = s[0] === S.won || s[0] === S.finished || s[0] === S.lost
      if (this.serial !== s[28] || this.xr !== !!xr ||
          (this.state !== s[0] && !play && !result) || (this.audible && !master) ||
          (this.fxLevel && !effects) || (this.voiceLevel && !voice)) this.reset()
      this.serial = s[28]
      this.state = s[0]
      this.xr = !!xr
      if (this.fxLevel !== effects) {
        this.fxLevel = effects
        this.effects.gain.setTargetAtTime(effects,this.context.currentTime,0.012)
      }
      if (this.voiceLevel !== voice) {
        this.voiceLevel = voice
        this.speech.gain.setTargetAtTime(voice,this.context.currentTime,0.012)
      }
      if (this.master !== master) {
        if (this.master === undefined) this.main.gain.value = master
        else this.main.gain.setTargetAtTime(master,this.context.currentTime,0.038)
        this.master = master
      }
      this.audible = master > 0 && !this.silent
      if (this.audible) this.listen(x.input)
      const boss = play && s[41] > 0
      const mirror = play && !boss && s[72] && this.music[3]
      const focus = play && s[15] > 0
      if (this.focus !== focus) {
        this.focus = focus
        this.veil.frequency.setTargetAtTime(focus ? CLOSED : OPEN,this.context.currentTime,0.07)
      }
      this.fade(0,effects * (play ? 0.33 : 0.21))
      this.fade(1,boss || mirror ? 0 : music * (play ? 0.53 : 0.68))
      this.fade(2,boss ? music * 0.49 : 0)
      this.fade(3,mirror ? music * 0.53 : 0)
    }
    const n = x.out[a.OUT_EVENTS], u = x.events, f = x.eventFloats
    for (let i=0;i<n;i++) {
      const off = i*a.EVENT_STRIDE, id = u[off+1]
      if (u[off] === a.EVENT_SOUND) this.play(id,f[off+2],f[off+3],f[off+4],f[off+5],f[off+6])
      else if (u[off] === a.EVENT_HAPTIC) xr?.pulse(id,f[off+2],f[off+3])
    }
  }
}
