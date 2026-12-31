// Cache only this deployment's compiled game shell. Room state remains live.
const version = new URL(self.location.href).searchParams.get('v')
const root = new URL(self.registration.scope)
const assetsPath = new URL('assets/', root).pathname
const prefix = 'frostline-shell:' + root.pathname + ':'
const name = prefix + version
self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const response = await fetch(root.href, { cache: 'no-store' })
    if (!response.ok) throw new Error('Game shell unavailable')
    const html = await response.clone().text()
    const paths = [...html.matchAll(/(?:href|src)="([^"]+)"/g)]
      .map((m) => new URL(m[1], root))
      .filter((u) => u.origin === root.origin && u.pathname.startsWith(assetsPath))
      .map((u) => u.href)
    if (!paths.length) throw new Error('Game assets unavailable')
    const cache = await caches.open(name)
    await cache.addAll(paths)
    await cache.put(root.href, response)
    await self.skipWaiting()
  })())
})
self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith(prefix) && k !== name) await caches.delete(k)
    await self.clients.claim()
  })())
})
self.addEventListener('fetch', (event) => {
  const req = event.request, u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== root.origin) return
  if (req.mode === 'navigate' && (u.pathname === root.pathname || u.pathname === new URL('index.html', root).pathname)) {
    event.respondWith(fetch(req).catch(async () => (await (await caches.open(name)).match(root.href)) || Response.error()))
  } else if (u.pathname.startsWith(assetsPath)) {
    event.respondWith(caches.open(name).then(async (cache) => (await cache.match(req)) || fetch(req)))
  }
})
