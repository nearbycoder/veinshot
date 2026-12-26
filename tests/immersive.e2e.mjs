import assert from 'node:assert/strict'
import {test} from 'node:test'
import {fixture,eyes} from './browser.mjs'
import * as a from '../vendor/blood-xr/host/abi.js'

async function aim(page,[x,y,d],side='right') {
  await page.evaluate(({x,y,d,side})=>{
    const hand=device.controllers[side], from=side==='left' ? -0.13 : 0.13
    hand.position.set(from,1.03,-0.22)
    // The emulator's head is at 1.25 m. The game seated rig brings it to 1.55 m.
    const dx=x-from, dy=y-1.33, dz=-d+0.22
    const w=Math.hypot(dx,dy,dz)-dz
    const n=Math.hypot(dx,dy,w)
    hand.quaternion.set(dy/n,-dx/n,0,w/n)
  },{x,y,d,side})
}
async function button(page,name,value) {
  await page.evaluate(({name,value})=>device.controllers.right.updateButtonValue(name,value),{name,value})
}

test('WebXR enters stereo, aims, shoots, changes to tracked hands, and returns paused',async t=>{
  const {page,clean,progress,errors}=await fixture(t,{viewport:{width:700,height:500},headset:true,listen:true,path:'play/?go=campaign&stats'})
  assert.equal(await page.evaluate(()=>rack.context),null)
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
    // A first visit opens the lesson. Shoot, then load the empty gun by hand:
    // squeeze a charge in the bowl and carry it to the breech.
    assert.equal(await page.evaluate(()=>observed.status[64]),1)
    await aim(page,[0,1.92,5.9])
    await page.waitForFunction(()=>observed.status[61]===1)
    await button(page,'trigger',1)
    await page.waitForFunction(()=>observed.status[64]===2 && observed.status[6]===0)
    await button(page,'trigger',0)
    const left=(x,y,z,grip)=>page.evaluate(([x,y,z,grip])=>{
      const c=device.controllers.left
      c.position.set(x,y,z)
      c.quaternion.set(0,0,0,1)
      c.updateButtonValue('squeeze',grip)
    },[x,y,z,grip])
    await left(-.62,.72,-.49,0)
    await progress(4)
    await left(-.62,.72,-.49,1)
    await progress(4)
    await left(.13,1.0,-.26,1)
    await page.waitForFunction(()=>observed.status[68]===1 && observed.status[6]===6)
    await left(-.25,.9,-.2,0)
    await page.waitForFunction(()=>observed.status[64]===3)
    await page.waitForFunction(()=>rack.targets[3]>0 && outputPeak()>.001)
    const calls=await page.evaluate(()=>soundTrace.map(v=>v.clip))
    for (const clip of ['rail','seat','mirror']) assert.equal(calls.filter(c=>c===clip).length,1,clip)
    assert.equal(await page.evaluate(()=>observed.status[73]),37)
    // Skipping hands over to the first chamber and is remembered.
    await page.evaluate(()=>observed.action(6,0))
    await page.waitForFunction(()=>observed.status[64]===0 && observed.status[2]===0 && observed.status[22]===0 && (observed.profile[127]&16)!==0)
    await progress(12)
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
    assert.ok(await page.evaluate(()=>!rack.speaker && !rack.xr && soundTrace.filter(v=>v.loop).length===4))
    clean()
  } catch (e) {
    const debug=await page.evaluate(()=>[document.body.className,document.querySelector('#toast').textContent,
      observed?.status.slice(0,27).join(','),observed?.status[61],observed?.x.input.slice(0,16).join(','),
      observed?.x.input.slice(312,336).join(',')])
    throw new Error(e.message+'\n'+JSON.stringify([errors,debug]),{cause:e})
  }
})

test('losing the viewer pose suspends play, then the headset desk resumes without firing', async t=>{
  const {page,progress,clean}=await fixture(t,{viewport:{width:700,height:500},headset:true,listen:true,path:'play/?go=campaign'})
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
  await page.waitForFunction(()=>rack.context.state==='suspended' && !rack.voices.size)
  await page.evaluate(()=>{window.trackingLost=false})
  await progress(6)
  // Pause lectern is 1.785 metres forward, with a slight inward slope.
  await aim(page,[-.455,1.682,1.739])
  await progress(6)
  await page.waitForTimeout(150)
  await button(page,'trigger',1)
  await page.waitForFunction(()=>observed.status[0]===1)
  await page.waitForFunction(()=>rack.context.state==='running' && outputPeak()>.001)
  await progress(3)
  await button(page,'trigger',0)
  assert.equal(await page.evaluate(()=>observed.status[22]),1)
  await page.evaluate(()=>testSession.end())
  await page.getByRole('heading',{name:'Paused'}).waitFor()
  clean()
})

