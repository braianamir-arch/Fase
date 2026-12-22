// NIDO · avisos al celular (Web Push). Lo llaman:
// - pg_cron cada 5 minutos y cada toque al instante (modo "cola": toques y "X sumó a Compras") y a las 9:00 de San Juan (modo "diario").
// - la app, con la sesión del usuario, para "Probar aviso" (modo "prueba").
// Nunca recibe ni guarda montos ni datos de Plata: de las tarjetas solo sabe nombre y día.
import webpush from "npm:web-push@3.6.7";
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const ORIGEN = "https://braianamir-arch.github.io";
const APP = `${ORIGEN}/Fase/nido/`;
const CORS = { "Access-Control-Allow-Origin": ORIGEN, "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info", "Access-Control-Allow-Methods": "POST, OPTIONS" };

type Aviso = { title: string; body: string; tag: string; url: string; acciones?: { action: string; title: string }[] };

let config: { vapid_public: string; vapid_private: string; cron_secret: string } | null = null;
async function cargarConfig() {
  if (config) return config;
  const { data, error } = await sb.from("aviso_config").select("vapid_public,vapid_private,cron_secret").eq("id", 1).single();
  if (error || !data) throw new Error("Falta la configuración de avisos");
  config = data;
  webpush.setVapidDetails(APP, data.vapid_public, data.vapid_private);
  return data;
}

// San Juan es UTC−3 todo el año (sin horario de verano).
function local() {
  const d = new Date(Date.now() - 3 * 3600_000);
  return { d, iso: d.toISOString().slice(0, 10), hora: d.getUTCHours(), dow: d.getUTCDay(), dia: d.getUTCDate(), mes: d.toISOString().slice(0, 7) };
}
const diasDelMes = (y: number, m0: number) => new Date(Date.UTC(y, m0 + 1, 0)).getUTCDate();
const lista = (xs: string[]) => (xs.length <= 1 ? xs.join("") : xs.length <= 3 ? `${xs.slice(0, -1).join(", ")} y ${xs.at(-1)}` : `${xs.slice(0, 2).join(", ")} y ${xs.length - 2} más`);

async function enviar(userId: string, aviso: Aviso) {
  const { data: subs } = await sb.from("push_subs").select("id,endpoint,p256dh,auth").eq("user_id", userId);
  let ok = 0;
  for (const s of subs || []) {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify(aviso), { TTL: 6 * 3600, urgency: "normal" });
      ok++;
    } catch (e) {
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await sb.from("push_subs").delete().eq("id", s.id);
      else console.error("push", code, (e as Error).message);
    }
  }
  return ok;
}

// true si todavía no se mandó este aviso hoy (evita repetidos si el cron corre dos veces).
async function unaVez(userId: string, clave: string) {
  const { error } = await sb.from("aviso_enviados").insert({ user_id: userId, clave });
  return !error;
}

async function ajustesDe() {
  const { data } = await sb.from("aviso_ajustes").select("*");
  const m = new Map((data || []).map((a) => [a.user_id, a]));
  return (id: string) => ({ gym: true, tarjeta: true, compras: true, pagos: false, toques: true, ...(m.get(id) || {}) });
}

async function diario() {
  const t = local();
  const aj = await ajustesDe();
  const { data: subs } = await sb.from("push_subs").select("user_id");
  const usuarios = [...new Set((subs || []).map((s) => s.user_id))];
  const manana = new Date(t.d.getTime() + 86400_000);
  const diaEf = (dia: number, f: Date) => Math.min(dia, diasDelMes(f.getUTCFullYear(), f.getUTCMonth()));
  const res: Record<string, number> = {};
  for (const u of usuarios) {
    const a = aj(u);
    if (a.gym) {
      const { data: r } = await sb.from("gym_routines").select("label,exercises").eq("user_id", u).eq("weekday", t.dow).limit(1);
      if (r?.length && await unaVez(u, `gym:${t.iso}`)) {
        const n = Array.isArray(r[0].exercises) ? r[0].exercises.length : 0;
        res[`gym:${u}`] = await enviar(u, { title: `💪 Hoy toca ${r[0].label}`, body: `${n} ejercicios te esperan. Tocá Empezar cuando llegues.`, tag: "gym", url: "./?vista=gym", acciones: [{ action: "gym", title: "Empezar" }] });
      }
    }
    if (a.tarjeta) {
      const { data: ts } = await sb.from("aviso_tarjetas").select("nombre,dia").eq("user_id", u);
      const hoy = (ts || []).filter((x) => diaEf(x.dia, t.d) === t.dia).map((x) => x.nombre);
      const man = (ts || []).filter((x) => diaEf(x.dia, manana) === manana.getUTCDate()).map((x) => x.nombre);
      if ((hoy.length || man.length) && await unaVez(u, `tarjeta:${t.iso}`)) {
        const aviso: Aviso = hoy.length
          ? { title: `💳 Hoy vence ${lista(hoy)}`, body: man.length ? `Y mañana vence ${lista(man)}.` : "Si la pagás hoy no tenés recargo.", tag: "tarjeta", url: "./?vista=plata", acciones: [{ action: "plata", title: "Ver Plata" }] }
          : { title: `💳 Mañana vence ${lista(man)}`, body: "Tenés hasta mañana para pagarla.", tag: "tarjeta", url: "./?vista=plata", acciones: [{ action: "plata", title: "Ver Plata" }] };
        res[`tarjeta:${u}`] = await enviar(u, aviso);
      }
    }
    if (a.pagos) {
      const { data: bs } = await sb.from("bills").select("title,due_day,paid_month");
      const vencen = (bs || []).filter((b) => diaEf(b.due_day, t.d) === t.dia && b.paid_month !== t.mes).map((b) => b.title);
      if (vencen.length && await unaVez(u, `pagos:${t.iso}`)) {
        res[`pagos:${u}`] = await enviar(u, { title: `🧾 Hoy vence ${lista(vencen)}`, body: "Cuando lo paguen, marcalo en Pagos y se suma a las cuentas.", tag: "pagos", url: "./?vista=casa&tab=pagos", acciones: [{ action: "pagos", title: "Ver pagos" }] });
      }
    }
  }
  await sb.from("aviso_enviados").delete().lt("created_at", new Date(Date.now() - 14 * 86400_000).toISOString());
  return res;
}

