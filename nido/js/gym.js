// NIDO · Gym: la rutina de cada uno, cargar series y los números de cada día.
// Rutinas y series las ven los dos; las mediciones (peso, glucosa…) solo su dueño (lo
// garantiza la base con RLS, no esta pantalla).

export const TIPOS = {
  mancuerna: "kg c/u", barra: "kg x lado", discos: "kg x lado", maquina: "kg", corporal: "kg extra", cardio: "min",
};
export const MEDICIONES = {
  peso: { emoji: "⚖️", nombre: "Peso", unidad: "kg" },
  cintura: { emoji: "📏", nombre: "Cintura", unidad: "cm" },
  pasos: { emoji: "👟", nombre: "Pasos", unidad: "" },
  agua: { emoji: "💧", nombre: "Agua", unidad: "L" },
  glucosa: { emoji: "🩸", nombre: "Glucosa", unidad: "mg/dL" },
};
const MOMENTOS_GLU = [["ayunas", "Ayunas"], ["antes", "Antes de comer"], ["despues", "2 h después"], ["pre", "Antes de entrenar"], ["post", "Después de entrenar"], ["noche", "Antes de dormir"]];

const num = (v) => {
  const t = String(v ?? "").trim().replace(",", ".");
  if (!t) return null;
  const n = Number(t);
  return Number.isFinite(n) && n >= 0 ? n : null;
};
const fmt = (n) => (n == null ? "" : String(Math.round(n * 100) / 100).replace(".", ","));

// ---------- Lógica pura (se prueba sin DOM) ----------
// Día de rutina que toca: el del día de la semana, o el próximo que venga.
export function diaQueToca(rutinas, iso) {
  if (!rutinas.length) return null;
  const wd = new Date(`${iso}T12:00:00`).getDay();
  for (let i = 0; i < 7; i++) {
    const d = rutinas.find((r) => r.weekday === (wd + i) % 7);
    if (d) return { rutina: d, hoy: i === 0 };
  }
  return { rutina: rutinas[0], hoy: false };
}

// Última carga hecha de un ejercicio (antes de la sesión `excluir`), o la de arranque.
export function ultimaCarga(series, sesiones, userId, clave, excluir = null, ej = null) {
  const fechaDe = new Map(sesiones.map((s) => [s.id, s.date]));
  const previas = series
    .filter((x) => x.user_id === userId && x.exercise_key === clave && x.session_id !== excluir && (x.sets || []).some((s) => s.r != null || s.min != null))
    .sort((a, b) => (fechaDe.get(b.session_id) || "").localeCompare(fechaDe.get(a.session_id) || ""));
  if (previas.length) return { sets: previas[0].sets, fecha: fechaDe.get(previas[0].session_id) || null };
  return ej?.w0 != null ? { sets: [{ w: ej.w0 }], fecha: null } : null;
}

export function resumenSets(tipo, sets = []) {
  const hechos = sets.filter((s) => s.r != null || s.min != null);
  if (!hechos.length) return "";
  if (tipo === "cardio") return hechos.map((s) => `${fmt(s.min)} min`).join(" + ");
  const pesos = hechos.map((s) => s.w);
  const unidad = TIPOS[tipo] || "kg";
  if (pesos.every((w) => w === pesos[0])) return `${pesos[0] != null ? `${fmt(pesos[0])} ${unidad}` : "sin peso"} · ${hechos.map((s) => s.r).join("-")}`;
  return hechos.map((s) => `${s.w != null ? fmt(s.w) : "–"}×${s.r}`).join(", ");
}

// Sube la carga si en la última vez llegó al tope de repeticiones en todas las series.
export function consejoCarga(ej, ultima) {
  if (!ultima || ej.type === "cardio") return "";
  const m = String(ej.reps || "").match(/(\d+)\s*[-–]\s*(\d+)/);
  const tope = m ? Number(m[2]) : Number(String(ej.reps || "").match(/\d+/)?.[0]);
  const hechos = (ultima.sets || []).filter((s) => s.r != null);
  if (!tope || hechos.length < ej.sets) return "";
  return hechos.every((s) => s.r >= tope) ? "Subí la carga" : "";
}

