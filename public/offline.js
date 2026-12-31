// Cache only the built game shell. Room state is always live.
const version = new URL(self.location.href).searchParams.get('v')
const name = 'frostline-shell-' + version
self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const response = await fetch('/', { cache: 'no-store' })
      if (!response.ok) throw new Error('Game shell unavailable')
      const html = await response.clone().text()
      const paths = [...html.matchAll(/(?:href|src)="(\/assets\/[^"]+)"/g)].map((m) => m[1])
      const cache = await caches.open(name)
      await cache.addAll(paths)
      await cache.put('/', response)
      await self.skipWaiting()
    })(),
  )
})
self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith('frostline-shell-') && k !== name) await caches.delete(k)
      await self.clients.claim()
    })(),
  )
})
self.addEventListener('fetch', (event) => {
  const req = event.request,
    u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== location.origin) return
  if (req.mode === 'navigate' && u.pathname === '/') {
    event.respondWith(
      fetch(req).catch(async () => (await (await caches.open(name)).match('/')) || Response.error()),
    )
  } else if (u.pathname.startsWith('/assets/')) {
    event.respondWith(caches.open(name).then(async (cache) => (await cache.match(req)) || fetch(req)))
  }
})
