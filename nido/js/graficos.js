// NIDO · Gráficos de Plata: en qué se va la plata este mes, los últimos 6 meses y dónde
// se gasta más. Todo se calcula en el celular con la bóveda ya abierta.
import { CATEGORIAS_GASTO, aPesos, resumenMes, sumarMeses } from "./finanzas.js";

const CAT = Object.fromEntries(CATEGORIAS_GASTO.map((x) => [x.id, x]));
const r2 = (n) => Math.round(n * 100) / 100;

// [{ id, nombre, icono, color, monto, parte }] de mayor a menor (parte: 0..1).
export function porCategoria(f, mes, hoy, tasas = {}) {
  const r = resumenMes(f, mes, hoy, tasas);
  const total = Object.values(r.porCategoria).reduce((s, v) => s + v, 0);
  return Object.entries(r.porCategoria).filter(([, v]) => v > 0)
    .map(([id, monto]) => ({ ...(CAT[id] || CAT.otros), id, monto: r2(monto), parte: total ? monto / total : 0 }))
    .sort((a, b) => b.monto - a.monto);
}

// Los últimos n meses (el actual al final): { mes, gastos, ingresos }.
export function ultimosMeses(f, mes, hoy, tasas = {}, n = 6) {
  return Array.from({ length: n }, (_, i) => {
    const m = sumarMeses(mes, i - (n - 1));
    const r = resumenMes(f, m, hoy, tasas);
    return { mes: m, gastos: r.gastos, ingresos: r.ingresos };
  });
}

// Dónde se gasta más (gastos sueltos y compras con tarjeta) en los últimos `meses` meses.
export function dondeMas(f, mes, tasas = {}, meses = 3, n = 5) {
  const desde = sumarMeses(mes, -(meses - 1));
  const suma = new Map();
  const nombre = (c) => String(c || "Otro").split(":")[0].trim().slice(0, 30) || "Otro";
  for (const g of [...f.gastos.filter((x) => x.tipo === "variable"), ...f.compras]) {
    const m = g.fecha.slice(0, 7);
    if (m < desde || m > mes) continue;
    const k = nombre(g.concepto).toLowerCase();
    const prev = suma.get(k) || { nombre: nombre(g.concepto), monto: 0, veces: 0, categoria: g.categoria };
    prev.monto = r2(prev.monto + aPesos(g.monto, g.moneda, tasas));
    prev.veces++;
    suma.set(k, prev);
  }
  return [...suma.values()].sort((a, b) => b.monto - a.monto).slice(0, n).map((x) => ({ ...x, icono: (CAT[x.categoria] || CAT.otros).icono }));
}

// Anillo en SVG (solo números y colores fijos, nada de texto del usuario).
export function svgAnillo(partes, tam = 168, grosor = 26) {
  const r = (tam - grosor) / 2, c = 2 * Math.PI * r;
  let acum = 0;
  const arcos = partes.filter((p) => p.parte > 0.002).map((p) => {
    const largo = p.parte * c;
    const arco = `<circle r="${r}" cx="${tam / 2}" cy="${tam / 2}" fill="none" stroke="${p.color}" stroke-width="${grosor}" stroke-dasharray="${Math.max(0, largo - 2).toFixed(2)} ${(c - largo + 2).toFixed(2)}" stroke-dashoffset="${(-acum).toFixed(2)}"/>`;
    acum += largo;
    return arco;
  }).join("");
  return `<svg viewBox="0 0 ${tam} ${tam}" width="${tam}" height="${tam}" role="img" aria-hidden="true"><g transform="rotate(-90 ${tam / 2} ${tam / 2})"><circle r="${r}" cx="${tam / 2}" cy="${tam / 2}" fill="none" stroke="var(--borde)" stroke-width="${grosor}"/>${arcos}</g></svg>`;
}

const nombreMes = (mes) => new Date(`${mes}-15T12:00:00`).toLocaleDateString("es-AR", { month: "short" }).replace(".", "");
const corto = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 });

// Capa completa de gráficos. x = contexto de Plata { f, mes, h, tasas }.
export function vistaGraficos(c, x) {
  const { el, tarjeta, vacio } = c;
  const fmt = c.L.fmtPlata;
  const cats = porCategoria(x.f, x.mes, x.h, x.tasas);
  const total = cats.reduce((s, p) => s + p.monto, 0);
  const meses = ultimosMeses(x.f, x.mes, x.h, x.tasas);
  const top = dondeMas(x.f, x.mes, x.tasas);

  const anillo = el("div", { className: "anillo" });
  anillo.innerHTML = svgAnillo(cats);
  anillo.append(el("div", { className: "anillo-centro" }, el("small", {}, "Este mes"), el("strong", {}, `$${corto.format(total)}`)));
  const leyenda = el("div", { className: "leyenda" }, ...cats.map((p) => el("div", { className: "ley" },
    el("i", { className: "ley-punto", style: { background: p.color } }),
    el("span", {}, `${p.icono} ${p.nombre}`),
    el("small", {}, `${Math.round(p.parte * 100)}%`),
    el("strong", {}, fmt(p.monto)))));
  const enQue = tarjeta("En qué se va", { sub: "Lo de este mes, por categoría" },
    total ? el("div", { className: "graf-cat" }, anillo, leyenda) : vacio("Todavía no hay gastos este mes.", "🍩"));

  const max = Math.max(1, ...meses.map((m) => Math.max(m.gastos, m.ingresos)));
  const barras = el("div", { className: "barras" }, ...meses.map((m, i) => el("div", { className: `barra-col${i === meses.length - 1 ? " actual" : ""}` },
    el("small", { className: "barra-val" }, m.gastos ? `$${corto.format(m.gastos)}` : ""),
    el("div", { className: "barra-pista" },
      m.ingresos ? el("i", { className: "barra-ingreso", style: { bottom: `${(m.ingresos / max) * 100}%` }, title: "Ingresos" }) : null,
      el("div", { className: "barra", style: { height: `${Math.max(m.gastos ? 3 : 0, (m.gastos / max) * 100)}%` } })),
    el("small", { className: "barra-mes" }, nombreMes(m.mes)))));
  const hayIngresos = meses.some((m) => m.ingresos);
  const porMes = tarjeta("Mes a mes", { sub: hayIngresos ? "Lo que gastaste; la rayita es lo que entró" : "Lo que gastaste cada mes" }, barras);

  const maxTop = Math.max(1, ...top.map((t) => t.monto));
  const dondeTar = top.length ? tarjeta("Dónde gastás más", { sub: "Últimos 3 meses" },
    el("div", { className: "top" }, ...top.map((t) => el("div", { className: "top-fila" },
      el("span", { className: "top-nom" }, `${t.icono} ${t.nombre}`, el("small", {}, t.veces === 1 ? "1 vez" : `${t.veces} veces`)),
      el("strong", {}, fmt(t.monto)),
      el("div", { className: "top-pista" }, el("div", { className: "top-barra", style: { width: `${(t.monto / maxTop) * 100}%` } })))))) : null;

  return [enQue, porMes, dondeTar];
}
