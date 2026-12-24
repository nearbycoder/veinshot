// Reusable responsive review tool. No debug scripts or screenshot helpers are
// delivered to the browser. Screens are written to reports/ at 1 CSS px.
import {mkdirSync} from 'node:fs'
import {join} from 'node:path'
import {root} from '../scripts/build.mjs'
import {serve} from '../scripts/serve.mjs'
import {launch} from './browser.mjs'
const {server,url}=await serve()
const browser=await launch()
const dir=join(root,'reports')
mkdirSync(dir,{recursive:true})
try {
  const dimensions=process.argv.slice(2).length?process.argv.slice(2):['1440x900','1280x720','390x844','844x390','768x1024']
  for(const dim of dimensions) {
    const [width,height]=dim.split('x').map(Number)
    const page=await browser.newPage({viewport:{width,height},deviceScaleFactor:1,reducedMotion:'reduce',isMobile:width<=900,hasTouch:width<=900})
    page.on('pageerror',e=>console.error(e.message))
    page.on('response',r=>{if (r.status()>=400) console.error(r.status(),r.url())})
    await page.goto(url)
    await page.evaluate(()=>document.fonts.ready)
    const sections=process.env.SECTIONS?.split(',')||['overview']
    for(const id of sections) {
      await page.evaluate(id=>{
        const node=document.getElementById(id)
        window.scrollTo(0,Math.max(0,node.getBoundingClientRect().top+window.scrollY-(id==='overview'?0:12)))
      },id)
      if (id==='arsenal') await page.waitForSelector('.turntable.rendered',{timeout:5000}).catch(()=>{})
      await page.evaluate(()=>Promise.allSettled(Array.from(document.images).filter(i=>i.src && i.getBoundingClientRect().top<innerHeight).map(i=>i.decode())))
      await page.screenshot({path:join(dir,id+'-'+dim+'.png'),animations:'disabled'})
    }
    console.log(dim,await page.evaluate(()=>[document.documentElement.scrollWidth,document.documentElement.scrollHeight]))
    await page.close()
  }
} finally { await browser.close(); server.close() }