export function totalDelDia(logs, userId, iso, kind) {
  const del = logs.filter((l) => l.user_id === userId && l.date === iso && l.kind === kind);
  if (!del.length) return null;
  if (kind === "agua" || kind === "pasos") return del.reduce((s, l) => s + Number(l.value), 0);
  return Number(del.sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)))[0].value);
}

export function ultimoValor(logs, userId, kind) {
  const l = logs.filter((x) => x.user_id === userId && x.kind === kind).sort((a, b) => (b.date + (b.created_at || "")).localeCompare(a.date + (a.created_at || "")))[0];
  return l ? { valor: Number(l.value), fecha: l.date } : null;
}

// ---------- Pantalla ----------
export function vistaGym(c) {
  const { D, estado, el, boton, tarjeta, vacio, L } = c;
  const h = c.hoy();
  const yo = estado.yo.id;
  const rutinas = D("gym_routines").filter((r) => r.user_id === yo).sort((a, b) => a.position - b.position);
  const toca = diaQueToca(rutinas, h);
  if (!estado.gymDia || !rutinas.some((r) => r.day_key === estado.gymDia)) estado.gymDia = toca?.rutina.day_key || null;
  const dia = rutinas.find((r) => r.day_key === estado.gymDia);
  const sesion = D("gym_sessions").find((s) => s.user_id === yo && s.date === h && (s.day_key === dia?.day_key || !s.day_key));

  const chips = rutinas.length > 1 ? el("div", { className: "segmentado desliza" },
    ...rutinas.map((r) => boton(r.label, () => { estado.gymDia = r.day_key; c.render({ suave: true }); }, `segmento${r.day_key === estado.gymDia ? " activo" : ""}`))) : null;

  let rutinaCard;
  if (!dia) {
    rutinaCard = tarjeta("Tu rutina", {}, vacio("Todavía no tenés rutina cargada.", "🏋️"),
      boton("💪 Fui hoy", () => c.registrarGym(h), "btn ancho"));
  } else {
    const filas = dia.exercises.map((ej) => {
      const hecha = D("gym_sets").find((x) => x.session_id === sesion?.id && x.exercise_key === ej.key);
      const ultima = ultimaCarga(D("gym_sets"), D("gym_sessions"), yo, ej.key, sesion?.id, ej);
      const sub = hecha ? `✓ ${resumenSets(ej.type, hecha.sets)}` : [`${ej.sets} × ${ej.reps}`, ultima ? `última: ${resumenSets(ej.type, ultima.sets) || `${fmt(ultima.sets[0].w)} ${TIPOS[ej.type] || "kg"}`}` : ""].filter(Boolean).join(" · ");
      const consejo = !hecha ? consejoCarga(ej, ultima) : "";
      const b = el("button", { type: "button", className: `fila ejercicio${hecha ? " hecho" : ""}` },
        el("span", { className: `check${hecha ? " hecho" : ""}` }, c.icono("check")),
        el("span", { className: "fila-txt" }, el("strong", {}, ej.name), el("small", {}, sub)),
        consejo ? c.pildora(consejo, "ok") : null);
      b.addEventListener("click", () => cargarEjercicio(c, dia, ej, sesion, hecha, ultima));
      return b;
    });
    const hechos = dia.exercises.filter((ej) => D("gym_sets").some((x) => x.session_id === sesion?.id && x.exercise_key === ej.key)).length;
    const sub = `${toca?.rutina.day_key === dia.day_key && toca.hoy ? "Hoy toca" : "Rutina"}${dia.focus ? ` · ${dia.focus}` : ""} · ${hechos} de ${dia.exercises.length}`;
    rutinaCard = tarjeta(dia.label, { sub }, el("div", { className: "lista" }, ...filas),
      el("p", { className: "nota" }, "Tocá un ejercicio para anotar cómo te fue."));
  }

  return [chips, rutinaCard, c.tarjetaGym(false, !dia), tarjetaNumeros(c), historial(c)];
}

