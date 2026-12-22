// NIDO · Lo que llega solo a Plata: gastos y facturas de los mails (vía Zapier) y el plan
// de pagos. Llegan a la tabla plata_bandeja (solo las ve su dueño) y al abrir Plata se
// pasan acá a la copia descifrada de la bóveda, que se vuelve a cifrar. Lógica pura.
import { finanzasVacias, nuevoIdF } from "./finanzas.js";

const MAX_REFS = 400;
const txt = (v, max) => String(v ?? "").replace(/\s+/g, " ").trim().slice(0, max);
const num = (v) => (Number.isFinite(Number(v)) && Number(v) > 0 ? Math.round(Number(v) * 100) / 100 : null);
const esFecha = (s) => /^\d{4}-\d{2}-\d{2}$/.test(s || "");

function base(datos) {
  const d = structuredClone(datos || {});
  d.finanzas = d.finanzas && typeof d.finanzas === "object" ? d.finanzas : finanzasVacias();
  for (const k of ["gastos", "compras", "tarjetas", "ingresos"]) if (!Array.isArray(d.finanzas[k])) d.finanzas[k] = [];
  if (!d.finanzas.sueldo || typeof d.finanzas.sueldo !== "object") d.finanzas.sueldo = finanzasVacias().sueldo;
  d.llegados = Array.isArray(d.llegados) ? d.llegados : [];
  d.porVencer = Array.isArray(d.porVencer) ? d.porVencer : [];
  d.refs = Array.isArray(d.refs) ? d.refs : [];
  return d;
}
const visto = (d, ref) => d.refs.includes(ref) || d.llegados.some((x) => x.ref === ref) || d.porVencer.some((x) => x.ref === ref);
const anotarRef = (d, ref) => { d.refs = [...d.refs.filter((r) => r !== ref), ref].slice(-MAX_REFS); };
// "Naranja" y "Naranja X" son la misma tarjeta.
const parecida = (a, b) => { const x = txt(a, 40).toLowerCase(), y = txt(b, 40).toLowerCase(); return x.length > 2 && y.length > 2 && (x.includes(y) || y.includes(x)); };
const mismo = (a, b) => txt(a, 80).toLowerCase() === txt(b, 80).toLowerCase();

// La factura de Movistar 50GB actualiza el monto de ese mes en el fijo, si existe.
function facturaAlFijo(d, fac) {
  if (!fac.monto || !fac.vence) return;
  const g = d.finanzas.gastos.find((x) => x.tipo === "fijo" && /movistar/i.test(x.concepto) && /50\s?gb/i.test(`${x.concepto} ${fac.concepto}`));
  if (!g) return;
  g.montosMes = { ...(g.montosMes || {}), [fac.vence.slice(0, 7)]: fac.monto };
}

function conPlan(d, plan) {
  const f = d.finanzas;
  if (plan.sueldo && f.sueldo.monto == null) f.sueldo = { ...f.sueldo, monto: num(plan.sueldo.monto), dia: Number(plan.sueldo.dia) || 1 };
  for (const t of plan.tarjetas || []) {
    if (!f.tarjetas.some((x) => mismo(x.nombre, t.nombre) || parecida(x.nombre, t.nombre))) f.tarjetas.push({ id: nuevoIdF(), nombre: txt(t.nombre, 40), limite: num(t.limite), cierre: t.cierre, vence: t.vence, color: t.color || "lavanda" });
  }
  for (const g of plan.gastos || []) {
    if (!f.gastos.some((x) => mismo(x.concepto, g.concepto))) f.gastos.push({ ...structuredClone(g), id: nuevoIdF(), concepto: txt(g.concepto, 80) });
  }
  for (const v of plan.porVencer || []) {
    const ref = `plan:${v.empresa}:${v.vence}`;
    if (!visto(d, ref)) d.porVencer.push({ id: nuevoIdF(), ref, empresa: txt(v.empresa, 60), concepto: txt(v.concepto, 80), monto: num(v.monto), moneda: v.moneda === "USD" ? "USD" : "ARS", extra: txt(v.extra, 40), vence: v.vence, pagada: false });
  }
  if (!d.plan) {
    const paso = (x) => ({ id: nuevoIdF(), ...structuredClone(x), hecho: false });
    d.plan = { pasos: (plan.pasos || []).map(paso), alCobrar: (plan.alCobrar || []).map(paso), regla: txt(plan.regla, 300), queda: txt(plan.queda, 200), desde: plan.desde || null };
  }
  return d;
}

