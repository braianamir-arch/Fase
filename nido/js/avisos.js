// NIDO · avisos al celular (Web Push). El celular se suscribe y el servidor (función "avisos")
// manda el aviso. En iPhone solo funciona con NIDO agregada a la pantalla de inicio (iOS 16.4+).
import { VAPID_PUBLICA } from "./config.js";

export const soporta = () => "serviceWorker" in navigator && "PushManager" in globalThis && "Notification" in globalThis;
export const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
export const instalada = () => globalThis.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
export const permiso = () => (globalThis.Notification ? Notification.permission : "default");

function bytes(b64) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export async function suscripcion() {
  if (!soporta()) return null;
  try {
    const reg = await navigator.serviceWorker.getRegistration();
    return reg ? await reg.pushManager.getSubscription() : null;
  } catch { return null; }
}

const dispositivo = () => (esIOS() ? "iPhone" : /android/i.test(navigator.userAgent) ? "Android" : "Otro");

// Pide permiso (tiene que ser después de un toque) y guarda la suscripción de este celular.
export async function activar(db) {
  const p = await Notification.requestPermission();
  if (p !== "granted") {
    throw new Error(p === "denied"
      ? "Los avisos están bloqueados para NIDO. Habilitalos en los ajustes del celular y probá de nuevo."
      : "No se activaron los avisos.");
  }
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(VAPID_PUBLICA) });
  await guardar(db, sub);
  return sub;
}

// Si el celular ya tenía permiso, se vuelve a guardar por si el servidor la borró.
export async function renovar(db) {
  if (!soporta() || permiso() !== "granted") return false;
  const sub = await suscripcion();
  if (!sub) return false;
  await guardar(db, sub).catch(() => {});
  return true;
}

async function guardar(db, sub) {
  const j = sub.toJSON();
  await db.insertar("push_subs", { endpoint: j.endpoint, p256dh: j.keys.p256dh, auth: j.keys.auth, device: dispositivo() }, { conflicto: "endpoint" });
}

export async function apagar(db) {
  const sub = await suscripcion();
  if (!sub) return;
  await db.borrar("push_subs", { consulta: `endpoint=eq.${encodeURIComponent(sub.endpoint)}` }).catch(() => {});
  await sub.unsubscribe().catch(() => {});
}
