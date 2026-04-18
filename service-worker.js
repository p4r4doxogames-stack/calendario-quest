/* =============================================================
   AulaGrid – Service Worker
   Estratégia: Cache-First para assets, Network-First para dados
   ============================================================= */

const APP_NAME    = 'AulaGrid';
const CACHE_VERSION = 'v3';
const CACHE_STATIC  = `${APP_NAME}-static-${CACHE_VERSION}`;
const CACHE_DYNAMIC = `${APP_NAME}-dynamic-${CACHE_VERSION}`;

/* Arquivos que SEMPRE devem estar em cache (shell do app) */
const STATIC_ASSETS = [
  './index.html',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  'https://fonts.googleapis.com/css2?family=Syne:wght@400;600;700;800&family=DM+Mono:wght@300;400;500&display=swap'
];

/* ── INSTALL ─────────────────────────────────────────────── */
self.addEventListener('install', event => {
  console.log(`[SW] Install – ${CACHE_STATIC}`);
  event.waitUntil(
    caches.open(CACHE_STATIC)
      .then(cache => cache.addAll(STATIC_ASSETS))
      .then(() => self.skipWaiting())   // ativa imediatamente, sem esperar aba fechar
      .catch(err => console.warn('[SW] Cache install error:', err))
  );
});

/* ── ACTIVATE ────────────────────────────────────────────── */
self.addEventListener('activate', event => {
  console.log(`[SW] Activate – limpando caches antigos`);
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k.startsWith(APP_NAME) && k !== CACHE_STATIC && k !== CACHE_DYNAMIC)
          .map(k => {
            console.log('[SW] Deletando cache antigo:', k);
            return caches.delete(k);
          })
      )
    ).then(() => self.clients.claim())  // assume controle de todas as abas
  );
});

/* ── FETCH ───────────────────────────────────────────────── */
self.addEventListener('fetch', event => {
  const { request } = event;
  const url = new URL(request.url);

  // Ignora requests não-GET e requests de extensões do navegador
  if (request.method !== 'GET') return;
  if (url.protocol === 'chrome-extension:') return;
  if (url.protocol === 'blob:') return;

  // Fonts do Google: Cache-First
  if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(cacheFirst(request, CACHE_DYNAMIC));
    return;
  }

  // API da Anthropic: Network-Only (nunca cacheamos chamadas de IA)
  if (url.hostname === 'api.anthropic.com') {
    event.respondWith(fetch(request));
    return;
  }

  // Assets estáticos locais: Cache-First
  if (url.pathname.match(/\.(png|jpg|jpeg|svg|ico|woff2?|ttf)$/)) {
    event.respondWith(cacheFirst(request, CACHE_STATIC));
    return;
  }

  // HTML e tudo mais: Network-First com fallback para cache
  event.respondWith(networkFirst(request));
});

/* ── ESTRATÉGIAS DE CACHE ────────────────────────────────── */

/**
 * Cache-First: serve do cache, busca na rede se não tiver
 */
async function cacheFirst(request, cacheName) {
  const cached = await caches.match(request);
  if (cached) return cached;

  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(cacheName);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    return new Response('Recurso não disponível offline', { status: 503 });
  }
}

/**
 * Network-First: busca na rede, usa cache se offline
 */
async function networkFirst(request) {
  try {
    const response = await fetch(request);
    if (response.ok) {
      const cache = await caches.open(CACHE_DYNAMIC);
      cache.put(request, response.clone());
    }
    return response;
  } catch {
    const cached = await caches.match(request);
    if (cached) return cached;

    // Fallback: retorna o index.html para navegação offline
    if (request.headers.get('Accept')?.includes('text/html')) {
      return caches.match('./index.html');
    }

    return new Response(
      JSON.stringify({ error: 'Offline', message: 'Sem conexão' }),
      { status: 503, headers: { 'Content-Type': 'application/json' } }
    );
  }
}

/* ── PUSH NOTIFICATIONS ──────────────────────────────────── */
self.addEventListener('push', event => {
  let data = {};
  try {
    data = event.data?.json() ?? {};
  } catch {
    data = { title: APP_NAME, body: event.data?.text() ?? '' };
  }

  const options = {
    body:    data.body    || 'Você tem uma notificação',
    icon:    data.icon    || './icons/icon-192.png',
    badge:   data.badge   || './icons/icon-96.png',
    tag:     data.tag     || 'aulagrid-notif',
    data:    data.data    || {},
    vibrate: [200, 100, 200, 100, 200],
    actions: data.actions || [],
    requireInteraction: data.requireInteraction ?? true,
    silent:  false,
  };

  event.waitUntil(
    self.registration.showNotification(data.title || APP_NAME, options)
  );
});

/* ── NOTIFICATION CLICK ──────────────────────────────────── */
self.addEventListener('notificationclick', event => {
  event.notification.close();

  const action = event.action;
  const notifData = event.notification.data || {};

  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(clientList => {
      // Se o app já está aberto, foca nele e envia mensagem
      for (const client of clientList) {
        if (client.url.includes('index.html') && 'focus' in client) {
          client.focus();
          client.postMessage({
            type: 'NOTIFICATION_ACTION',
            action,
            notifData
          });
          return;
        }
      }
      // Senão abre o app
      if (clients.openWindow) {
        return clients.openWindow('./index.html');
      }
    })
  );
});

/* ── NOTIFICATION CLOSE ──────────────────────────────────── */
self.addEventListener('notificationclose', event => {
  const notifData = event.notification.data || {};
  // Notifica o app que o usuário fechou sem responder
  self.clients.matchAll({ type: 'window' }).then(clientList => {
    clientList.forEach(client => {
      client.postMessage({
        type: 'NOTIFICATION_DISMISSED',
        notifData
      });
    });
  });
});

/* ── BACKGROUND SYNC ─────────────────────────────────────── */
self.addEventListener('sync', event => {
  console.log('[SW] Background sync:', event.tag);

  if (event.tag === 'sync-tasks') {
    event.waitUntil(syncTasks());
  }
});

async function syncTasks() {
  // Placeholder para sync futura com backend/Google Calendar API
  console.log('[SW] Sincronizando tarefas...');
}

/* ── MENSAGENS DO APP ────────────────────────────────────── */
self.addEventListener('message', event => {
  const { type, payload } = event.data || {};

  if (type === 'SKIP_WAITING') {
    self.skipWaiting();
  }

  if (type === 'CACHE_URLS') {
    // Permite que o app solicite que URLs sejam adicionadas ao cache
    event.waitUntil(
      caches.open(CACHE_DYNAMIC).then(cache => cache.addAll(payload?.urls || []))
    );
  }

  if (type === 'CLEAR_CACHE') {
    event.waitUntil(
      caches.keys().then(keys =>
        Promise.all(keys.filter(k => k.startsWith(APP_NAME)).map(k => caches.delete(k)))
      )
    );
  }
});
