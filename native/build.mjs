// Native OpenXR builds. No Java runtime code, Gradle or remote asset fetches
// on device. The only downloaded binary is the pinned Khronos loader for ARM64.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { cpSync,existsSync,mkdirSync,readFileSync,readdirSync,rmSync,writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { root,toolEnv,compileBlood } from '../scripts/build.mjs'
import { generate,pcm } from './generate.mjs'

const base=join(root,'.work'),loader=join(base,'loader'),out=join(base,'android')
const result=join(root,'reports','apks')
const {ANDROID_HOME:sdk,ANDROID_NDK_HOME:ndk,JAVA_HOME:java}=process.env
if (!sdk || !ndk || !java) throw Error('Set ANDROID_HOME, ANDROID_NDK_HOME and JAVA_HOME. See docs/native.md.')
const tools=join(sdk,'build-tools','35.0.0'),jar=join(sdk,'platforms','android-35','android.jar')
const llvm=join(ndk,'toolchains/llvm/prebuilt')
const bin=join(llvm,readdirSync(llvm).find(name=>name.endsWith('x86_64')),'bin')
const clang=join(bin,'clang'),glue=join(ndk,'sources/android/native_app_glue')
const dir=join(out,'pack'),libs=join(dir,'lib','arm64-v8a'),assets=join(dir,'assets')
const sha=file=>createHash('sha256').update(readFileSync(file)).digest('hex')
const run=(cmd,args,opts={})=>execFileSync(cmd,args,{stdio:['ignore','inherit','inherit'],cwd:root,env:toolEnv,...opts})
const output=(cmd,args)=>run(cmd,args,{stdio:['ignore','pipe','inherit'],encoding:'utf8'})
const version='1.1.65'
const checksum='a298c326085b09181c85235fb04d37510939bd30938ed4322c093c09780e8643'
const aar=join(loader,'openxr.aar')
const url='https://repo.maven.apache.org/maven2/org/khronos/openxr/openxr_loader_for_android/'+version+'/openxr_loader_for_android-'+version+'.aar'

function fetchLoader() {
  mkdirSync(loader,{recursive:true})
  if (!existsSync(aar) || sha(aar)!==checksum)
    run('curl',['-fLSs','--retry','3','-o',aar,url])
  if (sha(aar)!==checksum) throw Error('Khronos OpenXR archive did not match its SHA256')
  run('python3',['native/archive.py','extract',aar])
}

function manifest(quest) {
  const features=quest?
    '<uses-feature android:name="android.hardware.vr.headtracking" android:version="1" android:required="true"/>\n'+
    '  <uses-feature android:name="oculus.software.handtracking" android:required="false"/>\n'+
    '  <uses-permission android:name="com.oculus.permission.HAND_TRACKING"/>':
    '<uses-feature android:name="android.software.xr.api.openxr" android:version="0x00010001" android:required="true"/>'
  const app=quest?
    '<meta-data android:name="com.oculus.supportedDevices" android:value="quest3|quest3s"/>\n'+
    '    <meta-data android:name="com.oculus.handtracking.version" android:value="V2.0"/>':
    '<uses-native-library android:name="libopenxr.google.so" android:required="false"/>\n'+
    '    <property android:name="android.window.PROPERTY_XR_ACTIVITY_START_MODE" android:value="XR_ACTIVITY_START_MODE_FULL_SPACE_UNMANAGED"/>'
  const category=quest?'<category android:name="com.oculus.intent.category.VR"/>':''
  return readFileSync(join(root,'native/AndroidManifest.xml'),'utf8')
    .replace('__FLAVOR__',quest?'quest':'androidxr').replace('__SDK__',quest?'34':'35')
    .replace('<!-- PLATFORM_FEATURES -->',features).replace('<!-- PLATFORM_APP -->',app)
    .replace('<!-- PLATFORM_CATEGORY -->',category)
}

function debugKey() {
  const key=join(base,'debug.keystore')
  if (!existsSync(key)) run(join(java,'bin/keytool'),['-genkeypair','-storetype','PKCS12',
    '-keystore',key,'-alias','androiddebugkey','-storepass','android','-keyalg','RSA','-keysize','2048',
    '-validity','3650','-dname','CN=Android Debug,O=Veinshot,C=US'])
  return key
}

function verifyLibraries() {
  for (const file of readdirSync(libs)) {
    const text=output(join(bin,'llvm-readelf'),['-h','-lW','-d','--dyn-syms',join(libs,file)])
    if (!text.includes('AArch64') || !text.includes('['+file+']')) throw Error('Wrong ABI or soname for '+file)
    const loads=text.split('\n').filter(line=>line.trim().startsWith('LOAD '))
    if (!loads.length || loads.some(line=>Number(line.trim().split(/\s+/).at(-1))<16384))
      throw Error('Unaligned ELF segment in '+file)
    if (file.endsWith('_host.so')) {
      for (const s of ['[libveinshot.so]','[libopenxr_loader.so]','ANativeActivity_onCreate','xrEndFrame','bxr_frame'])
        if (!text.includes(s)) throw Error('Missing native symbol or dependency '+s)
    }
  }
}

