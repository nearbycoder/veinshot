// An optional smoke test for the same OpenXR session used on both mobile
// platforms. Only use an explicitly selected, in-process Monado runtime.
import {execFileSync} from 'node:child_process'
import {readFileSync} from 'node:fs'
import {resolve,join} from 'node:path'
import {compile,out} from './check.mjs'
import {root} from '../scripts/build.mjs'

if (!process.env.XR_RUNTIME_JSON) throw new Error('Set XR_RUNTIME_JSON to an in-process Monado manifest. See docs/native.md.')
const manifest=resolve(process.env.XR_RUNTIME_JSON)
const runtime=JSON.parse(readFileSync(manifest,'utf8')).runtime
if (!/monado/i.test(runtime.library_path)) throw new Error('Only Monado with the simulated driver is supported for this test.')
await compile()
const app=join(out,'check-session')
execFileSync(process.env.CC||'cc',['-Wall','-Wextra','-Werror','-Wno-missing-field-initializers',
  '-std=gnu11','-O2','-I'+out,'native/session-test.c','native/xr.c','native/actions.c','native/graphics.c',
  'native/renderer.c','native/engine.c','native/audio.c','-Wl,-rpath,$ORIGIN','-L'+out,
  '-lveinshot','-lopenxr_loader','-lEGL','-lGLESv2','-lwebp','-lpng','-lm','-o',app],
  {stdio:'inherit',cwd:root})
execFileSync(app,[],{cwd:out,stdio:'inherit',timeout:60000,env:{
  ...process.env,XR_RUNTIME_JSON:manifest,EGL_PLATFORM:'surfaceless',XRT_COMPOSITOR_NULL:'1',
  SIMULATED_ENABLE:'1', SIMULATED_LEFT:'simple', SIMULATED_RIGHT:'simple'
}})
