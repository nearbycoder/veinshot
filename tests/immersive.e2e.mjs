import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fixture,eyes} from './browser.mjs'
import * as a from '../vendor/blood-xr/host/abi.js'

async function aim(page,[x,y,d]) {
  await page.evaluate(({x,y,d})=>{
    const right=device.controllers.right
    right.position.set(0.13,1.03,-0.22)
    // The emulator's head is at 1.25 m. The game seated rig brings it to 1.55 m.
    const dx=x-0.13, dy=y-1.33, dz=-d+0.22
    const w=Math.hypot(dx,dy,dz)-dz
    const n=Math.hypot(dx,dy,w)
    right.quaternion.set(dy/n,-dx/n,0,w/n)
  },{x,y,d})
}
async function button(page,name,value) {
  await page.evaluate(({name,value})=>device.controllers.right.updateButtonValue(name,value),{name,value})
}

test('WebXR enters stereo, aims, shoots, changes to tracked hands, and returns paused',async t=>{
  const {page,clean,progress,errors}=await fixture(t,{viewport:{width:700,height:500},headset:true,path:'play/?go=campaign&stats'})
  await page.getByRole('button',{name:/Enter VR/}).click()
  try {
    await page.waitForFunction(()=>observed.x.input[3]===1)
    await progress(4)
    const report=await page.evaluate(()=>({
      Hz:observed.x.input[5],
      eyes:observed.x.input[2],
      hand:observed.x.input[312],height:observed.x.input[9],
      features:initFeatures,
      frame:document.body.className,
      draws:observed.x.out[0],
    }))
    assert.equal(report.Hz,90)
    assert.equal(report.eyes,2)
    assert.equal(report.hand,a.HAND_CONTROLLER)
    assert.ok(Math.abs(report.height-1.55)<0.01)
    assert.ok(report.features.includes('hand-tracking'))
    assert.ok(report.draws>20)
    for (const [i,target] of eyes.slice(0,2).entries()) {
      await aim(page,target)
      await page.waitForFunction(()=>observed.status[61]===1 && observed.status[60]===0)
      await button(page,'trigger',1)
      await page.waitForFunction(i=>observed.status[21]>i,i)
      await button(page,'trigger',0)
      await progress(2)
    }
    await page.evaluate(()=>{
      device.primaryInputMode='hand'
      device.hands.right.position.set(.1,1.14,-.2)
      device.hands.left.position.set(-.1,1.14,-.2)
    })
    await page.waitForFunction(()=>observed.x.input[312]===2 && (observed.x.input[313]&4)!==0)
    await progress(4)
    await page.evaluate(()=>device.hands.right.setPinchValueImmediate(1))
    await page.waitForFunction(()=>observed.status[22]>2)
    await page.evaluate(()=>device.hands.right.setPinchValueImmediate(0))
    await page.evaluate(()=>testSession.end())
    await page.getByRole('heading',{name:'Paused'}).waitFor()
    await page.getByRole('button',{name:'Resume'}).click()
    await page.waitForFunction(()=>observed.x.input[3]===0&&observed.x.input[2]===1&&observed.status[0]===1)
    clean()
  } catch (e) {
    const debug=await page.evaluate(()=>[document.body.className,document.querySelector('#toast').textContent,
      observed?.status.slice(0,27).join(','),observed?.status[61],observed?.x.input.slice(0,16).join(','),
      observed?.x.input.slice(312,336).join(',')])
    throw new Error(e.message+'\n'+JSON.stringify([errors,debug]),{cause:e})
  }
})

test('losing the viewer pose suspends play, then the headset desk resumes without firing', async t=>{
  const {page,progress,clean}=await fixture(t,{viewport:{width:700,height:500},headset:true,path:'play/?go=campaign'})
  await page.getByRole('button',{name:/Enter VR/}).click()
  await page.waitForFunction(()=>observed.x.input[3]===1)
  await progress(4)
  await aim(page,eyes[0])
  await button(page,'trigger',1)
  await page.waitForFunction(()=>observed.status[22]===1)
  await button(page,'trigger',0)
  await page.evaluate(()=>{
    const read=XRFrame.prototype.getViewerPose
    window.trackingLost=true
    XRFrame.prototype.getViewerPose=function(space) {
      return window.trackingLost?null:read.call(this,space)
    }
  })
  await page.waitForFunction(()=>observed.status[0]===2)
  await page.evaluate(()=>{window.trackingLost=false})
  await progress(6)
  // Pause lectern is 1.785 metres forward, with a slight inward slope.
  await aim(page,[-.455,1.682,1.739])
  await progress(6)
  await page.waitForTimeout(150)
  await button(page,'trigger',1)
  await page.waitForFunction(()=>observed.status[0]===1)
  await progress(3)
  await button(page,'trigger',0)
  assert.equal(await page.evaluate(()=>observed.status[22]),1)
  await page.evaluate(()=>testSession.end())
  await page.getByRole('heading',{name:'Paused'}).waitFor()
  clean()
})
