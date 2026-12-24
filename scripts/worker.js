// Scope the cache to this Pages project. The new worker waits for the old
// game tabs to close, so an upgrade never swaps the ABI out mid-session.
const scope = self.registration.scope
const prefix = 'veinshot-'+scope+'-'
const version = prefix+'__CACHE__'
const core = __CORE__.map(path=>new URL(path,scope).href)
const inBuild = new Set(core)
const root = new URL(scope).pathname

self.addEventListener('install', e=>{
  e.waitUntil((async()=>{
    const cache = await caches.open(version)
    try {
      // Reload bypasses a stale HTTP entry left by a previous Pages deployment.
      for (let i=0;i<core.length;i+=8) {
        await cache.addAll(core.slice(i,i+8).map(url=>new Request(url,{cache:'reload'})))
      }
    } catch (error) {
      await caches.delete(version)
      throw error
    }
  })())
})

self.addEventListener('activate', e=>{
  e.waitUntil((async()=>{
    for (const key of await caches.keys()) {
      if (key.startsWith(prefix) && key!==version) await caches.delete(key)
    }
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', e=>{
  const req=e.request
  const url=new URL(req.url)
  if (req.method!=='GET' || url.origin!==self.location.origin || !url.pathname.startsWith(root)) return
  let path=url.pathname.slice(root.length)
  if (!path || path==='play/') path+='index.html'
  const resource=new URL(path,scope).href
  const preview=/^assets\/previews\/room-\d+\.webp$/.test(path)
  if (!inBuild.has(resource) && !preview) return
  e.respondWith((async()=>{
    const cache=await caches.open(version)
    let result=await cache.match(resource)
    if (!result) {
      result=await fetch(resource)
      if (result.ok && result.status===200) await cache.put(resource,result.clone()).catch(()=>{})
    }
    // Safari and some Android builds stream audio with Range requests.
    const match=/^bytes=(\d+)-(\d*)$/.exec(req.headers.get('range')||'')
    if (!match || !result.ok) return result
    const data=await result.arrayBuffer()
    const start=Number(match[1]),end=Math.min(data.byteLength-1,match[2]?Number(match[2]):Infinity)
    if (start>end) return new Response(null,{status:416,headers:{'Content-Range':'bytes */'+data.byteLength}})
    return new Response(data.slice(start,end+1),{status:206,headers:{
      'Content-Type':result.headers.get('Content-Type'),'Content-Length':String(end-start+1),
      'Accept-Ranges':'bytes','Content-Range':'bytes '+start+'-'+end+'/'+data.byteLength
    }})
  })())
})