function tarjetaNumeros(c) {
  const { D, estado, el, boton, tarjeta, L } = c;
  const h = c.hoy();
  const yo = estado.yo.id;
  const logs = D("health_logs");
  const agua = totalDelDia(logs, yo, h, "agua") || 0;
  const pasos = totalDelDia(logs, yo, h, "pasos");
  const peso = ultimoValor(logs, yo, "peso");
  const glu = logs.filter((l) => l.user_id === yo && l.kind === "glucosa" && l.date === h);
  const usaGlucosa = logs.some((l) => l.user_id === yo && l.kind === "glucosa") || c.ajusteLocal("glucosa") === "si";

  const dato = (emoji, valor, etiqueta, fn) => {
    const b = el("button", { type: "button", className: "dato" }, el("span", { className: "dato-emoji" }, emoji), el("strong", {}, valor), el("small", {}, etiqueta));
    b.addEventListener("click", fn);
    return b;
  };
  const grilla = el("div", { className: "datos" },
    dato("💧", `${fmt(agua)} L`, "agua hoy", () => anotar(c, "agua", 0.25)),
    dato("👟", pasos != null ? pasos.toLocaleString("es-AR") : "—", "pasos hoy", () => anotar(c, "pasos")),
    dato("⚖️", peso ? `${fmt(peso.valor)} kg` : "—", peso ? L.cuandoTexto(peso.fecha, h).toLowerCase() : "peso", () => anotar(c, "peso")),
    usaGlucosa ? dato("🩸", glu.length ? `${fmt(Number(glu[glu.length - 1].value))}` : "—", "glucosa", () => anotar(c, "glucosa")) : null);
  return tarjeta("Tus números", {
    sub: "Solo los ves vos",
    accion: boton([c.icono("mas", "ico ico-chico"), "Anotar"], () => anotar(c), "btn-mini"),
  }, grilla, boton("💧 Tomé un vaso de agua", () => guardarMedicion(c, "agua", 0.25), "btn btn-suave ancho"));
}

function historial(c) {
  const { D, estado, el, tarjeta, L } = c;
  const yo = estado.yo.id;
  const rutinas = D("gym_routines");
  const mias = D("gym_sessions").filter((s) => s.user_id === yo).slice(0, 6);
  if (!mias.length) return null;
  return tarjeta("Últimos entrenamientos", {},
    el("div", { className: "lista" }, ...mias.map((s) => {
      const n = D("gym_sets").filter((x) => x.session_id === s.id).length;
      const r = rutinas.find((x) => x.user_id === yo && x.day_key === s.day_key);
      const b = el("div", { className: "fila" },
        el("span", { className: "fila-emoji" }, "💪"),
        el("div", { className: "fila-txt" }, el("strong", {}, `${L.cuandoTexto(s.date, c.hoy())}${r ? ` · ${r.label}` : ""}`), el("small", {}, n ? `${n} ${n === 1 ? "ejercicio" : "ejercicios"}` : s.time ? `a las ${L.hora(s.time)}` : "")),
        c.boton(c.icono("basura"), async () => {
          if (!confirm("¿Borrar este entrenamiento y sus series?")) return;
          await c.cambiar("gym_sessions", () => c.db.borrar("gym_sessions", s.id), { mensaje: "Borrado" });
          c.recargar(["gym_sets"]);
        }, "redondo", { ariaLabel: "Borrar" }));
      return b;
    })));
}

async function sesionDeHoy(c, dia) {
  const h = c.hoy();
  const yo = c.estado.yo.id;
  const ya = c.D("gym_sessions").find((s) => s.user_id === yo && s.date === h && (s.day_key === dia.day_key || !s.day_key));
  if (ya) {
    if (!ya.day_key) await c.db.actualizar("gym_sessions", ya.id, { day_key: dia.day_key });
    return ya.id;
  }
  const ahora = new Date();
  const [fila] = await c.db.insertar("gym_sessions", { date: h, time: `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}`, day_key: dia.day_key });
  return fila.id;
}