test('a connected XR controller can lose both poses without walking or firing at the last target',async t=>{
  const {page,loaded,progress,clean}=await fixture(t,{headset:true,viewport:{width:560,height:350},path:'play/?go=campaign'})
  await page.evaluate(()=>{
    const p=observed.profile.slice()
    p[20]=2 // Smooth walking with the left stick and gun in the same hand.
    p[22]=1
    p[127]|=16
    localStorage.setItem('veinshot.profile.v1',JSON.stringify([...p]))
  })
  await page.reload()
  await loaded()
  await page.getByRole('button',{name:/Enter VR/}).click()
  await page.waitForFunction(()=>observed.x.input[3]===1 && observed.status[0]===1)
  await aim(page,eyes[1],'left')
  await page.waitForFunction(()=>observed.status[61]===1)
  const z=a.IN_HEAD+2
  await page.evaluate(()=>{
    const left=[...testSession.inputSources].find(s=>s.handedness==='left' && s.gamepad)
    const pose=XRFrame.prototype.getPose
    XRFrame.prototype.getPose=function(space,ref) {
      if (window.lost && (space===left.gripSpace || space===left.targetRaySpace)) return null
      return pose.call(this,space,ref)
    }
    device.controllers.left.updateAxes('thumbstick',0,-1)
  })
  await page.waitForFunction(z=>observed.x.input[z]<-.05,z)
  await page.evaluate(()=>{window.lost=true})
  await progress(3)
  const stopped=await page.evaluate(z=>observed.x.input[z],z)
  await page.evaluate(()=>device.controllers.left.updateButtonValue('trigger',1))
  await progress(12)
  const input=await page.evaluate(()=>[...observed.x.input])
  assert.equal(input[a.IN_HANDS],a.HAND_CONTROLLER)
  assert.equal(input[a.IN_HANDS+a.HAND_TRACKED],0)
  assert.equal(input[a.IN_HANDS+a.HAND_STICK_Y],-1)
  assert.equal(input[a.IN_HANDS+a.HAND_TRIGGER],1)
  assert.equal(input[z],stopped)
  await page.evaluate(()=>{window.lost=false})
  await progress(4)
  assert.ok(await page.evaluate(z=>observed.x.input[z],z)<stopped)
  assert.equal(await page.evaluate(()=>observed.status[22]),0)
  await page.evaluate(()=>{
    device.controllers.left.updateAxes('thumbstick',0,0)
    device.controllers.left.updateButtonValue('trigger',0)
  })
  await progress(4)
  await page.evaluate(()=>device.controllers.left.updateButtonValue('trigger',1))
  await page.waitForFunction(()=>observed.status[22]>0)
  await page.evaluate(()=>testSession.end())
  clean()
})

test('a left-handed Choir reload uses the right-hand pinch without firing or using Focus',async t=>{
  const {page,loaded,progress,clean}=await fixture(t,{headset:true,viewport:{width:640,height:420}})
  // Unlock Choir. Select the gun hand through the same setting as a player.
  await page.evaluate(()=>{
    const p=observed.profile.slice()
    p.fill(1,40,43)
    p[1]=1
    localStorage.setItem('veinshot.profile.v1',JSON.stringify([...p]))
  })
  await page.reload()
  await loaded()
  await page.getByRole('button',{name:'Settings'}).click()
  await page.getByLabel('Gun hand').selectOption('1')
  await page.getByRole('button',{name:'Back'}).click()
  await page.getByRole('button',{name:/Rooms/}).click()
  await page.locator('.room[data-id="0"]').click()
  await page.getByRole('heading',{name:'The offering'}).waitFor()
  await page.getByRole('button',{name:/Enter VR/}).click()
  await page.waitForFunction(()=>observed.x.input[3]===1)
  await page.evaluate(()=>{
    device.primaryInputMode='hand'
    const {left,right}=device.hands
    for(const hand of [left,right]) hand.quaternion.set(0,0,0,1)
    left.position.set(-.15,1.01,-.175)
    right.position.set(.62,.72,-.49)
  })
  await page.waitForFunction(()=>observed.x.input[80]===2 && observed.x.input[312]===2)
  await progress(5)
  await page.evaluate(()=>device.hands.left.setPinchValueImmediate(1))
  await page.waitForFunction(()=>observed.status[8]===1 && observed.status[6]===1)
  await page.evaluate(()=>device.hands.left.setPinchValueImmediate(0))
  await progress(4)
  await page.evaluate(()=>device.hands.right.setPinchValueImmediate(1))
  await progress(5)
  await page.evaluate(()=>device.hands.right.position.set(-.15,1.01,-.23))
  await page.waitForFunction(()=>observed.status[68]===1 && observed.status[6]===2)
  await page.evaluate(()=>device.hands.right.setPinchValueImmediate(0))
  await progress(5)
  assert.deepEqual(await page.evaluate(()=>[observed.status[22],observed.status[14],observed.status[15]]),[1,1,0])
  await page.evaluate(()=>testSession.end())
  await page.getByRole('heading',{name:'Paused'}).waitFor()
  clean()
})
