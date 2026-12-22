// NIDO · bandeja de Plata. Zapier ("Gastos por mail") deja acá cada gasto o factura que
// llega por mail. Queda en la tabla plata_bandeja (solo la ve su dueño) hasta que abre
// su Plata: ahí la app la pasa a su bóveda cifrada y la borra de acá.
// Se entra con una llave propia (header x-nido-bandeja); en la base solo está su hash.
import { createClient } from "npm:@supabase/supabase-js@2.45.4";

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, { auth: { persistSession: false } });
const json = (d: unknown, status = 200) => new Response(JSON.stringify(d), { status, headers: { "Content-Type": "application/json" } });

const txt = (v: unknown, max: number) => String(v ?? "").replace(/\s+/g, " ").trim().replace(/^'(?=[=+\-@])/, "").slice(0, max);
// "1.234,56" → 1234.56 ; "1234" → 1234
function monto(v: unknown): number | null {
  const s = String(v ?? "").trim();
  if (!s) return null;
  const n = Number(s.includes(",") ? s.replace(/\./g, "").replace(",", ".") : s.replace(/\.(?=\d{3}(\D|$))/g, ""));
  return Number.isFinite(n) && n > 0 && n < 1e10 ? Math.round(n * 100) / 100 : null;
}
// "27/12/2026" → "2026-12-27"
function fecha(v: unknown): string | null {
  const m = String(v ?? "").match(/^(\d{2})\/(\d{2})\/(\d{4})$/);
  if (!m) return /^\d{4}-\d{2}-\d{2}$/.test(String(v ?? "")) ? String(v) : null;
  return `${m[3]}-${m[2]}-${m[1]}`;
}
async function sha256(t: string) {
  const b = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(t));
  return [...new Uint8Array(b)].map((x) => x.toString(16).padStart(2, "0")).join("");
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return json({ error: "Método no permitido" }, 405);
  try {
    const llave = req.headers.get("x-nido-bandeja") || "";
    if (llave.length < 20) return json({ error: "Sin llave" }, 401);
    const { data: t } = await sb.from("bandeja_tokens").select("user_id").eq("token_hash", await sha256(llave)).maybeSingle();
    if (!t) return json({ error: "Llave inválida" }, 401);

    const b = await req.json().catch(() => null);
    if (!b || typeof b !== "object") return json({ error: "Falta el cuerpo" }, 400);
    const tipo = b.tipo === "factura" ? "factura" : "gasto";
    const datos = {
      empresa: txt(b.empresa, 60) || "Sin nombre",
      concepto: txt(b.concepto, 80),
      clase: txt(b.clase, 30), // Compra, Pago, Factura, Cuota de crédito
      monto: monto(b.monto),
      moneda: String(b.moneda).toUpperCase() === "USD" ? "USD" : "ARS",
      fecha: fecha(b.fecha),
      vence: fecha(b.vence),
    };
    const ref = txt(b.ref, 120);
    if (!ref) return json({ error: "Falta ref" }, 400);
    if (!datos.monto && !datos.vence) return json({ guardado: false, motivo: "sin-monto-ni-fecha" });

    const { count } = await sb.from("plata_bandeja").select("id", { count: "exact", head: true }).eq("user_id", t.user_id);
    if ((count ?? 0) >= 500) return json({ error: "La bandeja está llena: abrí Plata" }, 429);

    const { error } = await sb.from("plata_bandeja").upsert({ user_id: t.user_id, tipo, datos, ref }, { onConflict: "user_id,ref", ignoreDuplicates: true });
    if (error) throw error;
    return json({ guardado: true, tipo });
  } catch (e) {
    console.error(e);
    return json({ error: "No se pudo guardar" }, 500);
  }
});