// Pasa lo de la bandeja a la bóveda. Devuelve { datos, nuevos } (nuevos: cuántos gastos o facturas sumó).
export function aplicarBandeja(datos, filas = []) {
  const d = base(datos);
  let nuevos = 0;
  for (const fila of filas) {
    const x = fila?.datos || {};
    const ref = txt(fila?.ref, 120);
    if (!ref) continue;
    if (fila.tipo === "plan") {
      if (!d.refs.includes(ref)) { conPlan(d, x); anotarRef(d, ref); }
      continue;
    }
    if (visto(d, ref)) continue;
    const comun = { id: nuevoIdF(), ref, empresa: txt(x.empresa, 60) || "Sin nombre", concepto: txt(x.concepto, 80), clase: txt(x.clase, 30), monto: num(x.monto), moneda: x.moneda === "USD" ? "USD" : "ARS" };
    if (fila.tipo === "factura") {
      if (!esFecha(x.vence) && !comun.monto) continue;
      const fac = { ...comun, vence: esFecha(x.vence) ? x.vence : null, pagada: false };
      d.porVencer.push(fac);
      facturaAlFijo(d, fac);
    } else {
      if (!comun.monto) continue;
      d.llegados.push({ ...comun, fecha: esFecha(x.fecha) ? x.fecha : String(fila.created_at || "").slice(0, 10) || null });
    }
    nuevos++;
  }
  return { datos: d, nuevos };
}

const CATEGORIA = [[/movistar|claro|personal|edenor|naturgy|ecogas|aguas/i, "servicios"], [/pedidosya|rappi|super|carrefour|vea|chango/i, "comida"], [/farmacia/i, "salud"], [/ypf|shell|axion|nafta|uber|cabify/i, "transporte"], [/netflix|spotify|youtube|disney|google play|hbo|max/i, "suscripciones"]];
export const categoriaDe = (empresa) => CATEGORIA.find(([re]) => re.test(empresa || ""))?.[1] || "otros";

// Sumar un gasto que llegó: compra en la tarjeta (si es una compra de esa tarjeta) o gasto suelto.
export function confirmarLlegado(datos, id, hoy) {
  const d = base(datos);
  const l = d.llegados.find((x) => x.id === id);
  if (!l) return d;
  const fecha = esFecha(l.fecha) ? l.fecha : hoy;
  const concepto = txt(l.concepto && !/^pago por mercado pago$/i.test(l.concepto) ? (/^Compra con tarjeta:/i.test(l.concepto) ? l.concepto.replace(/^Compra con tarjeta:\s*/i, "") : `${l.empresa}: ${l.concepto}`) : l.empresa, 80) || "Gasto";
  const tarjeta = l.clase === "Compra" ? d.finanzas.tarjetas.find((t) => mismo(t.nombre, l.empresa) || parecida(t.nombre, l.empresa)) : null;
  const mov = { id: nuevoIdF(), concepto, monto: l.monto, moneda: l.moneda, fecha, categoria: categoriaDe(`${l.empresa} ${l.concepto}`), nota: "Llegó solo, de un mail." };
  if (tarjeta) d.finanzas.compras.push({ ...mov, tarjetaId: tarjeta.id, cuotas: 1 });
  else d.finanzas.gastos.push({ ...mov, tipo: "variable", pagos: { [fecha.slice(0, 7)]: l.monto } });
  d.llegados = d.llegados.filter((x) => x.id !== id);
  anotarRef(d, l.ref);
  return d;
}

export function descartarLlegado(datos, id) {
  const d = base(datos);
  const l = d.llegados.find((x) => x.id === id);
  if (!l) return d;
  d.llegados = d.llegados.filter((x) => x.id !== id);
  anotarRef(d, l.ref);
  return d;
}

export function marcarVencimiento(datos, id, pagada, hoy) {
  const d = base(datos);
  d.porVencer = d.porVencer.map((v) => (v.id === id ? { ...v, pagada, pagadaEl: pagada ? hoy : null } : v));
  return d;
}

// Lo pagado hace más de 40 días se saca para no acumular.
export function limpiarVencimientos(datos, hoy) {
  const d = base(datos);
  const limite = new Date(new Date(`${hoy}T12:00:00`).getTime() - 40 * 86400000).toISOString().slice(0, 10);
  const antes = d.porVencer.length;
  d.porVencer = d.porVencer.filter((v) => !(v.pagada && (v.pagadaEl || v.vence || hoy) < limite));
  return { datos: d, cambio: antes !== d.porVencer.length };
}

export function marcarPaso(datos, id, hecho) {
  const d = base(datos);
  if (!d.plan) return d;
  for (const k of ["pasos", "alCobrar"]) d.plan[k] = (d.plan[k] || []).map((x) => (x.id === id ? { ...x, hecho } : x));
  return d;
}

// Lo que se ve en "Por vencer": facturas sin pagar, la más cercana primero.
export function porVencerOrdenado(datos) {
  return (datos?.porVencer || []).filter((v) => !v.pagada).sort((a, b) => String(a.vence || "9999").localeCompare(String(b.vence || "9999")));
}
