import { createGLRenderer } from '../xr/host/gl/renderer.js'
import { GameBridge, flatInput } from './bridge.js'

const textures = ['eclipse', 'stone', 'filigree', 'rose', 'patina', 'keepers', 'furnace', 'tide', 'prism', 'smoke']

async function loadTexture(graphics, name, slot) {
  const response = await fetch(new URL('../assets/art/' + name + '.webp',import.meta.url))
  if (!response.ok) throw new Error('Missing surface ' + name)
  const bitmap = await createImageBitmap(await response.blob(), {premultiplyAlpha:'none', colorSpaceConversion:'none'})
  graphics.setTexture(slot,bitmap)
}

export async function boot(canvas, viewer = false) {
  const [graphics, game] = await Promise.all([createGLRenderer(canvas),GameBridge.create()])
  if (!graphics) throw new Error('Veinshot needs WebGL 2. Enable hardware acceleration or try another browser.')
  if (viewer) game.action(16,0)
  const requests = viewer ? [loadTexture(graphics,'filigree',4),loadTexture(graphics,'patina',6),loadTexture(graphics,'smoke',11)] : textures.map((name,i) => loadTexture(graphics,name,i+2))
  if (!viewer) requests.push(graphics.textures.loadFont())
  const point = { u:0.5, v:0.5, down:false, dx:0, dz:0 }
  flatInput(game.x.input,canvas.width/canvas.height,point,0,0,viewer)
  game.frame()
  game.x.sync(graphics)
  graphics.prepare(game.x)
  await Promise.all([...requests, graphics.ready()])
  return { graphics, game, point }
}

export function resize(canvas, maxDpr = 1.7) {
  const dpr = Math.min(maxDpr,window.devicePixelRatio,2180/Math.max(1,canvas.clientWidth))
  const w = Math.max(1, Math.round(canvas.clientWidth*dpr))
  const h = Math.max(1, Math.round(canvas.clientHeight*dpr))
  if (canvas.width !== w) canvas.width = w
  if (canvas.height !== h) canvas.height = h
}