function compile(quest) {
  const target='--target=aarch64-linux-android32'
  const common=[target,'-std=c11','-O3','-fPIC','-Wall','-Wextra','-Werror',
    '-Wno-missing-field-initializers','-I'+glue,'-I'+out,'-I'+join(loader,'prefab/modules/headers/include')]
  const host=join(libs,'libveinshot_host.so')
  run(clang,[...common,...(quest?['-DVEINSHOT_QUEST']:[]),'-shared','-Wl,--no-undefined',
    '-Wl,-z,max-page-size=16384','-Wl,-soname,libveinshot_host.so','-Wl,--build-id=sha1',
    'native/android.c','native/xr.c','native/actions.c','native/graphics.c','native/audio.c','native/renderer.c','native/engine.c',
    join(out,'glue.o'),'-L'+libs,'-lveinshot','-lopenxr_loader','-lGLESv3','-lEGL','-ljnigraphics',
    '-landroid','-llog','-lm','-laaudio','-o',host])
  run(join(bin,'llvm-strip'),['--strip-unneeded',host])
  verifyLibraries()
}

function pack(quest) {
  compile(quest)
  const label='veinshot-'+(quest?'quest':'android-xr')
  const loose=join(out,'app.apk'),aligned=join(out,'aligned.apk')
  const apk=join(result,label+'.apk')
  const xml=join(out,'AndroidManifest.xml')
  writeFileSync(xml,manifest(quest))
  run(join(tools,'aapt2'),['link','--manifest',xml,'-I',jar,'-o',loose,join(out,'res.zip')])
  run('python3',['native/archive.py','append',loose,dir])
  run(join(tools,'zipalign'),['-f','-P','16','4',loose,aligned])
  run(join(tools,'apksigner'),['sign','--ks',debugKey(),'--ks-pass','pass:android','--out',apk,aligned])
  run(join(tools,'apksigner'),['verify','--verbose',apk])
  run(join(tools,'zipalign'),['-c','-P','16','4',apk])
  const metadata=output(join(tools,'aapt2'),['dump','badging',apk])
  if (!metadata.includes("native-code: 'arm64-v8a'") || !metadata.includes("launchable-activity: name='android.app.NativeActivity'") ||
      !metadata.includes(quest?'android.hardware.vr.headtracking':'android.software.xr.api.openxr')) throw Error(metadata)
  const data=output(join(tools,'aapt2'),['dump','xmltree',apk,'--file','AndroidManifest.xml'])
  for (const entry of ['veinshot_host','IMMERSIVE_HMD',...(quest?['quest3|quest3s','com.oculus.intent.category.VR']:
    ['XR_ACTIVITY_START_MODE_FULL_SPACE_UNMANAGED','libopenxr.google.so'])])
    if (!data.includes(entry)) throw Error('Missing manifest entry '+entry)
  writeFileSync(join(out,label+'.txt'),metadata+'\n'+data)
  console.log('Verified',label,sha(apk))
  return sha(apk)+'  '+label+'.apk'
}

rmSync(out,{recursive:true,force:true})
for (const folder of [out,result,libs,assets]) mkdirSync(folder,{recursive:true})
fetchLoader()
await generate(out)
compileBlood(['build','game','--emit','cdylib','--release','--target','android-arm64','-o',join(libs,'libveinshot.so')],
  {...toolEnv,BLOOD_CC:join(root,'native','cc-android.sh'),BXR_NDK_CLANG:clang})
run(clang,['--target=aarch64-linux-android32','-Wall','-O2','-fPIC','-c',join(glue,'android_native_app_glue.c'),'-o',join(out,'glue.o')])
cpSync(join(loader,'jni/arm64-v8a/libopenxr_loader.so'),join(libs,'libopenxr_loader.so'))
cpSync(join(loader,'META-INF/LICENSE'),join(assets,'OpenXR-LICENSE.txt'))
cpSync(join(root,'LICENSE'),join(assets,'LICENSE.txt'))
cpSync(join(root,'licenses'),join(assets,'licenses'),{recursive:true})
cpSync(join(root,'vendor/blood-xr/LICENSE'),join(assets,'Blood-XR-LICENSE.txt'))
cpSync(join(root,'vendor/blood-xr/assets/font'),join(assets,'font'),{recursive:true})
for (const map of ['eclipse','stone','filigree','rose','patina','keepers','furnace','tide','prism','smoke']) {
  cpSync(join(root,'assets/art',map+'.webp'),join(assets,'art',map+'.webp'))
}
await pcm(assets)
run(join(tools,'aapt2'),['compile','--dir',join(root,'native/res'),'-o',join(out,'res.zip')])
writeFileSync(join(result,'SHA256SUMS'),[pack(true),pack(false)].join('\n')+'\n')
console.log('Development APKs in',result)
