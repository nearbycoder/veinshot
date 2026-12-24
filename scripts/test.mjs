import {execFileSync} from 'node:child_process'
import {readdirSync} from 'node:fs'
import {join} from 'node:path'
import {build,blood,root} from './build.mjs'

blood('check','game')
blood('test','game')
build()
const files = ['tests','vendor/blood-xr/host/xr'].flatMap(dir=>readdirSync(join(root,dir))
  .filter(name=>name.endsWith('.test.mjs')).map(name=>join(root,dir,name)))
execFileSync(process.execPath,['--test',...files],{cwd:root,stdio:'inherit'})
