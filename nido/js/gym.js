// NIDO · Gym: Entrenar, Progreso y Salud, ordenado según lo que usa cada uno.
// Rutinas y series las ven los dos; mediciones (peso, glucosa, suplementos…) y ajustes
// solo su dueño (lo garantiza la base con RLS, no esta pantalla).

export const TIPOS = {
  mancuerna: { nombre: "Mancuernas", unidad: "kg c/u" },
  barra: { nombre: "Barra + discos", unidad: "kg x lado" },
  discos: { nombre: "Discos por lado", unidad: "kg x lado" },
  maquina: { nombre: "Máquina o polea", unidad: "kg" },
  corporal: { nombre: "Peso corporal", unidad: "kg extra" },
  cardio: { nombre: "Cardio", unidad: "min" },
};
export const MEDICIONES = {
  peso: { emoji: "⚖️", nombre: "Peso", unidad: "kg" },
  cintura: { emoji: "📏", nombre: "Cintura", unidad: "cm" },
  pasos: { emoji: "👟", nombre: "Pasos", unidad: "" },
  agua: { emoji: "💧", nombre: "Agua", unidad: "L" },
  glucosa: { emoji: "🩸", nombre: "Glucosa", unidad: "mg/dL" },
};
export const MOMENTOS_GLU = [["ayunas", "Ayunas"], ["antes", "Antes de comer"], ["despues", "2 h después de comer"], ["pre", "Antes de entrenar"], ["post", "Después de entrenar"], ["noche", "Antes de dormir"]];
const NOMBRE_MOMENTO = Object.fromEntries(MOMENTOS_GLU);
const DISCOS = [25, 20, 15, 10, 5, 2.5, 1.25];
const CUANDO_SUPP = ["Mañana", "Día", "Post-entreno", "Noche"];
export const SECCIONES_SALUD = ["metas", "cuerpo", "glucosa", "suplementos"];
export const AJUSTES_BASE = { stepsGoal: 8000, waterGoal: 2, height: null, glucose: { on: false, lo: 80, hi: 130, post: 180, low: 70 }, supps: [], orden: SECCIONES_SALUD, progreso: "ejercicio" };

const num = (v) => {
  const t = String(v ?? "").trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
export const fmt = (n) => (n == null || !Number.isFinite(Number(n)) ? "" : String(Math.round(Number(n) * 100) / 100).replace(".", ","));
const unidad = (t) => TIPOS[t]?.unidad || "kg";

// ---------- Lógica pura (se prueba sin DOM) ----------
export function diaQueToca(rutinas, iso) {
  if (!rutinas.length) return null;
  const wd = new Date(`${iso}T12:00:00`).getDay();
  for (let i = 0; i < 7; i++) {
    const d = rutinas.find((r) => r.weekday === (wd + i) % 7);
    if (d) return { rutina: d, hoy: i === 0 };
  }
  return { rutina: rutinas[0], hoy: false };
}

const hecha = (s) => s && (s.r != null || s.min != null);

export function ultimaCarga(series, sesiones, userId, clave, excluir = null, ej = null, antesDe = null) {
  const fechaDe = new Map(sesiones.map((s) => [s.id, s.date]));
  const previas = series
    .filter((x) => x.user_id === userId && x.exercise_key === clave && x.session_id !== excluir && (x.sets || []).some(hecha) && (!antesDe || (fechaDe.get(x.session_id) || "") <= antesDe))
    .sort((a, b) => (fechaDe.get(b.session_id) || "").localeCompare(fechaDe.get(a.session_id) || ""));
  if (previas.length) return { sets: previas[0].sets, fecha: fechaDe.get(previas[0].session_id) || null };
  return ej?.w0 != null ? { sets: [{ w: ej.w0 }], fecha: null } : null;
}

export function resumenSets(tipo, sets = []) {
  const ss = sets.filter(hecha);
  if (!ss.length) return "";
  if (tipo === "cardio") return ss.map((s) => `${fmt(s.min)} min${s.km ? ` · ${fmt(s.km)} km` : ""}`).join(" + ");
  const pesos = ss.map((s) => s.w);
  if (pesos.every((w) => w === pesos[0])) return `${pesos[0] != null ? `${fmt(pesos[0])} ${unidad(tipo)}` : "sin peso"} · ${ss.map((s) => s.r).join("-")}`;
  return ss.map((s) => `${s.w != null ? fmt(s.w) : "–"}×${s.r}`).join(", ");
}

export function consejoCarga(ej, ultima) {
  if (!ultima || ej.type === "cardio") return "";
  const m = String(ej.reps || "").match(/(\d+)\s*[-–]\s*(\d+)/);
  const tope = m ? Number(m[2]) : Number(String(ej.reps || "").match(/\d+/)?.[0]);
  const ss = (ultima.sets || []).filter((s) => s.r != null);
  if (!tope || ss.length < ej.sets) return "";
  return ss.every((s) => s.r >= tope) ? "Subí la carga" : "";
}

// Discos por lado para llegar a un peso por lado.
export function discos(porLado) {
  let r = Math.round(porLado * 100) / 100;
  const out = [];
  for (const d of DISCOS) while (r >= d - 1e-9 && out.length < 12) { out.push(d); r = Math.round((r - d) * 100) / 100; }
  return { discos: out, resto: r };
}
export function textoDiscos(tipo, w, barra = 20) {
  if (w == null || !["barra", "discos"].includes(tipo)) return "";
  const { discos: ds, resto } = discos(w);
  const total = tipo === "barra" ? ` · total ${fmt(barra + 2 * w)} kg con la barra de ${fmt(barra)}` : "";
  return ds.length ? `Por lado: ${ds.map(fmt).join(" + ")}${resto ? ` (+${fmt(resto)})` : ""}${total}` : "";
}

// Para el gráfico de un ejercicio: el peso más alto de cada sesión (o los minutos en cardio).
export function serieDeEjercicio(series, sesiones, userId, clave, tipo) {
  const fechaDe = new Map(sesiones.map((s) => [s.id, s.date]));
  return series.filter((x) => x.user_id === userId && x.exercise_key === clave && fechaDe.has(x.session_id))
    .map((x) => {
      const ss = (x.sets || []).filter(hecha);
      const y = tipo === "cardio" ? ss.reduce((t, s) => t + (s.min || 0), 0) : Math.max(0, ...ss.map((s) => s.w ?? 0));
      return { x: fechaDe.get(x.session_id), y };
    }).filter((p) => p.y > 0).sort((a, b) => a.x.localeCompare(b.x));
}

export function totalDelDia(logs, userId, iso, kind) {
  const del = logs.filter((l) => l.user_id === userId && l.date === iso && l.kind === kind);
  if (!del.length) return null;
  if (kind === "agua" || kind === "pasos") return del.reduce((s, l) => s + Number(l.value), 0);
  return Number([...del].sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0].value);
}

