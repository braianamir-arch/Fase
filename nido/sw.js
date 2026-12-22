// Service worker de NIDO: guarda solo los archivos de la app para que abra sin internet.
// Nunca guarda datos de Supabase.
const VERSION = "nido-v15";
const ARCHIVOS = [
  "./", "index.html", "estilos.css", "manifest.webmanifest",
  "js/app.js", "js/config.js", "js/logica.js", "js/supabase.js", "js/ui.js",
  "js/gym.js", "js/plata.js", "js/finanzas.js", "js/seguridad.js", "js/avisos.js", "js/bandeja.js", "js/graficos.js",
  "iconos/icono-192.png", "iconos/icono-512.png", "iconos/apple-touch-icon.png", "iconos/favicon-32.png", "iconos/insignia-96.png",
];

self.addEventListener("install", (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ARCHIVOS)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (e) => {
  e.waitUntil(caches.keys()
    .then((ks) => Promise.all(ks.filter((k) => k.startsWith("nido-") && k !== VERSION).map((k) => caches.delete(k))))
    .then(() => self.clients.claim()));
});

self.addEventListener("fetch", (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== "GET" || url.origin !== location.origin) return;
  // Red primero (así llegan las actualizaciones), caché si no hay conexión.
  e.respondWith(
    // no-cache: siempre pregunta al servidor si hay versión nueva (si no cambió, no baja nada).
    fetch(e.request, { cache: "no-cache" })
      .then((r) => {
        if (r.ok) {
          const copia = r.clone();
          caches.open(VERSION).then((c) => c.put(e.request, copia));
        }
        return r;
      })
      .catch(() => caches.match(e.request, { ignoreSearch: true })),
  );
});

// ---------- Avisos ----------
// El servidor manda { title, body, tag, url, acciones }. Ícono de NIDO a color y la casita
// en blanco para la barra de estado de Android.
self.addEventListener("push", (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: "NIDO", body: e.data?.text() || "" }; }
  const titulo = d.title || "NIDO";
  e.waitUntil(self.registration.showNotification(titulo, {
    body: d.body || "",
    icon: "iconos/icono-192.png",
    badge: "iconos/insignia-96.png",
    tag: d.tag || "nido",
    renotify: Boolean(d.tag),
    timestamp: Date.now(),
    vibrate: [40, 60, 40],
    data: { url: d.url || "./" },
    actions: Array.isArray(d.acciones) ? d.acciones.slice(0, 2) : [],
  }));
});

const DESTINOS = { hoy: "./?vista=hoy", gym: "./?vista=gym", compras: "./?vista=casa&tab=comprar", plata: "./?vista=plata", pagos: "./?vista=casa&tab=pagos" };

self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const destino = new URL(DESTINOS[e.action] || e.notification.data?.url || "./", self.registration.scope).href;
  e.waitUntil((async () => {
    const ventanas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const abierta = ventanas.find((c) => c.url.startsWith(self.registration.scope));
    if (abierta) {
      abierta.postMessage({ tipo: "abrir", url: destino });
      return abierta.focus();
    }
    return self.clients.openWindow(destino);
  })());
});