async function cargarEjercicio(c, dia, ej, sesion, hecha, ultima) {
  const cardio = ej.type === "cardio";
  const previo = hecha?.sets || [];
  const pesoSugerido = previo[0]?.w ?? ultima?.sets?.[0]?.w ?? "";
  const campos = cardio
    ? [{ nombre: "min", etiqueta: "Minutos", tipo: "number", valor: previo[0]?.min ?? "", requerido: true }]
    : [
      { nombre: "w", etiqueta: `Peso (${TIPOS[ej.type] || "kg"})`, tipo: "number", valor: pesoSugerido },
      ...Array.from({ length: ej.sets }, (_, i) => ({ nombre: `r${i}`, etiqueta: `Serie ${i + 1} · repeticiones`, tipo: "number", valor: previo[i]?.r ?? "", placeholder: ej.reps })),
    ];
  const d = await c.pedirDatos({
    titulo: ej.name,
    texto: [`${ej.sets} × ${ej.reps}`, ej.note, ultima?.fecha ? `Última vez (${c.L.cuandoTexto(ultima.fecha, c.hoy()).toLowerCase()}): ${resumenSets(ej.type, ultima.sets)}` : ""].filter(Boolean).join(" · "),
    borrar: Boolean(hecha),
    campos,
  });
  if (!d) return;
  if (d.borrar) return c.cambiar("gym_sets", () => c.db.borrar("gym_sets", hecha.id), { mensaje: "Borrado" });
  const w = num(d.w);
  const sets = cardio
    ? [{ min: num(d.min) }]
    : Array.from({ length: ej.sets }, (_, i) => ({ w, r: num(d[`r${i}`]) })).filter((s) => s.r != null);
  if (!sets.length || (cardio && sets[0].min == null)) return c.toast("Anotá al menos una serie", { tipo: "error" });
  c.vibrar([10, 40, 10]);
  await c.cambiar("gym_sets", async () => {
    const sessionId = await sesionDeHoy(c, dia);
    await c.db.insertar("gym_sets", { session_id: sessionId, exercise_key: ej.key, exercise_name: ej.name, kind: ej.type, sets, updated_at: new Date().toISOString() }, { conflicto: "session_id,exercise_key" });
    await c.recargar(["gym_sessions"]);
  }, { mensaje: `✓ ${ej.name}` });
}

async function anotar(c, kind = null, cantidad = null) {
  if (kind === "agua" && cantidad) {
    const d = await c.pedirDatos({
      titulo: "💧 Agua",
      campos: [{ nombre: "v", etiqueta: "¿Cuánto tomaste?", tipo: "chips", opciones: [["0.25", "Un vaso"], ["0.5", "Medio litro"], ["1", "Un litro"]], valor: "0.25" }],
    });
    if (d) await guardarMedicion(c, "agua", num(d.v));
    return;
  }
  const d = await c.pedirDatos({
    titulo: kind ? `${MEDICIONES[kind].emoji} ${MEDICIONES[kind].nombre}` : "Anotar",
    texto: "Esto lo ves solo vos.",
    campos: [
      kind ? null : { nombre: "kind", etiqueta: "¿Qué?", tipo: "chips", opciones: Object.entries(MEDICIONES).map(([k, m]) => [k, `${m.emoji} ${m.nombre}`]), valor: "peso" },
      { nombre: "v", etiqueta: kind ? `${MEDICIONES[kind].nombre}${MEDICIONES[kind].unidad ? ` (${MEDICIONES[kind].unidad})` : ""}` : "Valor", tipo: "number", valor: "", requerido: true },
      !kind || kind === "glucosa" ? { nombre: "context", etiqueta: "¿Cuándo?", tipo: "chips", opciones: MOMENTOS_GLU, valor: "ayunas", visibleSi: kind ? null : { campo: "kind", valores: ["glucosa"] } } : null,
    ].filter(Boolean),
  });
  if (!d) return;
  const k = kind || d.kind;
  const v = num(d.v);
  if (v == null) return c.toast("Poné un número", { tipo: "error" });
  if (k === "glucosa") c.ajusteLocal("glucosa", "si");
  await guardarMedicion(c, k, v, k === "glucosa" ? d.context : "");
}

async function guardarMedicion(c, kind, value, context = "") {
  const ahora = new Date();
  c.vibrar(10);
  const fila = { date: c.hoy(), kind, value, context: context || "", time: `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}` };
  const m = MEDICIONES[kind];
  await c.cambiar("health_logs", () => c.db.insertar("health_logs", fila), { mensaje: `${m.emoji} ${m.nombre}: ${fmt(value)}${m.unidad ? ` ${m.unidad}` : ""}` });
}
