import { execFileSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { delimiter, join, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { createHash } from 'node:crypto'
import { catalog } from './catalog.mjs'

export const root = fileURLToPath(new URL('..', import.meta.url))
export const bin = join(root, 'dist')
export const toolEnv = {
  ...process.env,
  PATH: [join(root, '.work/blood/bin'), process.env.PATH, join(homedir(), '.blood/bin'), '/opt/homebrew/opt/lld/bin'].join(delimiter),
}

// The Blood store assigns IDs incrementally. Reusing one after edits can
// change optimized function ordering even when the inputs are identical.
// Isolate each release compile while keeping the interactive test cache.
export function compileBlood(args,env=toolEnv) {
  if (args[0]!=='build') return execFileSync('blood',args,{cwd:root,env,stdio:'inherit'})
  mkdirSync(join(root,'.work'),{recursive:true})
  const db=mkdtempSync(join(root,'.work/compile-'))
  try {
    execFileSync('blood',['--db',db,...args],{cwd:root,env,stdio:'inherit'})
  } finally {
    rmSync(db,{force:true,recursive:true})
  }
}
export function blood(...args) { return compileBlood(args) }

export function site() {
  const publish = (dir, target = dir) => cpSync(join(root, dir), join(bin, target), {
    recursive: true, filter: (src) => !src.endsWith('.test.mjs'),
  })
  publish('web', '')
  publish('assets')
  publish('vendor/blood-xr/host', 'xr/host')
  publish('vendor/blood-xr/assets', 'xr/assets')
  publish('vendor/blood-xr/LICENSE', 'xr/LICENSE')
  publish('LICENSE')
  publish('licenses/blood')
  writeFileSync(join(bin, '.nojekyll'), '')
  writeFileSync(join(bin,'catalog.json'),JSON.stringify(catalog(readFileSync(join(bin,'veinshot.wasm')))))
  // Updating any resource changes the cache name. Never cache a local save.
  const files = readdirSync(bin, {recursive:true,withFileTypes:true})
    .filter(e => e.isFile() && e.name !== 'sw.js' && !e.name.startsWith('.'))
    .map(e => join(e.parentPath,e.name).slice(bin.length+1).split(sep).join('/')).sort()
  const digest = createHash('sha256')
  for (const file of files) digest.update(file).update(readFileSync(join(bin,file)))
  if (existsSync(join(root, 'scripts/worker.js'))) {
    const template = readFileSync(join(root,'scripts/worker.js'),'utf8')
    writeFileSync(join(bin,'sw.js'),template.replace('__CACHE__',digest.update(template).digest('hex').slice(0,16))
      .replace('__CORE__', JSON.stringify(files.filter(file => !/\.(mp4|webm|vtt|apk)$|previews\/room-(?![05]\.)|^downloads\//.test(file)))))
  }
}

export function build() {
  if (!process.argv.includes('--site')) {
    rmSync(bin, {recursive:true,force:true})
    mkdirSync(bin, {recursive:true})
    const file = join(bin,'veinshot.wasm')
    const extra = process.argv.includes('--symbols') ? ['--symbols'] : []
    blood('build', 'game', '--target', 'wasm32-unknown-unknown', '--emit', 'cdylib', '--release', ...extra, '-o', file)
    const wasm = readFileSync(file)
    const module = new WebAssembly.Module(wasm)
    if (WebAssembly.Module.imports(module).length) throw new Error('Game must be self-contained')
    console.log('Veinshot module is %i bytes (%i gzipped)', wasm.length, gzipSync(wasm).length)
  }
  site()
}
if (process.argv[1] === fileURLToPath(import.meta.url)) build()