export function serieMedicion(logs, userId, kind) {
  const porDia = new Map();
  for (const l of logs.filter((x) => x.user_id === userId && x.kind === kind).sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)))) porDia.set(l.date, Number(l.value));
  return [...porDia].map(([x, y]) => ({ x, y })).sort((a, b) => a.x.localeCompare(b.x));
}

const sumarDias = (iso, n) => { const d = new Date(`${iso}T12:00:00`); d.setDate(d.getDate() + n); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`; };
export function estadisticaPeso(puntos, hasta) {
  const prom = (desde, hastaX) => { const xs = puntos.filter((p) => p.x > desde && p.x <= hastaX).map((p) => p.y); return xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null; };
  const a7 = prom(sumarDias(hasta, -7), hasta);
  const a14 = prom(sumarDias(hasta, -14), sumarDias(hasta, -7));
  const ultimo = [...puntos].reverse().find((p) => p.x <= hasta) || null;
  return { ultimo, promedio: a7, cambio: a7 != null && a14 != null ? a7 - a14 : null };
}

export function estadoGlucosa(v, momento, R) {
  if (v < R.low) return { clase: "mal", texto: "Baja" };
  if (v >= 250) return { clase: "mal", texto: "Muy alta" };
  if (momento === "pre") return v < 90 ? { clase: "ojo", texto: "Comé antes" } : { clase: "bien", texto: "Bien para entrenar" };
  if (["despues", "post", "noche"].includes(momento)) return v < R.post ? { clase: "bien", texto: "En rango" } : { clase: "ojo", texto: "Alta" };
  if (v < R.lo) return { clase: "ojo", texto: "Algo baja" };
  if (v <= R.hi) return { clase: "bien", texto: "En rango" };
  return { clase: "ojo", texto: "Alta" };
}
// El mismo texto que mostraba Gym de a Dos antes de entrenar.
export function consejoAntesDeEntrenar(v) {
  if (v < 70) return "Hipoglucemia: no entrenes ahora. Tomá azúcar de absorción rápida y seguí el plan que te dio tu médico.";
  if (v < 90) return "Comé 15 a 30 g de carbohidratos rápidos y volvé a medir en 15 minutos antes de empezar.";
  if (v <= 250) return "Rango adecuado para entrenar. Tené a mano algo dulce por si baja.";
  if (v < 350) return "Alta: si hay cetonas, no entrenes. Sin cetonas, solo actividad moderada y controlando.";
  return "Muy alta: hoy no entrenes hasta corregirla.";
}

export function ajustesDe(filas, userId) {
  const d = filas.find((f) => f.user_id === userId)?.data || {};
  const orden = Array.isArray(d.orden) ? [...d.orden.filter((k) => SECCIONES_SALUD.includes(k)), ...SECCIONES_SALUD.filter((k) => !d.orden.includes(k))] : SECCIONES_SALUD;
  return { ...AJUSTES_BASE, ...d, orden, glucose: { ...AJUSTES_BASE.glucose, ...(d.glucose || {}) }, supps: Array.isArray(d.supps) ? d.supps : [] };
}

// ---------- Piezas de pantalla ----------
function grafico(c, puntos, { unidad: u = "", color = "var(--acento)" } = {}) {
  const { el } = c;
  if (puntos.length < 2) return el("p", { className: "nota centro" }, puntos.length ? "Con un registro más ya se ve la línea." : "Todavía no hay registros.");
  const W = 320, H = 150, px = 34, py = 16;
  const ys = puntos.map((p) => p.y);
  let min = Math.min(...ys), max = Math.max(...ys);
  if (min === max) { min -= 1; max += 1; }
  const t = (p) => new Date(`${p.x}T12:00:00`).getTime();
  const t0 = t(puntos[0]), t1 = t(puntos.at(-1));
  const X = (p) => px + ((t(p) - t0) / Math.max(1, t1 - t0)) * (W - px - 8);
  const Y = (v) => py + (1 - (v - min) / (max - min)) * (H - py * 2);
  const linea = puntos.map((p) => `${X(p).toFixed(1)},${Y(p.y).toFixed(1)}`).join(" ");
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  svg.setAttribute("class", "grafico");
  svg.setAttribute("role", "img");
  // Solo números calculados acá; ningún texto que venga de la base.
  svg.innerHTML = `<line x1="${px}" x2="${W - 8}" y1="${Y(max)}" y2="${Y(max)}" class="g-linea"/><line x1="${px}" x2="${W - 8}" y1="${Y(min)}" y2="${Y(min)}" class="g-linea"/>`
    + `<polyline points="${linea}" fill="none" stroke="${color}" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/>`
    + puntos.map((p) => `<circle cx="${X(p).toFixed(1)}" cy="${Y(p.y).toFixed(1)}" r="3.5" fill="${color}"/>`).join("")
    + `<text x="${px - 6}" y="${Y(max) + 4}" text-anchor="end" class="g-txt">${fmt(max)}</text><text x="${px - 6}" y="${Y(min) + 4}" text-anchor="end" class="g-txt">${fmt(min)}</text>`;
  svg.setAttribute("aria-label", `De ${fmt(puntos[0].y)} a ${fmt(puntos.at(-1).y)} ${u}`);
  const fechas = el("div", { className: "g-fechas" }, el("span", {}, c.L.fmtFecha(puntos[0].x, { day: "numeric", month: "short" })), el("span", {}, c.L.fmtFecha(puntos.at(-1).x, { day: "numeric", month: "short" })));
  return el("div", { className: "g-caja" }, svg, fechas);
}

function anillo(c, valor, meta, etiqueta, texto, color) {
  const f = Math.max(0, Math.min(1, meta ? valor / meta : 0));
  const r = 30, C = 2 * Math.PI * r;
  const svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("viewBox", "0 0 80 80");
  svg.setAttribute("class", "anillo");
  svg.setAttribute("aria-hidden", "true");
  svg.innerHTML = `<circle cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-opacity=".18" stroke-width="9"/><circle cx="40" cy="40" r="${r}" fill="none" stroke="${color}" stroke-width="9" stroke-linecap="round" stroke-dasharray="${(f * C).toFixed(1)} ${C.toFixed(1)}" transform="rotate(-90 40 40)"/>`;
  return c.el("div", { className: "anillo-caja" }, svg, c.el("strong", {}, texto), c.el("small", {}, etiqueta));
}

function barraFecha(c, clave) {
  const { el, boton, estado, L } = c;
  const h = c.hoy();
  const f = estado[clave] || h;
  const mover = (n) => { const nueva = L.sumarDias(f, n); estado[clave] = nueva > h ? h : nueva; c.render({ suave: true }); };
  return el("div", { className: "nav-semana barra-fecha" },
    boton(c.icono("izquierda"), () => mover(-1), "redondo", { ariaLabel: "Día anterior" }),
    el("div", { className: "nav-semana-txt" }, el("strong", {}, L.cuandoTexto(f, h)), el("small", {}, L.fmtFecha(f, { day: "numeric", month: "long" }))),
    f < h ? boton(c.icono("derecha"), () => mover(1), "redondo", { ariaLabel: "Día siguiente" }) : el("span", { className: "redondo-vacio" }));
}

// ---------- Pantalla ----------
export function vistaGym(c) {
  const { el, boton, estado } = c;
  if (!["entrenar", "progreso", "salud"].includes(estado.gymSec)) estado.gymSec = "entrenar";
  const tabs = el("div", { className: "segmentado gym-tabs" },
    ...[["entrenar", "Entrenar"], ["progreso", "Progreso"], ["salud", "Salud"]].map(([v, t]) =>
      boton(t, () => { estado.gymSec = v; estado.gymEditar = false; estado.saludAjustes = false; c.vibrar(6); c.render({ suave: true }); }, `segmento${estado.gymSec === v ? " activo" : ""}`)));
  const cont = estado.gymSec === "progreso" ? vistaProgreso(c) : estado.gymSec === "salud" ? vistaSalud(c) : estado.gymEditar ? vistaEditarRutina(c) : vistaEntrenar(c);
  return [tabs, ...cont];
}

// ----- Entrenar -----
function vistaEntrenar(c) {
  const { D, estado, el, boton, tarjeta, vacio } = c;
  const fecha = estado.gymFecha || c.hoy();
  const yo = estado.yo.id;
  const rutinas = D("gym_routines").filter((r) => r.user_id === yo).sort((a, b) => a.position - b.position);
  const toca = diaQueToca(rutinas, fecha);
  if (!estado.gymDia || !rutinas.some((r) => r.day_key === estado.gymDia)) estado.gymDia = toca?.rutina.day_key || null;
  const dia = rutinas.find((r) => r.day_key === estado.gymDia);
  const sesion = D("gym_sessions").find((s) => s.user_id === yo && s.date === fecha && (s.day_key === dia?.day_key || !s.day_key));

  const chips = rutinas.length > 1 ? el("div", { className: "segmentado desliza" },
    ...rutinas.map((r) => boton(r.label, () => { estado.gymDia = r.day_key; c.render({ suave: true }); }, `segmento${r.day_key === estado.gymDia ? " activo" : ""}`))) : null;

  let rutinaCard;
  if (!dia) {
    rutinaCard = tarjeta("Tu rutina", {}, vacio("Todavía no tenés rutina cargada.", "🏋️"),
      boton("Armar mi rutina", () => { estado.gymEditar = true; c.render(); }, "btn ancho"));
  } else {
    const filas = dia.exercises.map((ej) => {
      const hechaEj = D("gym_sets").find((x) => x.session_id === sesion?.id && x.exercise_key === ej.key);
      const ultima = ultimaCarga(D("gym_sets"), D("gym_sessions"), yo, ej.key, sesion?.id, ej, fecha);
      const sub = hechaEj ? `✓ ${resumenSets(ej.type, hechaEj.sets)}` : [`${ej.sets} × ${ej.reps}`, ultima ? `última: ${resumenSets(ej.type, ultima.sets) || `${fmt(ultima.sets[0].w)} ${unidad(ej.type)}`}` : ""].filter(Boolean).join(" · ");
      const consejo = !hechaEj ? consejoCarga(ej, ultima) : "";
      const b = el("button", { type: "button", className: `fila ejercicio${hechaEj ? " hecho" : ""}` },
        el("span", { className: `check${hechaEj ? " hecho" : ""}` }, c.icono("check")),
        el("span", { className: "fila-txt" }, el("strong", {}, ej.name), el("small", {}, sub)),
        consejo ? c.pildora(consejo, "ok") : null);
      b.addEventListener("click", () => cargarEjercicio(c, dia, ej, sesion, hechaEj, ultima, fecha));
      return b;
    });
    const n = dia.exercises.filter((ej) => D("gym_sets").some((x) => x.session_id === sesion?.id && x.exercise_key === ej.key)).length;
    const esHoy = toca?.rutina.day_key === dia.day_key && toca.hoy;
    const sub = `${esHoy ? (fecha === c.hoy() ? "Hoy toca" : "Tocaba") : "Rutina"}${dia.focus ? ` · ${dia.focus}` : ""} · ${n} de ${dia.exercises.length}`;
    rutinaCard = tarjeta(dia.label, { sub, accion: c.botonEditar(() => { estado.gymEditar = true; c.render(); }, "Editar rutina") },
      el("div", { className: "lista" }, ...filas),
      sesion?.note ? el("p", { className: "nota nota-entreno" }, `📝 ${sesion.note}`) : null,
      boton(sesion?.note ? "Cambiar la nota" : "📝 Anotar algo del entreno", () => notaEntreno(c, dia, sesion, fecha), "btn btn-suave ancho"));
  }
  return [barraFecha(c, "gymFecha"), chips, rutinaCard, c.tarjetaGym(false, !dia), historial(c)];
}

function historial(c) {
  const { D, estado, el, tarjeta, L } = c;
  const yo = estado.yo.id;
  const mias = D("gym_sessions").filter((s) => s.user_id === yo).slice(0, 5);
  if (!mias.length) return null;
  const det = el("details", { className: "plegado" }, el("summary", {}, `Últimos entrenamientos (${mias.length})`),
    el("div", { className: "lista" }, ...mias.map((s) => {
      const n = D("gym_sets").filter((x) => x.session_id === s.id).length;
      const r = D("gym_routines").find((x) => x.user_id === yo && x.day_key === s.day_key);
      return el("div", { className: "fila" },
        el("span", { className: "fila-emoji" }, "💪"),
        el("div", { className: "fila-txt" }, el("strong", {}, `${L.cuandoTexto(s.date, c.hoy())}${r ? ` · ${r.label}` : ""}`), el("small", {}, [n ? `${n} ${n === 1 ? "ejercicio" : "ejercicios"}` : "", s.note || ""].filter(Boolean).join(" · "))),
        c.boton(c.icono("basura"), async () => {
          if (!confirm("¿Borrar este entrenamiento y sus series?")) return;
          await c.cambiar("gym_sessions", () => c.db.borrar("gym_sessions", s.id), { mensaje: "Borrado" });
          c.recargar(["gym_sets"]);
        }, "redondo", { ariaLabel: "Borrar" }));
    })));
  return tarjeta("", {}, det);
}

async function sesionDelDia(c, dia, fecha) {
  const yo = c.estado.yo.id;
  const ya = c.D("gym_sessions").find((s) => s.user_id === yo && s.date === fecha && (s.day_key === dia.day_key || !s.day_key));
  if (ya) {
    if (!ya.day_key) await c.db.actualizar("gym_sessions", ya.id, { day_key: dia.day_key });
    return ya.id;
  }
  const ahora = new Date();
  const hora = fecha === c.hoy() ? `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}` : null;
  const [fila] = await c.db.insertar("gym_sessions", { date: fecha, time: hora, day_key: dia.day_key });
  return fila.id;
}

async function notaEntreno(c, dia, sesion, fecha) {
  const d = await c.pedirDatos({ titulo: "Nota del entreno", campos: [{ nombre: "note", etiqueta: "¿Cómo te fue?", tipo: "textarea", valor: sesion?.note || "", placeholder: "Ej: me dolió el hombro, bajé el peso" }] });
  if (!d) return;
  await c.cambiar("gym_sessions", async () => {
    const id = await sesionDelDia(c, dia, fecha);
    await c.db.actualizar("gym_sessions", id, { note: d.note.trim() });
  }, { mensaje: "Nota guardada" });
}

async function cargarEjercicio(c, dia, ej, sesion, hechaEj, ultima, fecha) {
  const cardio = ej.type === "cardio";
  const previo = hechaEj?.sets || [];
  const base = ultima?.sets || [];
  const filas = cardio ? Math.max(1, previo.length || 1) : ej.sets;
  const valores = Array.from({ length: filas }, (_, i) => cardio
    ? { min: previo[i]?.min ?? "", km: previo[i]?.km ?? "" }
    : { w: previo[i]?.w ?? base[i]?.w ?? base[base.length - 1]?.w ?? "", r: previo[i]?.r ?? "" });
  const columnas = cardio
    ? [{ nombre: "min", etiqueta: "min" }, { nombre: "km", etiqueta: "km" }]
    : [{ nombre: "w", etiqueta: unidad(ej.type) }, { nombre: "r", etiqueta: "reps", placeholder: ej.reps }];
  const conDiscos = ["barra", "discos"].includes(ej.type);
  const d = await c.pedirDatos({
    titulo: ej.name,
    texto: [`${ej.sets} × ${ej.reps}`, ej.note, ultima?.fecha ? `Última vez (${c.L.cuandoTexto(ultima.fecha, c.hoy()).toLowerCase()}): ${resumenSets(ej.type, ultima.sets)}` : ""].filter(Boolean).join(" · "),
    borrar: Boolean(hechaEj),
    campos: [
      { nombre: "series", etiqueta: cardio ? "Tiempo y distancia" : "Series", tipo: "series", filas, columnas, valores, ayudaFn: conDiscos ? (v) => textoDiscos(ej.type, num(v.w0), ej.bar ?? 20) : null },
    ],
  });
  if (!d) return;
  if (d.borrar) return c.cambiar("gym_sets", () => c.db.borrar("gym_sets", hechaEj.id), { mensaje: "Borrado" });
  const sets = Array.from({ length: filas }, (_, i) => cardio
    ? { min: num(d[`min${i}`]), km: num(d[`km${i}`]) }
    : { w: num(d[`w${i}`]), r: num(d[`r${i}`]) }).filter(hecha);
  if (!sets.length) return c.toast(cardio ? "Anotá los minutos" : "Anotá las repeticiones de al menos una serie", { tipo: "error" });
  c.vibrar([10, 40, 10]);
  await c.cambiar("gym_sets", async () => {
    const sessionId = await sesionDelDia(c, dia, fecha);
    await c.db.insertar("gym_sets", { session_id: sessionId, exercise_key: ej.key, exercise_name: ej.name, kind: ej.type, sets, updated_at: new Date().toISOString() }, { conflicto: "session_id,exercise_key" });
    await c.recargar(["gym_sessions"]);
  }, { mensaje: `✓ ${ej.name}` });
}

// ----- Editar rutina -----
function vistaEditarRutina(c) {
  const { D, estado, el, boton, tarjeta } = c;
  const yo = estado.yo.id;
  const rutinas = D("gym_routines").filter((r) => r.user_id === yo).sort((a, b) => a.position - b.position);
  const dias = rutinas.map((r) => tarjeta(r.label, {
    sub: `${r.weekday != null ? c.L.DIAS[(r.weekday + 6) % 7] : "Sin día fijo"}${r.focus ? ` · ${r.focus}` : ""}`,
    accion: c.botonEditar(() => editarDia(c, r), `Editar ${r.label}`),
  },
  el("div", { className: "lista" }, ...r.exercises.map((ej, i) => {
    const b = el("button", { type: "button", className: "fila" },
      el("span", { className: "fila-txt" }, el("strong", {}, ej.name), el("small", {}, `${ej.sets} × ${ej.reps} · ${TIPOS[ej.type]?.nombre || ""}`)),
      c.icono("lapiz"));
    b.addEventListener("click", () => editarEjercicio(c, r, i));
    return b;
  })),
  c.botonMas("Ejercicio", () => editarEjercicio(c, r, null))));
  return [
    el("div", { className: "fila-acciones" }, boton([c.icono("izquierda", "ico ico-chico"), "Volver"], () => { estado.gymEditar = false; c.render(); }, "btn-mini"), c.botonMas("Día", () => editarDia(c, null))),
    ...dias,
  ];
}

async function guardarRutina(c, id, cambios) {
  return c.cambiar("gym_routines", () => c.db.actualizar("gym_routines", id, { ...cambios, updated_at: new Date().toISOString() }), { mensaje: "Rutina guardada" });
}

async function editarDia(c, r) {
  const d = await c.pedirDatos({
    titulo: r ? "Editar día" : "Nuevo día de rutina",
    borrar: Boolean(r),
    campos: [
      { nombre: "label", etiqueta: "Nombre", valor: r?.label || "", placeholder: "Ej: Pierna A", requerido: true },
      { nombre: "focus", etiqueta: "En qué se enfoca (opcional)", valor: r?.focus || "" },
      { nombre: "weekday", etiqueta: "Qué día", tipo: "chips", opciones: [...[1, 2, 3, 4, 5, 6, 0].map((n) => [n, c.L.DIAS_CORTOS[(n + 6) % 7]]), ["", "Sin día"]], valor: r?.weekday ?? "" },
    ],
  });
  if (!d) return;
  if (d.borrar) {
    if (!confirm(`¿Borrar el día ${r.label}? Los entrenamientos que ya hiciste quedan guardados.`)) return;
    return c.cambiar("gym_routines", () => c.db.borrar("gym_routines", r.id), { mensaje: "Día borrado" });
  }
  const fila = { label: d.label.trim(), focus: d.focus.trim(), weekday: d.weekday === "" ? null : Number(d.weekday) };
  if (r) return guardarRutina(c, r.id, fila);
  const mias = c.D("gym_routines").filter((x) => x.user_id === c.estado.yo.id);
  await c.cambiar("gym_routines", () => c.db.insertar("gym_routines", { ...fila, day_key: `d${Date.now().toString(36)}`, exercises: [], position: mias.length }), { mensaje: "Día agregado" });
}

async function editarEjercicio(c, r, i) {
  const ej = i == null ? null : r.exercises[i];
  const d = await c.pedirDatos({
    titulo: ej ? "Editar ejercicio" : "Nuevo ejercicio",
    borrar: Boolean(ej),
    campos: [
      { nombre: "name", etiqueta: "Ejercicio", valor: ej?.name || "", placeholder: "Ej: Press banca", requerido: true },
      { nombre: "type", etiqueta: "Cómo se carga", tipo: "chips", opciones: Object.entries(TIPOS).map(([k, t]) => [k, t.nombre]), valor: ej?.type || "maquina" },
      { nombre: "sets", etiqueta: "Series", tipo: "number", valor: ej?.sets ?? 3, requerido: true, min: 1 },
      { nombre: "reps", etiqueta: "Repeticiones (o minutos)", valor: ej?.reps || "", placeholder: "Ej: 8-12", requerido: true },
      { nombre: "bar", etiqueta: "Peso de la barra (kg)", tipo: "number", valor: ej?.bar ?? 20, visibleSi: { campo: "type", valores: ["barra"] } },
      { nombre: "note", etiqueta: "Nota (opcional)", valor: ej?.note || "", placeholder: "Ej: pausa de 2 s abajo" },
    ],
  });
  if (!d) return;
  const lista = [...r.exercises];
  if (d.borrar) lista.splice(i, 1);
  else {
    const clave = d.name.trim().toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 30) || "ej";
    const nuevo = { ...(ej || {}), key: ej?.key || `${clave}-${Date.now().toString(36).slice(-4)}`, name: d.name.trim().slice(0, 60), type: d.type, sets: Math.min(10, Math.max(1, Math.round(num(d.sets) || 3))), reps: d.reps.trim().slice(0, 20), note: d.note.trim().slice(0, 120) };
    if (d.type === "barra") nuevo.bar = num(d.bar) ?? 20; else delete nuevo.bar;
    if (ej) lista[i] = nuevo; else lista.push(nuevo);
  }
  await guardarRutina(c, r.id, { exercises: lista });
}

// ----- Progreso -----
function vistaProgreso(c) {
  const { D, estado, el, boton, tarjeta } = c;
  const yo = estado.yo.id;
  const aj = ajustesDe(D("gym_settings"), yo);
  if (!["ejercicio", "peso", "cintura"].includes(estado.progVer)) estado.progVer = ["ejercicio", "peso", "cintura"].includes(aj.progreso) ? aj.progreso : "ejercicio";
  const orden = aj.progreso === "peso" ? [["peso", "Peso"], ["ejercicio", "Ejercicios"], ["cintura", "Cintura"]] : [["ejercicio", "Ejercicios"], ["peso", "Peso"], ["cintura", "Cintura"]];
  const sel = el("div", { className: "segmentado chico" },
    ...orden.map(([v, t]) => boton(t, () => { estado.progVer = v; c.render({ suave: true }); }, `segmento${estado.progVer === v ? " activo" : ""}`)));
  if (estado.progVer !== "ejercicio") {
    const pts = serieMedicion(D("health_logs"), yo, estado.progVer);
    const m = MEDICIONES[estado.progVer];
    const st = estadisticaPeso(pts, c.hoy());
    const sub = st.ultimo ? `Último: ${fmt(st.ultimo.y)} ${m.unidad}${st.cambio != null ? ` · ${st.cambio > 0 ? "+" : ""}${fmt(st.cambio)} ${m.unidad} en la semana` : ""}` : "Solo lo ves vos";
    return [sel, tarjeta(`${m.emoji} ${m.nombre}`, { sub }, grafico(c, pts, { unidad: m.unidad }), boton([c.icono("mas", "ico ico-chico"), `Anotar ${m.nombre.toLowerCase()}`], () => anotar(c, estado.progVer), "btn btn-suave ancho"))];
  }
  // Ejercicios con al menos un registro, el último usado primero.
  const fechaDe = new Map(D("gym_sessions").map((s) => [s.id, s.date]));
  const vistos = new Map();
  for (const x of D("gym_sets").filter((s) => s.user_id === yo).sort((a, b) => (fechaDe.get(b.session_id) || "").localeCompare(fechaDe.get(a.session_id) || ""))) if (!vistos.has(x.exercise_key)) vistos.set(x.exercise_key, x);
  if (!vistos.size) return [sel, tarjeta("Tu progreso", {}, c.vacio("Cuando cargues series, acá ves cómo subís de peso en cada ejercicio.", "📈"))];
  if (!vistos.has(estado.progEj)) estado.progEj = [...vistos.keys()][0];
  const x = vistos.get(estado.progEj);
  const pts = serieDeEjercicio(D("gym_sets"), D("gym_sessions"), yo, x.exercise_key, x.kind);
  const elegir = el("select", { className: "elegir-ej", ariaLabel: "Ejercicio" }, ...[...vistos.values()].map((v) => el("option", { value: v.exercise_key, textContent: v.exercise_name || v.exercise_key, selected: v.exercise_key === estado.progEj })));
  elegir.addEventListener("change", () => { estado.progEj = elegir.value; c.render({ suave: true }); });
  const sub = pts.length ? `${x.kind === "cardio" ? "Minutos" : `Peso más alto (${unidad(x.kind)})`}${pts.length > 1 ? ` · de ${fmt(pts[0].y)} a ${fmt(pts.at(-1).y)}` : ""}` : "";
  return [sel, tarjeta("", {}, elegir, el("p", { className: "tarjeta-sub" }, sub), grafico(c, pts, { unidad: unidad(x.kind) }))];
}

// ----- Salud -----
function vistaSalud(c) {
  const { D, estado, el, boton, tarjeta, L } = c;
  const yo = estado.yo.id;
  const fecha = estado.saludFecha || c.hoy();
  const aj = ajustesDe(D("gym_settings"), yo);
  const logs = D("health_logs");
  if (estado.saludAjustes) return vistaAjustes(c, aj);

  const agua = totalDelDia(logs, yo, fecha, "agua") || 0;
  const pasos = totalDelDia(logs, yo, fecha, "pasos") || 0;
  const metas = tarjeta("", { clase: "tarjeta-anillos" },
    el("div", { className: "anillos" },
      anillo(c, agua, aj.waterGoal, `de ${fmt(aj.waterGoal)} L`, `${fmt(agua)} L`, "var(--acento)"),
      anillo(c, pasos, aj.stepsGoal, `de ${aj.stepsGoal.toLocaleString("es-AR")} pasos`, pasos.toLocaleString("es-AR"), "var(--verde)")),
    el("div", { className: "fila-acciones" },
      boton("💧 + Un vaso", () => guardarMedicion(c, "agua", 0.25, "", fecha), "btn btn-suave"),
      boton("👟 Pasos", () => anotar(c, "pasos", fecha), "btn btn-suave")));

  const st = estadisticaPeso(serieMedicion(logs, yo, "peso"), fecha);
  const cintura = serieMedicion(logs, yo, "cintura").filter((p) => p.x <= fecha).at(-1);
  const dato = (titulo, valor, sub) => el("div", { className: "dato" }, el("small", {}, titulo), el("strong", {}, valor), sub ? el("small", {}, sub) : null);
  const cuerpo = tarjeta("Cuerpo", { sub: "Solo lo ves vos", accion: c.botonMas("Anotar", () => anotar(c, null, fecha)) },
    el("div", { className: "datos" },
      dato("Peso", st.ultimo ? `${fmt(st.ultimo.y)} kg` : "—", st.ultimo ? L.cuandoTexto(st.ultimo.x, c.hoy()).toLowerCase() : ""),
      dato("Promedio 7 días", st.promedio != null ? `${fmt(st.promedio)} kg` : "—", st.cambio != null ? `${st.cambio > 0 ? "+" : ""}${fmt(st.cambio)} kg en la semana` : ""),
      dato("Cintura", cintura ? `${fmt(cintura.y)} cm` : "—", cintura ? L.cuandoTexto(cintura.x, c.hoy()).toLowerCase() : "")));

  let glucosa = null;
  if (aj.glucose.on) {
    const del = logs.filter((l) => l.user_id === yo && l.kind === "glucosa" && l.date === fecha).sort((a, b) => String(a.time || "").localeCompare(String(b.time || "")));
    const pre = [...del].reverse().find((l) => l.context === "pre");
    glucosa = tarjeta("🩸 Glucosa", { sub: `En ayunas, de ${aj.glucose.lo} a ${aj.glucose.hi}`, accion: c.botonMas("Medir", () => anotar(c, "glucosa", fecha)) },
      del.length ? el("div", { className: "lista" }, ...del.map((l) => {
        const e = estadoGlucosa(Number(l.value), l.context, aj.glucose);
        return el("div", { className: "fila" },
          el("div", { className: "fila-txt" }, el("strong", {}, `${fmt(l.value)} mg/dL`), el("small", {}, `${NOMBRE_MOMENTO[l.context] || "Medición"}${l.time ? ` · ${L.hora(l.time)}` : ""}`)),
          c.pildora(e.texto, `glu-${e.clase}`));
      })) : c.vacio("Sin mediciones este día.", "🩸"),
      pre ? el("p", { className: "consejo" }, el("strong", {}, "Antes de entrenar: "), consejoAntesDeEntrenar(Number(pre.value))) : null,
      el("details", { className: "plegado" }, el("summary", {}, "Últimos 7 días"),
        grafico(c, serieMedicion(logs.filter((l) => l.date >= L.sumarDias(fecha, -6) && l.date <= fecha), yo, "glucosa"), { unidad: "mg/dL", color: "var(--rojo)" })));
  }

  const activos = aj.supps.filter((s) => s.active);
  const tomados = new Set(logs.filter((l) => l.user_id === yo && l.kind === "suplemento" && l.date === fecha).map((l) => l.context));
  const suplementos = activos.length ? tarjeta("Suplementos", { sub: `${activos.filter((s) => tomados.has(s.id)).length} de ${activos.length}` },
    el("div", { className: "lista" }, ...activos.map((s) => {
      const ok = tomados.has(s.id);
      return el("div", { className: `fila tarea${ok ? " hecha" : ""}` },
        c.boton(c.icono("check"), () => marcarSuplemento(c, s, fecha, ok), `check${ok ? " hecho" : ""}`, { ariaLabel: ok ? `Desmarcar ${s.name}` : `Tomé ${s.name}`, ariaPressed: String(ok) }),
        el("div", { className: "fila-txt" }, el("strong", {}, s.name), el("small", {}, [s.dose, s.when].filter(Boolean).join(" · "))));
    }))) : null;

  const piezas = { metas, cuerpo, glucosa, suplementos };
  return [barraFecha(c, "saludFecha"), ...aj.orden.map((k) => piezas[k]),
    boton(["⚙️ Metas, glucosa y suplementos"], () => { estado.saludAjustes = true; c.render(); }, "fila-ajuste")];
}

async function marcarSuplemento(c, s, fecha, ok) {
  c.vibrar(ok ? 6 : [10, 40, 10]);
  if (ok) {
    const fila = c.D("health_logs").find((l) => l.user_id === c.estado.yo.id && l.kind === "suplemento" && l.date === fecha && l.context === s.id);
    if (fila) await c.cambiar("health_logs", () => c.db.borrar("health_logs", fila.id));
    return;
  }
  await c.cambiar("health_logs", () => c.db.insertar("health_logs", { date: fecha, kind: "suplemento", value: 1, context: s.id }), { mensaje: `✓ ${s.name}` });
}

async function guardarAjustes(c, aj, mensaje = "Guardado") {
  const { stepsGoal, waterGoal, height, glucose, supps, orden, progreso } = aj;
  await c.cambiar("gym_settings", () => c.db.insertar("gym_settings", { user_id: c.estado.yo.id, data: { stepsGoal, waterGoal, height, glucose, supps, orden, progreso }, updated_at: new Date().toISOString() }, { conflicto: "user_id" }), { mensaje });
}

function vistaAjustes(c, aj) {
  const { el, boton, tarjeta, estado } = c;
  const volver = el("div", { className: "fila-acciones" }, boton([c.icono("izquierda", "ico ico-chico"), "Volver"], () => { estado.saludAjustes = false; c.render(); }, "btn-mini"));
  const metas = tarjeta("Metas", { accion: c.botonEditar(async () => {
    const d = await c.pedirDatos({
      titulo: "Metas",
      campos: [
        { nombre: "stepsGoal", etiqueta: "Pasos por día", tipo: "number", valor: aj.stepsGoal, requerido: true },
        { nombre: "waterGoal", etiqueta: "Agua por día (litros)", tipo: "number", valor: aj.waterGoal, requerido: true },
        { nombre: "height", etiqueta: "Altura (cm, opcional)", tipo: "number", valor: aj.height ?? "" },
      ],
    });
    if (!d) return;
    await guardarAjustes(c, { ...aj, stepsGoal: Math.round(num(d.stepsGoal) || 8000), waterGoal: num(d.waterGoal) || 2, height: num(d.height) });
  }, "Editar metas") },
  el("p", { className: "nota" }, `${aj.stepsGoal.toLocaleString("es-AR")} pasos y ${fmt(aj.waterGoal)} L de agua por día${aj.height ? ` · altura ${aj.height} cm` : ""}`));

  const glu = tarjeta("Glucosa", { accion: c.botonEditar(async () => {
    const g = aj.glucose;
    const si = { campo: "on", valores: ["si"] };
    const d = await c.pedirDatos({
      titulo: "Glucosa",
      texto: "Los rangos los define tu médico. Estos son los que usaba Gym de a Dos.",
      campos: [
        { nombre: "on", etiqueta: "¿Medís glucosa?", tipo: "chips", opciones: [["si", "Sí"], ["no", "No"]], valor: g.on ? "si" : "no" },
        { nombre: "lo", etiqueta: "En ayunas, desde", tipo: "number", valor: g.lo, visibleSi: si },
        { nombre: "hi", etiqueta: "En ayunas, hasta", tipo: "number", valor: g.hi, visibleSi: si },
        { nombre: "post", etiqueta: "2 h después de comer, menos de", tipo: "number", valor: g.post, visibleSi: si },
        { nombre: "low", etiqueta: "Baja si es menos de", tipo: "number", valor: g.low, visibleSi: si },
      ],
    });
    if (!d) return;
    await guardarAjustes(c, { ...aj, glucose: { on: d.on === "si", lo: num(d.lo) ?? g.lo, hi: num(d.hi) ?? g.hi, post: num(d.post) ?? g.post, low: num(d.low) ?? g.low } });
  }, "Editar glucosa") },
  el("p", { className: "nota" }, aj.glucose.on ? `En ayunas de ${aj.glucose.lo} a ${aj.glucose.hi} · después de comer menos de ${aj.glucose.post}` : "Apagada. Si la prendés, aparece en Salud."));

  const supps = tarjeta("Suplementos", { accion: c.botonMas("Suplemento", () => editarSuplemento(c, aj, null)) },
    aj.supps.length ? el("div", { className: "lista" }, ...aj.supps.map((s, i) => {
      const b = el("button", { type: "button", className: "fila" },
        el("span", { className: "fila-txt" }, el("strong", {}, s.name), el("small", {}, [s.dose, s.when, s.active ? "" : "pausado"].filter(Boolean).join(" · "))),
        c.icono("lapiz"));
      b.addEventListener("click", () => editarSuplemento(c, aj, i));
      return b;
    })) : c.vacio("No cargaste suplementos. Si no tomás, esta parte no aparece en Salud.", "💊"));
  return [volver, metas, glu, supps];
}

async function editarSuplemento(c, aj, i) {
  const s = i == null ? null : aj.supps[i];
  const d = await c.pedirDatos({
    titulo: s ? "Editar suplemento" : "Nuevo suplemento",
    borrar: Boolean(s),
    campos: [
      { nombre: "name", etiqueta: "Nombre", valor: s?.name || "", placeholder: "Ej: Creatina", requerido: true },
      { nombre: "dose", etiqueta: "Dosis (opcional)", valor: s?.dose || "", placeholder: "Ej: 5 g" },
      { nombre: "when", etiqueta: "Cuándo", tipo: "chips", opciones: CUANDO_SUPP.map((x) => [x, x]), valor: s?.when || "Día" },
      { nombre: "active", etiqueta: "¿Lo estás tomando?", tipo: "chips", opciones: [["si", "Sí"], ["no", "Pausado"]], valor: s?.active === false ? "no" : "si" },
    ],
  });
  if (!d) return;
  const lista = [...aj.supps];
  if (d.borrar) lista.splice(i, 1);
  else {
    const nuevo = { id: s?.id || `s${Date.now().toString(36)}`, name: d.name.trim().slice(0, 50), dose: d.dose.trim().slice(0, 40), when: d.when, active: d.active === "si" };
    if (s) lista[i] = nuevo; else lista.push(nuevo);
  }
  await guardarAjustes(c, { ...aj, supps: lista });
}

async function anotar(c, kind = null, fecha = c.hoy()) {
  const d = await c.pedirDatos({
    titulo: kind ? `${MEDICIONES[kind].emoji} ${MEDICIONES[kind].nombre}` : "Anotar",
    texto: "Esto lo ves solo vos.",
    campos: [
      kind ? null : { nombre: "kind", etiqueta: "¿Qué?", tipo: "chips", opciones: ["peso", "cintura", "pasos"].map((k) => [k, `${MEDICIONES[k].emoji} ${MEDICIONES[k].nombre}`]), valor: "peso" },
      { nombre: "v", etiqueta: kind ? `${MEDICIONES[kind].nombre}${MEDICIONES[kind].unidad ? ` (${MEDICIONES[kind].unidad})` : ""}` : "Valor", tipo: "number", valor: "", requerido: true },
      kind === "glucosa" ? { nombre: "context", etiqueta: "¿Cuándo?", tipo: "chips", opciones: MOMENTOS_GLU, valor: "ayunas" } : null,
    ].filter(Boolean),
  });
  if (!d) return;
  const k = kind || d.kind;
  const v = num(d.v);
  if (v == null) return c.toast("Poné un número", { tipo: "error" });
  await guardarMedicion(c, k, v, k === "glucosa" ? d.context : "", fecha);
}

async function guardarMedicion(c, kind, value, context = "", fecha = c.hoy()) {
  const ahora = new Date();
  c.vibrar(10);
  const fila = { date: fecha, kind, value, context: context || "", time: fecha === c.hoy() ? `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}` : null };
  const m = MEDICIONES[kind];
  await c.cambiar("health_logs", () => c.db.insertar("health_logs", fila), { mensaje: `${m.emoji} ${m.nombre}: ${fmt(value)}${m.unidad ? ` ${m.unidad}` : ""}` });
}