const TOQUES: Record<string, [string, string]> = {
  te_extrano: ["❤️", "Te extraño"], que_haces: ["👋", "¿Qué hacés?"], llegaste: ["🏠", "¿Llegaste?"], comemos: ["🍽️", "¿Comemos?"],
  te_amo: ["💋", "Te amo"], mira_esto: ["😂", "Mirá esto"], salgo: ["🚶", "Ya salgo"], abrazo: ["🫂", "Abrazo"],
  est_trabajando: ["💻", "Trabajando a full"], est_tranqui: ["😌", "Tranqui, al pedo"], est_peli: ["🍿", "Viendo una peli"],
  est_comiendo: ["🍝", "Comiendo algo"], est_gym: ["🏋️", "En el gym"], est_manejando: ["🚗", "Manejando, después te escribo"],
  est_super: ["🛒", "En el súper"], est_dormir: ["😴", "Me voy a dormir"],
};
// Toque escrito por la persona: "msg:<emoji>|<texto>".
function toqueDe(kind: string): [string, string] {
  if (kind.startsWith("msg:")) {
    const [emoji, ...resto] = kind.slice(4).split("|");
    return [emoji || "💬", (resto.join("|") || "Toque").slice(0, 60)];
  }
  return TOQUES[kind] || ["💌", "Toque"];
}
const horaLocal = (iso: string) => new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(11, 16);

async function cola() {
  const t = local();
  if (t.hora >= 23 || t.hora < 8) return { silencio: true };
  // Los toques salen al instante; lo de Compras espera un minuto para juntar varias cosas.
  const { data: items } = await sb.from("aviso_cola").select("*")
    .or(`tipo.eq.toque,created_at.lt."${new Date(Date.now() - 60_000).toISOString()}"`).order("created_at").limit(200);
  if (!items?.length) return { nada: true };
  await sb.from("aviso_cola").delete().in("id", items.map((i) => i.id));
  const aj = await ajustesDe();
  const viejo = Date.now() - 12 * 3600_000;
  const { data: perfiles } = await sb.from("profiles").select("id,name");
  const nombre = (id: string) => perfiles?.find((p) => p.id === id)?.name || "Tu pareja";
  let enviados = 0;
  const grupos = new Map<string, { para: string; de: string; cosas: string[] }>();
  for (const i of items) {
    if (new Date(i.created_at).getTime() < viejo) continue;
    if (i.tipo === "toque") {
      if (aj(i.para).toques === false) continue;
      const [emoji, texto] = toqueDe(String(i.item));
      const tarde = Date.now() - new Date(i.created_at).getTime() > 15 * 60_000;
      enviados += await enviar(i.para, {
        title: `${emoji} ${nombre(i.de)}: ${texto}`,
        body: tarde ? `Te lo mandó a las ${horaLocal(i.created_at)}. Tocá para responderle.` : "Tocá para responderle con otro toque.",
        tag: `toque-${i.id}`, url: "./?vista=hoy", acciones: [{ action: "hoy", title: "Responder" }],
      });
      continue;
    }
    if (!aj(i.para).compras) continue;
    const k = `${i.para}:${i.de}`;
    const g = grupos.get(k) || { para: i.para, de: i.de, cosas: [] };
    if (!g.cosas.some((c) => c.toLowerCase() === String(i.item).toLowerCase())) g.cosas.push(i.item);
    grupos.set(k, g);
  }
  for (const g of grupos.values()) {
    enviados += await enviar(g.para, {
      title: `🛒 ${nombre(g.de)} sumó a Compras`,
      body: `${lista(g.cosas)}${g.cosas.length > 1 ? " ya están" : " ya está"} en la lista.`,
      tag: "compras", url: "./?vista=casa&tab=comprar", acciones: [{ action: "compras", title: "Ver lista" }],
    });
  }
  return { enviados };
}

const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { ...CORS, "Content-Type": "application/json" } });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const cfg = await cargarConfig();
    const { modo } = await req.json().catch(() => ({}));
    if (req.headers.get("x-nido-cron") === cfg.cron_secret) {
      if (modo === "diario") return json(await diario());
      if (modo === "cola") return json(await cola());
      return json({ error: "Modo desconocido" }, 400);
    }
    const token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
    const { data: u } = token ? await sb.auth.getUser(token) : { data: null };
    const id = u?.user?.id;
    if (!id) return json({ error: "Sin sesión" }, 401);
    const { data: m } = await sb.from("members").select("user_id").eq("user_id", id).maybeSingle();
    if (!m) return json({ error: "Sin permiso" }, 403);
    if (modo !== "prueba") return json({ error: "Modo desconocido" }, 400);
    const n = await enviar(id, { title: "🏠 ¡Listo, avisos prendidos!", body: "Así te va a llegar cada aviso de NIDO: corto, claro y solo cuando importa.", tag: "prueba", url: "./" });
    return json({ enviados: n });
  } catch (e) {
    console.error(e);
    return json({ error: (e as Error).message }, 500);
  }
});
