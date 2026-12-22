// NIDO · Plata: los gastos y tarjetas de cada uno, con la MISMA bóveda cifrada que usa
// "Todo en uno" (tabla bovedas). La base solo guarda datos cifrados: se abren en el
// celular con la contraseña del perfil. Cada uno ve solo la suya (RLS: user_id = auth.uid()).
//
// Regla de oro: nunca se reescribe la bóveda entera con datos "arreglados". Se abre, se
// agrega o se quita UN movimiento en la copia descifrada y se vuelve a cifrar con la misma
// llave. Si otro celular guardó antes (versión distinta), se vuelve a bajar y se reaplica.
import { abrir, abrirConLlave, cifrar, crearLlave, esBoveda, validarPin } from "./seguridad.js";
import {
  CATEGORIAS_GASTO, aPesos, cuotaPrestamo, estadoFijo, estadoVariable, finanzasVacias, fijosDelMes, mesDe, mesesEntre, montoDelMes,
  normalizarFinanzas, nuevoIdF, prestamosDelMes, primerMesPago, proyeccion, resumenMes, resumenTarjeta, sumarMeses, suscripcionesDelMes, variablesDelMes,
} from "./finanzas.js";
import { ultimosMeses, vistaGraficos } from "./graficos.js";
import { aplicarBandeja, categoriaDe, confirmarLlegado, descartarLlegado, limpiarVencimientos, marcarPaso, marcarVencimiento, porVencerOrdenado } from "./bandeja.js";

const PERFILES = ["finanzas", "completo"]; // el de "Todo en uno": solo finanzas o completo
const p = { fila: null, llave: null, datos: null, cargando: false, error: "", buscado: false, capas: [], segTarjeta: "mes", escucha: false, c: null, mesAbierto: null, bandeja: "nada" };

// ---------- Lógica pura (se prueba sin DOM) ----------
export function elegirFila(filas = []) {
  for (const perfil of PERFILES) {
    const f = filas.find((x) => x.perfil === perfil && esBoveda(x.datos));
    if (f) return f;
  }
  return null;
}

// Agrega un movimiento a una copia de los datos sin tocar nada más.
export function conMovimiento(datos, mov) {
  const copia = structuredClone(datos);
  copia.finanzas = copia.finanzas && typeof copia.finanzas === "object" ? copia.finanzas : finanzasVacias();
  const lista = mov.tarjetaId ? "compras" : "gastos";
  copia.finanzas[lista] = Array.isArray(copia.finanzas[lista]) ? copia.finanzas[lista] : [];
  if (!copia.finanzas[lista].some((x) => x.id === mov.id)) copia.finanzas[lista].push(mov);
  return copia;
}

export function sinMovimiento(datos, id) {
  const copia = structuredClone(datos);
  const f = copia.finanzas || {};
  for (const lista of ["gastos", "compras"]) if (Array.isArray(f[lista])) f[lista] = f[lista].filter((x) => x.id !== id);
  return copia;
}

export function nuevoMovimiento({ concepto, monto, medio, cuotas, categoria, fecha }) {
  const base = { id: nuevoIdF(), concepto: String(concepto || "Gasto").trim().slice(0, 80) || "Gasto", monto: Math.round(Number(monto) * 100) / 100, moneda: "ARS", fecha, categoria: categoria || "otros", nota: "" };
  if (medio && medio !== "efectivo") return { ...base, tarjetaId: medio, cuotas: Math.min(60, Math.max(1, Math.round(Number(cuotas) || 1))) };
  return { ...base, tipo: "variable" };
}

// Movimientos del mes (gastos sueltos y compras con tarjeta), los más nuevos primero.
export function movimientosDelMes(f, mes) {
  const t = new Map(f.tarjetas.map((x) => [x.id, x]));
  return [
    ...f.gastos.filter((g) => g.tipo === "variable" && g.fecha.startsWith(mes)).map((g) => ({ ...g, medio: "Efectivo o débito" })),
    ...f.compras.filter((c) => c.fecha.startsWith(mes)).map((c) => ({ ...c, medio: `${t.get(c.tarjetaId)?.nombre || "Tarjeta"}${c.cuotas > 1 ? ` · ${c.cuotas} cuotas` : ""}` })),
  ].sort((a, b) => b.fecha.localeCompare(a.fecha) || String(b.id).localeCompare(String(a.id)));
}

// ---------- Llave recordada en este celular (IndexedDB, clave no exportable) ----------
const BD = "nido-plata";
function bd() {
  return new Promise((ok, mal) => {
    const r = indexedDB.open(BD, 1);
    r.onupgradeneeded = () => r.result.createObjectStore("llaves");
    r.onsuccess = () => ok(r.result);
    r.onerror = () => mal(r.error);
  });
}
async function llaveGuardada(clave) {
  try {
    const db = await bd();
    return await new Promise((ok) => {
      const q = db.transaction("llaves").objectStore("llaves").get(clave);
      q.onsuccess = () => ok(q.result || null);
      q.onerror = () => ok(null);
    });
  } catch { return null; }
}
async function guardarLlave(clave, llave) {
  try {
    const db = await bd();
    db.transaction("llaves", "readwrite").objectStore("llaves").put(llave, clave);
  } catch { /* modo privado: se pide cada vez */ }
}
async function borrarLlave(clave) {
  try {
    const db = await bd();
    db.transaction("llaves", "readwrite").objectStore("llaves").delete(clave);
  } catch { /* nada */ }
}

// ---------- Datos ----------
const claveLlave = (c) => `${c.estado.yo.id}:${p.fila?.perfil || "finanzas"}`;

async function buscar(c, { reabrir = true } = {}) {
  p.cargando = true;
  try {
    const filas = await c.db.leer("bovedas", "select=user_id,perfil,nombre,version,datos,dispositivo,updated_at");
    p.fila = elegirFila(filas || []);
    p.buscado = true;
    p.error = "";
    if (p.fila && reabrir && p.llave) {
      try { p.datos = (await abrirConLlave(p.llave, p.fila.datos)).datos; } catch { cerrar(); }
    }
    if (p.fila && !p.llave) {
      const guardada = await llaveGuardada(claveLlave(c));
      if (guardada) {
        try {
          const r = await abrirConLlave(guardada, p.fila.datos);
          p.llave = r.llave;
          p.datos = r.datos;
        } catch { await borrarLlave(claveLlave(c)); }
      }
    }
  } catch (err) {
    p.error = err.message;
  } finally {
    p.cargando = false;
  }
}

function cerrar() {
  p.llave = null;
  p.datos = null;
}

// Guarda un cambio: (datos) => datosNuevos. Reintenta si otro celular guardó antes.
async function guardar(c, cambio, mensaje) {
  for (let intento = 0; intento < 3; intento++) {
    const nuevos = cambio(p.datos);
    const cuerpo = { datos: await cifrar(p.llave, nuevos), dispositivo: "NIDO", updated_at: new Date().toISOString(), version: p.fila.version + 1 };
    const filas = await c.db.actualizar("bovedas", { consulta: `perfil=eq.${encodeURIComponent(p.fila.perfil)}&version=eq.${p.fila.version}` }, cuerpo);
    if (filas?.length) {
      p.fila = filas[0];
      p.datos = nuevos;
      if (mensaje) c.toast(mensaje);
      c.render({ suave: true });
      return true;
    }
    // Otro celular guardó en el medio: se baja lo último y se vuelve a aplicar el cambio.
    await buscar(c);
    if (!p.datos) break;
  }
  c.toast("No se pudo guardar. Probá de nuevo.", { tipo: "error" });
  return false;
}

// ---------- Pantalla ----------
export function vistaPlata(c) {
  const { el, boton, tarjeta, vacio } = c;
  if (!p.buscado && !p.cargando) buscar(c).then(() => c.render({ suave: true }));
  if (!p.buscado || p.cargando && !p.datos) return [tarjeta("", {}, el("p", { className: "nota centro" }, "Abriendo tu Plata…"))];
  if (p.error && !p.fila) return [tarjeta("Plata", {}, vacio(p.error, "⚠️"), boton("Reintentar", () => { p.buscado = false; c.render(); }, "btn ancho"))];
  if (!p.fila) return pantallaCrear(c);
  if (!p.datos) return pantallaAbrir(c);
  if (p.bandeja === "nada") traerBandeja(c);
  return pantallaResumen(c);
}

// Lo que llegó solo (mails, plan de pagos) espera en plata_bandeja. Al abrir Plata se
// pasa a la bóveda cifrada y recién después se borra de la bandeja.
async function traerBandeja(c) {
  p.bandeja = "trayendo";
  try {
    const filas = await c.db.leer("plata_bandeja", "order=created_at.asc&limit=200");
    const hoy = c.hoy();
    const limpio = limpiarVencimientos(p.datos, hoy);
    if (!filas?.length) {
      if (limpio.cambio) await guardar(c, (d) => limpiarVencimientos(d, hoy).datos);
      p.bandeja = "listo";
      return;
    }
    let nuevos = 0;
    const ok = await guardar(c, (d) => { const r = aplicarBandeja(limpiarVencimientos(d, hoy).datos, filas); nuevos = r.nuevos; return r.datos; });
    if (!ok) { p.bandeja = "nada"; return; }
    const ids = filas.map((f) => f.id).filter((id) => /^[0-9a-f-]{36}$/.test(id));
    for (let i = 0; i < ids.length; i += 50) await c.db.borrar("plata_bandeja", { consulta: `id=in.(${ids.slice(i, i + 50).join(",")})` });
    p.bandeja = "listo";
    if (nuevos) c.toast(nuevos === 1 ? "Llegó 1 cosa nueva de tus mails" : `Llegaron ${nuevos} cosas de tus mails`);
  } catch {
    p.bandeja = "listo"; // sin la tabla o sin internet: Plata anda igual
  }
}

function pantallaAbrir(c) {
  const { el, boton, tarjeta } = c;
  const form = el("form", { className: "candado" },
    el("span", { className: "candado-ico" }, c.icono("candado")),
    el("h2", {}, "Tu Plata está cerrada"),
    el("p", {}, p.fila.perfil === "finanzas" || p.fila.perfil === "completo" ? "Poné la contraseña de tu perfil de Todo en uno. Es la misma." : "Poné tu contraseña."),
    el("input", { name: "clave", type: "password", autocomplete: "current-password", placeholder: "Contraseña", ariaLabel: "Contraseña", required: true }),
    el("label", { className: "recordar" }, el("input", { type: "checkbox", name: "recordar", checked: true }), el("span", {}, "No volver a pedirla en este celular")),
    el("button", { type: "submit", className: "btn btn-grande ancho" }, "Abrir"),
    el("p", { className: "nota" }, "Nadie más puede ver estos datos, ni la base. Si te olvidás la contraseña no se pueden recuperar."));
  const campoClave = form.querySelector('[name="clave"]');
  const campoRecordar = form.querySelector('[name="recordar"]');
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const btn = form.querySelector("button[type=submit]");
    btn.disabled = true;
    btn.textContent = "Abriendo…";
    try {
      const r = await abrir(campoClave.value, p.fila.datos);
      p.llave = r.llave;
      p.datos = r.datos;
      if (campoRecordar.checked) await guardarLlave(claveLlave(c), r.llave);
      campoClave.value = "";
      c.vibrar(15);
      c.render();
    } catch (err) {
      c.vibrar(40);
      c.toast(err.message === "PIN incorrecto" ? "Contraseña incorrecta" : err.message, { tipo: "error" });
      btn.disabled = false;
      btn.textContent = "Abrir";
    }
  });
  return [tarjeta("", { clase: "tarjeta-candado" }, form)];
}

function pantallaCrear(c) {
  const { el, boton, tarjeta, vacio } = c;
  return [tarjeta("Plata", { sub: "Tus gastos y tarjetas, solo para vos" },
    vacio("Acá anotás lo que gastás y lo que pagás con cada tarjeta. Queda cifrado con una contraseña que solo sabés vos.", "💳"),
    boton("Empezar", async () => {
      const d = await c.pedirDatos({
        titulo: "Elegí una contraseña",
        texto: "Protege tu Plata. Si te la olvidás, los datos no se pueden recuperar.",
        ok: "Crear",
        campos: [
          { nombre: "a", etiqueta: "Contraseña (mínimo 6)", tipo: "password", requerido: true },
          { nombre: "b", etiqueta: "Repetila", tipo: "password", requerido: true },
        ],
      });
      if (!d) return;
      const error = validarPin(d.a) || (d.a !== d.b ? "Las contraseñas no son iguales" : null);
      if (error) return c.toast(error, { tipo: "error" });
      try {
        // Por si mientras tanto se creó desde Todo en uno: no pisar nada.
        await buscar(c);
        if (p.fila) return c.render();
        const llave = await crearLlave(d.a);
        const datos = { entradas: [], config: {}, finanzas: finanzasVacias() };
        const [fila] = await c.db.insertar("bovedas", { perfil: "finanzas", nombre: c.miPerfil()?.name || "", datos: await cifrar(llave, datos), version: 1, dispositivo: "NIDO" });
        p.fila = fila;
        p.llave = llave;
        p.datos = datos;
        await guardarLlave(claveLlave(c), llave);
        c.render();
      } catch (err) {
        c.toast(err.message, { tipo: "error" });
      }
    }, "btn ancho"))];
}

const mesActual = (h) => h.slice(0, 7);
const nombreMes = (mes) => new Date(`${mes}-15T12:00:00`).toLocaleDateString("es-AR", { month: "long" });
const capital = (t) => t.charAt(0).toUpperCase() + t.slice(1);
const COLORES = ["lavanda", "rosa", "lima", "naranja", "azul"];
const CAT = Object.fromEntries(CATEGORIAS_GASTO.map((x) => [x.id, x]));
const catDe = (id) => CAT[id] || CAT.otros;
const OPC_CATEGORIA = CATEGORIAS_GASTO.filter((x) => !["suscripciones", "prestamos"].includes(x.id)).map((x) => [x.id, `${x.icono} ${x.nombre}`]);
const MONEDAS = [["ARS", "Pesos"], ["USD", "Dólares"], ["EUR", "Euros"]];

// ---------- Capas: Plata → tarjeta o lista → detalle ----------
// p.capas: [] es el inicio. Cada capa: { tipo: "tarjeta" | "lista" | "compra" | "gasto", id | filtro }.
// Se usa el historial del navegador para que el botón Atrás del celular vuelva una capa.
function abrirCapa(c, capa) {
  p.capas.push(capa);
  try { history.pushState({ plata: p.capas.length }, ""); } catch { /* sin historial */ }
  c.vibrar(6);
  scrollTo({ top: 0 });
  c.render();
}
function volver(c) {
  if (!p.capas.length) return;
  if (history.state?.plata) return history.back();
  p.capas.pop();
  scrollTo({ top: 0 });
  c.render();
}
function escucharAtras(c) {
  p.c = c;
  if (p.escucha) return;
  p.escucha = true;
  addEventListener("popstate", () => {
    if (!p.capas.length) return;
    p.capas.pop();
    scrollTo({ top: 0 });
    p.c.render();
  });
}
// Tocar la pestaña Plata estando adentro vuelve al inicio (como en el iPhone).
export function plataRaiz() {
  const n = p.capas.length;
  if (!n) return false;
  p.capas = [];
  if (history.state?.plata) try { history.go(-n); } catch { /* nada */ }
  return true;
}

// Cambia la copia sin normalizar nada más: fn recibe finanzas (crudo) y lo modifica.
function cambiar(c, fn, mensaje) {
  return guardar(c, (datos) => {
    const copia = structuredClone(datos);
    const f = copia.finanzas && typeof copia.finanzas === "object" ? copia.finanzas : (copia.finanzas = finanzasVacias());
    for (const k of ["gastos", "compras", "tarjetas"]) if (!Array.isArray(f[k])) f[k] = [];
    if (!f.pagosTarjeta || typeof f.pagosTarjeta !== "object") f.pagosTarjeta = {};
    fn(f);
    return copia;
  }, mensaje);
}
export function reemplazar(lista, id, cambios) {
  return lista.map((x) => (x.id === id ? { ...x, ...cambios } : x));
}

function contexto(c) {
  const h = c.hoy();
  const tasas = p.datos.config?.cotizacion?.tasas || {};
  return { h, mes: mesActual(h), tasas, f: normalizarFinanzas(p.datos.finanzas || {}) };
}
// Monto en su moneda; si no es en pesos, también su equivalente.
function fmtM(c, monto, moneda = "ARS", tasas = {}) {
  if (moneda === "ARS") return c.L.fmtPlata(monto);
  const pesos = aPesos(monto, moneda, tasas);
  return `${moneda} ${monto.toLocaleString("es-AR", { maximumFractionDigits: 2 })}${pesos ? ` · ${c.L.fmtPlata(pesos)}` : ""}`;
}

function barraVolver(c, texto) {
  const { el, boton } = c;
  return el("div", { className: "plata-volver" }, boton(["‹ ", texto], () => volver(c), "btn-volver"));
}

function pantallaResumen(c) {
  escucharAtras(c);
  const x = contexto(c);
  // Si lo que estaba abierto ya no existe (se borró en otro celular), se vuelve atrás.
  while (p.capas.length) {
    const capa = p.capas.at(-1);
    const vista = capa.tipo === "meses" ? capaMeses(c, x)
      : capa.tipo === "plan" ? capaPlan(c, x)
      : capa.tipo === "graficos" ? capaGraficos(c, x)
      : capa.tipo === "tarjeta" ? capaTarjeta(c, x, capa.id)
      : capa.tipo === "lista" ? capaLista(c, x, capa.filtro)
      : capa.tipo === "compra" ? capaCompra(c, x, capa.id)
      : capaGasto(c, x, capa.id);
    if (vista) return [c.el("div", { className: "capa" }, ...vista.filter(Boolean))];
    p.capas.pop();
  }
  return inicio(c, x);
}

function inicio(c, x) {
  const { el, boton, tarjeta, vacio, L } = c;
  const { f, mes, h, tasas } = x;
  c.avisoTarjetas?.(f.tarjetas);
  // Mismas cotizaciones que usa Todo en uno (guardadas en la bóveda): sin ellas los gastos
  // en dólares no se sumaban y los totales no coincidían.
  const r = resumenMes(f, mes, h, tasas);
  const conIngresos = r.ingresos > 0;
  const plata = L.fmtPlata;

  const principal = el("section", { className: "plata-hero" },
    el("small", {}, conIngresos ? `Te queda para gastar en ${nombreMes(mes)}` : `Gastado en ${nombreMes(mes)}`),
    el("strong", { className: r.puedeGastar < 0 && conIngresos ? "negativo" : "" }, plata(conIngresos ? r.puedeGastar : r.gastos)),
    el("div", { className: "plata-fila" },
      conIngresos ? el("span", {}, el("small", {}, "Ingresos"), el("b", {}, plata(r.ingresos))) : null,
      el("span", {}, el("small", {}, "Gastos"), el("b", {}, plata(r.gastos))),
      el("span", {}, el("small", {}, "Por pagar"), el("b", {}, plata(r.porPagar)))));
  const anotar = boton([c.icono("mas", "ico"), "Anotar gasto"], () => anotarGasto(c, f), "btn btn-grande ancho");

  const tarjetas = f.tarjetas.length ? tarjeta("Tarjetas", { sub: "Tocá una para ver sus cuotas" },
    el("div", { className: "carrusel" }, ...f.tarjetas.map((t) => {
      const b = el("button", { type: "button", className: "tc" }, ...caraTarjeta(c, x, t));
      b.addEventListener("click", () => abrirCapa(c, { tipo: "tarjeta", id: t.id }));
      return b;
    }))) : null;

  const sinPagar = (lista) => lista.filter((g) => !["pagado", "cobrada"].includes(estadoFijo(g, mes, h).estado)).length;
  const fijos = fijosDelMes(f, mes);
  const prestamos = prestamosDelMes(f, mes);
  const ficha = (filtro, titulo, color, monto, det) => {
    const b = el("button", { type: "button", className: "ficha-plata" },
      el("small", {}, el("i", { className: `punto-plata p-${color}` }), titulo), el("b", {}, plata(monto)), el("small", {}, det));
    b.addEventListener("click", () => abrirCapa(c, { tipo: "lista", filtro }));
    return b;
  };
  const fichas = el("div", { className: "fichas-plata" },
    ficha("fijo", "Fijos", "verde", r.fijos.total, r.fijos.cantidad ? (sinPagar(fijos) ? `${sinPagar(fijos)} sin pagar` : "Todo pagado") : "Ninguno"),
    ficha("suscripcion", "Suscripciones", "naranja", r.suscripciones.total, `${r.suscripciones.cantidad} activa${r.suscripciones.cantidad === 1 ? "" : "s"}`),
    r.prestamos.cantidad ? ficha("prestamo", "Préstamos", "azul", r.prestamos.total, sinPagar(prestamos) ? `${sinPagar(prestamos)} sin pagar` : "Al día") : null,
    ficha("variable", "Variables", "rosa", r.variables.total, `${r.variables.cantidad} gasto${r.variables.cantidad === 1 ? "" : "s"}`));

  const movs = movimientosDelMes(f, mes);
  const lista = tarjeta("Últimos gastos", {},
    movs.length ? el("div", { className: "lista" }, ...movs.slice(0, 8).map((m) => filaMov(c, x, m))) : vacio("Todavía no anotaste gastos este mes.", "🧾"));

  const pie = el("div", { className: "plata-pie" },
    el("a", { className: "btn btn-suave", href: "../", rel: "noopener" }, "Sueldo y ajustes en Todo en uno"),
    boton([c.icono("candado", "ico ico-chico"), "Cerrar"], async () => { await borrarLlave(claveLlave(c)); cerrar(); c.render(); }, "btn-mini"));

  // Lo que viene: los próximos meses (lo que más se usa de Finanzas).
  const prox = proyeccion(f, mes, 4, tasas).slice(1);
  const corto = new Intl.NumberFormat("es-AR", { notation: "compact", maximumFractionDigits: 1 });
  const viene = el("button", { type: "button", className: "lo-que-viene" },
    el("span", { className: "lqv-txt" }, el("strong", {}, "Lo que viene"), el("small", {}, "Lo que vas a pagar los próximos meses")),
    el("span", { className: "lqv-meses" }, ...prox.map((m, i) => el("span", { className: `lqv-mes c-${COLORES_MES[i + 1]}` },
      el("small", {}, capital(nombreMes(m.mes)).slice(0, 3)), el("b", {}, `$${corto.format(m.total)}`)))),
    el("span", { className: "chev" }, "›"));
  viene.addEventListener("click", () => abrirCapa(c, { tipo: "meses" }));

  return [principal, llegaronSolos(c, x), porVencer(c, x), anotar, viene, botonGraficos(c, x), botonPlan(c), tarjetas, fichas, lista, pie];
}

// ---- Llegaron solos: gastos de los mails para sumar con un toque ----
function llegaronSolos(c, x) {
  const { el, boton, tarjeta } = c;
  const lista = p.datos.llegados || [];
  if (!lista.length) return null;
  const fila = (l) => el("div", { className: "llego" },
    el("span", { className: "fila-emoji" }, catDe(categoriaMail(l)).icono),
    el("span", { className: "fila-txt" }, el("strong", {}, l.empresa), el("small", {}, `${l.concepto ? `${l.concepto.replace(/^Compra con tarjeta:\s*/i, "").replace(/^Pago por Mercado Pago$/i, "Con Mercado Pago")} · ` : ""}${l.fecha ? c.L.cuandoTexto(l.fecha, x.h) : "Sin fecha"}`)),
    el("strong", { className: "monto" }, fmtM(c, l.monto, l.moneda, x.tasas)),
    el("span", { className: "llego-acc" },
      boton("No", () => guardar(c, (d) => descartarLlegado(d, l.id), "Listo, no se suma"), "btn-mini"),
      boton("Sumar", () => guardar(c, (d) => confirmarLlegado(d, l.id, x.h), "Sumado"), "btn-mini btn-sumar")));
  return tarjeta("Llegaron solos", { sub: `${lista.length === 1 ? "1 gasto" : `${lista.length} gastos`} de tus mails. Sumalos con un toque.`, clase: "tarjeta-llegaron" },
    el("div", { className: "lista" }, ...lista.slice(0, 6).map(fila)),
    lista.length > 6 ? el("p", { className: "nota" }, `Y ${lista.length - 6} más abajo de estos.`) : null,
    lista.length > 1 ? boton("Sumar todos", () => guardar(c, (d) => lista.reduce((acc, l) => confirmarLlegado(acc, l.id, x.h), d), "Sumados"), "btn btn-suave ancho") : null);
}
const categoriaMail = (l) => categoriaDe(`${l.empresa} ${l.concepto || ""}`);

// ---- Por vencer: facturas y resúmenes que llegaron (o del plan) ----
function porVencer(c, x) {
  const { el, boton, tarjeta } = c;
  const lista = porVencerOrdenado(p.datos);
  if (!lista.length) return null;
  const cuando = (v) => {
    if (!v.vence) return "Sin fecha";
    const dias = c.L.diferenciaDias(x.h, v.vence);
    return dias < 0 ? `Venció hace ${-dias} día${dias === -1 ? "" : "s"}` : dias === 0 ? "Vence hoy" : dias === 1 ? "Vence mañana" : `Vence en ${dias} días (${v.vence.slice(8, 10)}/${v.vence.slice(5, 7)})`;
  };
  const fila = (v) => {
    const dias = v.vence ? c.L.diferenciaDias(x.h, v.vence) : 99;
    return el("div", { className: `vence${dias <= 2 ? " vence-ya" : ""}` },
      el("span", { className: "fila-txt" }, el("strong", {}, `${v.empresa}${v.concepto ? ` · ${v.concepto.replace(/^Factura móvil\s*/i, "")}` : ""}`), el("small", {}, cuando(v))),
      el("strong", { className: "monto" }, v.monto ? `${fmtM(c, v.monto, v.moneda, x.tasas)}${v.extra ? ` ${v.extra}` : ""}` : "Sin monto"),
      boton("Pagada", () => guardar(c, (d) => marcarVencimiento(d, v.id, true, x.h), `${v.empresa}: pagada`), "btn-mini"));
  };
  return tarjeta("Por vencer", { sub: "Lo que te llegó por mail para pagar" }, el("div", { className: "lista" }, ...lista.slice(0, 5).map(fila)));
}

// ---- Gráficos ----
function botonGraficos(c, x) {
  const { el } = c;
  const meses = ultimosMeses(x.f, x.mes, x.h, x.tasas);
  if (!meses.some((m) => m.gastos)) return null;
  const max = Math.max(1, ...meses.map((m) => m.gastos));
  const b = el("button", { type: "button", className: "lo-que-viene graf-btn" },
    el("span", { className: "lqv-txt" }, el("strong", {}, "Gráficos"), el("small", {}, "En qué se va y mes a mes")),
    el("span", { className: "mini-barras" }, ...meses.map((m, i) => el("i", { className: i === meses.length - 1 ? "actual" : "", style: { height: `${Math.max(8, (m.gastos / max) * 100)}%` } }))),
    el("span", { className: "chev" }, "›"));
  b.addEventListener("click", () => abrirCapa(c, { tipo: "graficos" }));
  return b;
}
function capaGraficos(c, x) {
  return [barraVolver(c, "Plata"), c.el("div", { className: "meses-cab" }, c.el("h2", {}, "Gráficos"), c.el("p", {}, "Tus gastos, de un vistazo.")), ...vistaGraficos(c, x)];
}

// ---- Plan de pagos ----
function botonPlan(c) {
  const plan = p.datos.plan;
  if (!plan) return null;
  const { el } = c;
  const todos = [...(plan.pasos || []), ...(plan.alCobrar || [])];
  const hechos = todos.filter((x) => x.hecho).length;
  const b = el("button", { type: "button", className: "lo-que-viene plan-btn" },
    el("span", { className: "lqv-txt" }, el("strong", {}, "Plan de pagos"), el("small", {}, hechos ? `${hechos} de ${todos.length} hechos` : "Qué pagar y en qué orden")),
    el("span", { className: "chev" }, "›"));
  b.addEventListener("click", () => abrirCapa(c, { tipo: "plan" }));
  return b;
}

function capaPlan(c, x) {
  const plan = p.datos.plan;
  if (!plan) return null;
  const { el, tarjeta } = c;
  const fmt = c.L.fmtPlata;
  const paso = (s, i, numerado) => {
    const caja = el("input", { type: "checkbox", checked: Boolean(s.hecho), ariaLabel: s.que });
    caja.addEventListener("change", () => guardar(c, (d) => marcarPaso(d, s.id, caja.checked)));
    return el("label", { className: `paso${s.hecho ? " hecho" : ""}` }, caja,
      el("span", { className: "fila-txt" },
        el("strong", {}, `${numerado ? `${i + 1}. ` : ""}${s.que}`),
        s.cuando || s.nota ? el("small", {}, [s.cuando, s.nota].filter(Boolean).join(" · ")) : null),
      el("strong", { className: "monto" }, fmt(s.monto || 0)));
  };
  return [
    barraVolver(c, "Plata"),
    el("div", { className: "meses-cab" }, el("h2", {}, "Plan de pagos"), el("p", {}, "Tildá cada cosa cuando la pagues.")),
    (plan.pasos || []).length ? tarjeta("Hasta que cobres", { sub: plan.queda || "" }, el("div", { className: "lista" }, ...plan.pasos.map((s, i) => paso(s, i, false)))) : null,
    (plan.alCobrar || []).length ? tarjeta("Cuando cobres, en este orden", { sub: "Con cada parte del sueldo que entre" }, el("div", { className: "lista" }, ...plan.alCobrar.map((s, i) => paso(s, i, true)))) : null,
    plan.regla ? el("p", { className: "nota plan-regla" }, plan.regla) : null,
  ];
}

function caraTarjeta(c, x, t, grande = false) {
  const { el, L } = c;
  const rt = resumenTarjeta(x.f, t.id, x.mes, x.h, x.tasas);
  const estado = { pagado: "✓ Pagada", "sin-consumos": "Sin cuotas", vencido: `Venció · debés ${L.fmtPlata(rt.debe)}`, parcial: `Faltan ${L.fmtPlata(rt.debe)}`, pendiente: `Vence el ${Number(rt.vence.slice(8))}` }[rt.estado];
  const usado = t.limite ? Math.min(1, rt.deuda / t.limite) : null;
  const color = COLORES.includes(t.color) ? t.color : "lavanda";
  return [
    el("span", { className: `tc-fondo tc-${color}` }),
    el("span", { className: "tc-n" }, el("b", {}, t.nombre), el("i", { className: "tc-chip" })),
    el("span", { className: "tc-abajo" },
      el("small", {}, `${capital(nombreMes(x.mes))} · ${estado}`),
      el("strong", { className: grande ? "grande" : "" }, L.fmtPlata(rt.total)),
      usado != null ? el("span", { className: "tc-lim" }, el("i", { style: { width: `${(usado * 100).toFixed(1)}%` } })) : null,
      grande && usado != null ? el("small", {}, `Disponible ${L.fmtPlata(rt.disponible)} de ${L.fmtPlata(t.limite)}`) : null),
  ];
}

function filaMov(c, x, m) {
  const { el, L } = c;
  const b = el("button", { type: "button", className: "fila" },
    el("span", { className: "fila-emoji" }, catDe(m.categoria).icono),
    el("span", { className: "fila-txt" }, el("strong", {}, m.concepto), el("small", {}, `${L.cuandoTexto(m.fecha, x.h)} · ${m.medio}`)),
    el("strong", { className: "monto" }, fmtM(c, m.monto, m.moneda, x.tasas)),
    el("span", { className: "chev" }, "›"));
  b.addEventListener("click", () => abrirCapa(c, { tipo: m.tarjetaId && !m.tipo ? "compra" : "gasto", id: m.id }));
  return b;
}

// ---- Capa: Lo que viene (igual que en Finanzas) ----
const COLORES_MES = ["lima", "rosa", "lavanda", "naranja", "azul", "lima"];
function capaMeses(c, x) {
  const { el, L } = c;
  const fmt = L.fmtPlata;
  const meses = proyeccion(x.f, x.mes, 6, x.tasas);
  const linea = (texto, monto) => el("li", {}, el("span", {}, texto), el("strong", {}, monto));
  const grupo = (titulo, items) => (items.length ? [el("li", { className: "md-titulo" }, titulo), ...items] : []);
  const fichas = meses.map((m, i) => {
    const d = el("details", { className: `mes-ficha c-${COLORES_MES[i]}` },
      el("summary", {},
        el("div", { className: "mf-arriba" }, el("span", {}, `${capital(nombreMes(m.mes))} de ${m.mes.slice(0, 4)}`), el("strong", {}, fmt(m.total))),
        el("div", { className: "mf-det" }, `Fijos ${fmt(m.fijos)}${m.prestamos ? ` · préstamos ${fmt(m.prestamos)}` : ""} · suscripciones ${fmt(m.suscripciones)} · tarjetas ${fmt(m.tarjetas)}${m.variables ? ` · otros ${fmt(m.variables)}` : ""}`),
        m.ingresos ? el("div", { className: `mf-sobra${m.sobra < 0 ? " mal" : ""}` }, `${m.sobra >= 0 ? `Te sobran ${fmt(m.sobra)}` : `Te faltan ${fmt(-m.sobra)}`}${m.comision?.estimada ? " (con comisión estimada)" : ""}`) : null,
        m.ultimasCuotas.length ? el("div", { className: "mf-det" }, `🎉 Última cuota: ${m.ultimasCuotas.join(", ")}`) : null,
        el("span", { className: "mf-ver" }, "Ver detalle")),
      el("ul", { className: "mes-detalle" },
        ...grupo("Fijos", m.detalle.fijos.map((g) => linea(g.concepto, fmtM(c, montoDelMes(g, m.mes), g.moneda, x.tasas)))),
        ...grupo("Préstamos", m.detalle.prestamos.map((g) => { const q = cuotaPrestamo(g, m.mes); return linea(`${g.concepto}${q ? ` (${q.numero}/${q.de})` : ""}`, fmtM(c, montoDelMes(g, m.mes), g.moneda, x.tasas)); })),
        ...grupo("Suscripciones", m.detalle.suscripciones.map((g) => linea(g.concepto, fmtM(c, g.monto, g.moneda, x.tasas)))),
        ...grupo("Tarjetas", m.detalle.cuotas.map((q) => linea(`${q.compra.concepto}${q.numero != null && q.de > 1 ? ` (${q.numero}/${q.de})` : ""} · ${q.tarjeta.nombre}`, fmtM(c, q.monto, q.compra.moneda, x.tasas)))),
        ...grupo("Otros", m.detalle.variables.map((g) => linea(g.concepto, fmtM(c, g.monto, g.moneda, x.tasas)))),
        m.total ? null : el("li", { className: "md-titulo" }, "Nada cargado para este mes")));
    if (p.mesAbierto === m.mes) d.open = true;
    d.addEventListener("toggle", () => { p.mesAbierto = d.open ? m.mes : p.mesAbierto === m.mes ? null : p.mesAbierto; });
    return d;
  });
  return [
    barraVolver(c, "Plata"),
    el("div", { className: "meses-cab" }, el("h2", {}, "Lo que viene"), el("p", {}, "Tocá un mes para ver qué vas a pagar.")),
    el("div", { className: "meses-fichas" }, ...fichas),
  ];
}

// ---- Capa: una tarjeta ----
function capaTarjeta(c, x, id) {
  const { el, boton, tarjeta, vacio, L } = c;
  const t = x.f.tarjetas.find((y) => y.id === id);
  if (!t) return null;
  const rt = resumenTarjeta(x.f, t.id, x.mes, x.h, x.tasas);
  const plata = L.fmtPlata;
  const dato = (etq, v) => el("div", {}, el("small", {}, etq), el("b", {}, plata(v)));
  const seg = p.segTarjeta === "proximos" ? "proximos" : "mes";
  const segBoton = (v, txt) => {
    const b = el("button", { type: "button", className: `segmento${seg === v ? " activo" : ""}` }, txt);
    b.addEventListener("click", () => { p.segTarjeta = v; c.render({ suave: true }); });
    return b;
  };
  let cuerpo;
  if (seg === "mes") {
    cuerpo = rt.cuotas.length ? el("div", { className: "lista" }, ...rt.cuotas.map((q) => {
      const b = el("button", { type: "button", className: "fila" },
        el("span", { className: "fila-emoji" }, catDe(q.compra.categoria).icono),
        el("span", { className: "fila-txt" }, el("strong", {}, q.compra.concepto),
          el("small", {}, q.numero == null ? `Suscripción · día ${q.compra.dia}` : q.de > 1 ? `Cuota ${q.numero} de ${q.de} · total ${fmtM(c, q.compra.monto, q.compra.moneda, x.tasas)}` : "Un pago")),
        el("strong", { className: "monto" }, fmtM(c, q.monto, q.compra.moneda, x.tasas)),
        el("span", { className: "chev" }, "›"));
      b.addEventListener("click", () => abrirCapa(c, { tipo: q.numero == null ? "gasto" : "compra", id: q.compra.id }));
      return b;
    })) : vacio(`No hay cuotas en ${nombreMes(x.mes)}.`, "💳");
  } else {
    const meses = Array.from({ length: 6 }, (_, i) => sumarMeses(x.mes, i + 1)).map((m) => ({ m, r: resumenTarjeta(x.f, t.id, m, x.h, x.tasas) }));
    cuerpo = el("div", { className: "lista" }, ...meses.map(({ m, r: rm }) => el("div", { className: "fila" },
      el("span", { className: "fila-emoji" }, "🗓️"),
      el("span", { className: "fila-txt" }, el("strong", {}, `${capital(nombreMes(m))}${m.slice(0, 4) !== x.mes.slice(0, 4) ? ` ${m.slice(0, 4)}` : ""}`),
        el("small", {}, rm.cuotas.length ? rm.cuotas.map((q) => q.compra.concepto).slice(0, 3).join(", ") + (rm.cuotas.length > 3 ? ` y ${rm.cuotas.length - 3} más` : "") : "Sin cuotas")),
      el("strong", { className: "monto" }, plata(rm.total)))));
  }
  return [
    barraVolver(c, "Plata"),
    el("div", { className: "tc tc-grande" }, ...caraTarjeta(c, x, t, true)),
    el("div", { className: "datos-tc" }, dato("Gastaste este mes", rt.gastadoMes), dato("Pagaste", rt.pagado), dato("Debés este mes", rt.debe), dato("Deuda en cuotas", rt.deuda)),
    el("div", { className: "acciones-tc" },
      boton([c.icono("mas", "ico ico-chico"), "Compra"], () => anotarGasto(c, x.f, t.id), "btn-mini"),
      rt.debe > 0 ? boton("Pagar resumen", () => pagarResumen(c, x, t, rt), "btn-mini") : null,
      boton("Editar", () => editarTarjeta(c, t), "btn-mini")),
    tarjeta("", {}, el("div", { className: "segmentado" }, segBoton("mes", "Este mes"), segBoton("proximos", "Próximos meses")), cuerpo),
  ];
}

// ---- Capa: lista de fijos, suscripciones, préstamos o variables ----
const LISTAS = {
  fijo: { titulo: "Gastos fijos", nuevo: "Agregar fijo" },
  suscripcion: { titulo: "Suscripciones", nuevo: "Agregar suscripción" },
  prestamo: { titulo: "Préstamos", nuevo: "Agregar préstamo" },
  variable: { titulo: "Gastos variables", nuevo: "Anotar gasto" },
};
function capaLista(c, x, filtro) {
  const { el, boton, tarjeta, vacio } = c;
  const def = LISTAS[filtro];
  if (!def) return null;
  const { f, mes, h } = x;
  const lista = filtro === "fijo" ? fijosDelMes(f, mes) : filtro === "prestamo" ? prestamosDelMes(f, mes)
    : filtro === "suscripcion" ? suscripcionesDelMes(f, mes, { conTarjeta: true }) : variablesDelMes(f, mes);
  lista.sort((a, b) => (filtro === "variable" ? b.fecha.localeCompare(a.fecha) : a.dia - b.dia));
  const total = lista.reduce((s, g) => s + aPesos(montoDelMes(g, mes), g.moneda, x.tasas), 0);
  const filas = lista.map((g) => {
    const b = el("button", { type: "button", className: `fila${["pagado", "cobrada"].includes(estadoDe(g, mes, h).estado) ? " hecho" : ""}` },
      el("span", { className: "fila-emoji" }, catDe(g.categoria).icono),
      el("span", { className: "fila-txt" }, el("strong", {}, g.concepto), el("small", {}, textoEstado(c, x, g))),
      el("strong", { className: "monto" }, fmtM(c, montoDelMes(g, mes), g.moneda, x.tasas)),
      el("span", { className: "chev" }, "›"));
    b.addEventListener("click", () => abrirCapa(c, { tipo: "gasto", id: g.id }));
    return b;
  });
  return [
    barraVolver(c, "Plata"),
    el("section", { className: "plata-hero chico" }, el("small", {}, `${def.titulo} de ${nombreMes(mes)}`), el("strong", {}, c.L.fmtPlata(total))),
    tarjeta("", {},
      filas.length ? el("div", { className: "lista" }, ...filas) : vacio("No hay nada cargado acá este mes.", "🧾"),
      boton([c.icono("mas", "ico ico-chico"), def.nuevo], () => (filtro === "variable" ? anotarGasto(c, f) : editarRepetido(c, x, null, filtro)), "btn btn-suave ancho")),
  ];
}

const estadoDe = (g, mes, h) => (g.tipo === "variable" ? estadoVariable(g) : estadoFijo(g, mes, h));
function textoEstado(c, x, g) {
  const { f, mes, h } = x;
  const e = estadoDe(g, mes, h);
  const dia = e.vence ? Number(e.vence.slice(8)) : null;
  const tarjeta = g.tarjetaId && f.tarjetas.find((t) => t.id === g.tarjetaId);
  if (g.tipo === "variable") return `${c.L.cuandoTexto(g.fecha, h)} · ${catDe(g.categoria).nombre}`;
  if (g.tipo === "suscripcion") return tarjeta ? `En ${tarjeta.nombre} · día ${g.dia}` : e.estado === "cobrada" ? `✓ Cobrada el ${dia}` : `Se cobra el ${dia}`;
  const q = g.tipo === "prestamo" ? cuotaPrestamo(g, mes) : null;
  const est = e.estado === "pagado" ? "✓ Pagado" : e.estado === "parcial" ? `Faltan ${c.L.fmtPlata(e.resta)}` : e.estado === "vencido" ? `Venció el ${dia}` : `Vence el ${dia}`;
  return q ? `Cuota ${q.numero} de ${q.de} · ${est}` : est;
}

// ---- Capa: detalle de una compra con tarjeta ----
function capaCompra(c, x, id) {
  const { el, boton, tarjeta, L } = c;
  const compra = x.f.compras.find((y) => y.id === id);
  if (!compra) return null;
  const t = x.f.tarjetas.find((y) => y.id === compra.tarjetaId);
  const primer = t ? primerMesPago(compra, t) : mesDe(compra.fecha);
  const ultimo = sumarMeses(primer, compra.cuotas - 1);
  const k = mesesEntre(primer, x.mes);
  const va = Math.min(compra.cuotas, Math.max(0, k + 1));
  const cuota = compra.monto / compra.cuotas;
  const quedan = Math.max(0, compra.cuotas - va);
  const segs = Math.min(compra.cuotas, 24);
  const prog = compra.cuotas > 1 ? tarjeta("", {},
    el("b", {}, k < 0 ? `Empieza en ${nombreMes(primer)}` : va >= compra.cuotas && k >= compra.cuotas ? "Ya está pagada" : `Vas por la cuota ${va} de ${compra.cuotas}`),
    el("div", { className: "cuotas-barra" }, ...Array.from({ length: segs }, (_, i) => {
      const n = Math.round(((i + 1) / segs) * compra.cuotas);
      return el("i", { className: n < va ? "ok" : n === va ? "hoy" : "" });
    })),
    el("small", { className: "sub" }, quedan ? `Te quedan ${quedan} cuota${quedan === 1 ? "" : "s"}: ${fmtM(c, cuota * quedan, compra.moneda, x.tasas)} · la última en ${nombreMes(ultimo)}` : "No quedan cuotas")) : null;
  const kv = (k2, v) => (v ? el("div", { className: "kv" }, el("span", {}, k2), el("b", {}, v)) : null);
  return [
    barraVolver(c, t?.nombre || "Atrás"),
    el("div", { className: "detalle-cab" },
      el("span", { className: "fila-emoji grande" }, catDe(compra.categoria).icono),
      el("h2", {}, compra.concepto),
      el("strong", {}, fmtM(c, compra.cuotas > 1 ? cuota : compra.monto, compra.moneda, x.tasas)),
      el("small", { className: "sub" }, compra.cuotas > 1 ? `por mes · total ${fmtM(c, compra.monto, compra.moneda, x.tasas)}` : "un pago")),
    prog,
    tarjeta("", {},
      kv("Tarjeta", t?.nombre),
      kv("Compraste", c.L.cuandoTexto(compra.fecha, x.h)),
      kv(compra.cuotas > 1 ? "Primera cuota" : "Va en el resumen de", capital(nombreMes(primer))),
      kv("Categoría", catDe(compra.categoria).nombre),
      kv("Nota", compra.nota)),
    boton("Editar", () => editarCompra(c, x, compra), "btn btn-grande ancho"),
    boton("Borrar compra", () => borrarItem(c, compra, "compras"), "btn btn-peligro ancho"),
  ];
}

// ---- Capa: detalle de un gasto (variable, fijo, suscripción o préstamo) ----
function capaGasto(c, x, id) {
  const { el, boton, tarjeta } = c;
  const g = x.f.gastos.find((y) => y.id === id);
  if (!g) return null;
  const { mes, h, f } = x;
  const mesG = g.tipo === "variable" ? mesDe(g.fecha) : mes;
  const e = estadoDe(g, mesG, h);
  const tarjetaG = g.tarjetaId && f.tarjetas.find((t) => t.id === g.tarjetaId);
  const q = g.tipo === "prestamo" ? cuotaPrestamo(g, mes) : null;
  const tipo = { variable: "Gasto", fijo: "Gasto fijo", suscripcion: "Suscripción", prestamo: "Préstamo" }[g.tipo] || "Gasto";
  const kv = (k, v) => (v ? el("div", { className: "kv" }, el("span", {}, k), el("b", {}, v)) : null);
  const pagado = ["pagado", "cobrada"].includes(e.estado);
  const atras = p.capas.length > 1 ? p.capas.at(-2) : null;
  const atrasTxt = atras?.tipo === "lista" ? LISTAS[atras.filtro].titulo : atras?.tipo === "tarjeta" ? f.tarjetas.find((t) => t.id === atras.id)?.nombre || "Atrás" : "Plata";
  return [
    barraVolver(c, atrasTxt),
    el("div", { className: "detalle-cab" },
      el("span", { className: "fila-emoji grande" }, catDe(g.categoria).icono),
      el("h2", {}, g.concepto),
      el("strong", {}, fmtM(c, montoDelMes(g, mesG), g.moneda, x.tasas)),
      el("small", { className: "sub" }, g.tipo === "variable" ? "" : "por mes")),
    tarjeta("", {},
      kv("Tipo", tipo),
      kv("Estado", textoEstado(c, x, g)),
      g.tipo === "variable" ? kv("Día", c.L.cuandoTexto(g.fecha, h)) : kv("Día", `${g.dia} de cada mes`),
      q ? kv("Cuotas", `${q.numero} de ${q.de} · quedan ${Math.max(0, q.de - q.numero)}`) : null,
      g.tipo === "suscripcion" ? kv("Se paga con", tarjetaG ? `Crédito · ${tarjetaG.nombre}` : g.medio === "efectivo" ? "Efectivo" : "Débito") : null,
      kv("Categoría", catDe(g.categoria).nombre),
      kv("Nota", g.nota)),
    g.tipo === "fijo" || g.tipo === "prestamo"
      ? boton(pagado ? "Marcar como no pagado" : `Marcar pagado ${nombreMes(mes)}`, () => marcarPagado(c, g, mes, pagado), pagado ? "btn btn-suave ancho" : "btn btn-grande ancho") : null,
    boton("Editar", () => (g.tipo === "variable" ? editarVariable(c, x, g) : editarRepetido(c, x, g, g.tipo)), g.tipo === "fijo" || g.tipo === "prestamo" ? "btn btn-suave ancho" : "btn btn-grande ancho"),
    g.tipo === "suscripcion" && !g.hasta ? boton("Dar de baja", () => darDeBaja(c, x, g), "btn btn-suave ancho") : null,
    boton("Borrar", () => borrarItem(c, g, "gastos"), "btn btn-peligro ancho"),
  ];
}

// ---------- Acciones ----------
async function anotarGasto(c, f, tarjetaId = null) {
  const medios = [["efectivo", "💵 Efectivo o débito"], ...f.tarjetas.map((t) => [t.id, `💳 ${t.nombre}`])];
  const d = await c.pedirDatos({
    titulo: tarjetaId ? "Nueva compra" : "Anotar gasto",
    ok: "Guardar",
    campos: [
      { nombre: "monto", etiqueta: "¿Cuánto?", tipo: "number", requerido: true, placeholder: "$" },
      { nombre: "concepto", etiqueta: "¿En qué?", placeholder: "Ej: Súper", requerido: true },
      { nombre: "medio", etiqueta: "¿Cómo pagaste?", tipo: "chips", opciones: medios, valor: tarjetaId || "efectivo" },
      { nombre: "cuotas", etiqueta: "Cuotas", tipo: "chips", opciones: [1, 3, 6, 12].map((n) => [n, n === 1 ? "1 pago" : `${n} cuotas`]), valor: "1", visibleSi: { campo: "medio", valores: f.tarjetas.map((t) => t.id) } },
      { nombre: "categoria", etiqueta: "Categoría", tipo: "chips", opciones: OPC_CATEGORIA, valor: "comida" },
      { nombre: "fecha", etiqueta: "Día", tipo: "date", valor: c.hoy(), requerido: true },
    ],
  });
  if (!d) return;
  const monto = Number(String(d.monto).replace(",", "."));
  if (!(monto > 0)) return c.toast("Poné un monto", { tipo: "error" });
  const mov = nuevoMovimiento({ ...d, monto, cuotas: d.medio === "efectivo" ? 1 : d.cuotas });
  c.vibrar([10, 40, 10]);
  await guardar(c, (datos) => conMovimiento(datos, mov), `✓ ${mov.concepto}: ${c.L.fmtPlata(mov.monto)}`);
}

const numero = (v) => Number(String(v ?? "").replace(",", "."));

async function editarCompra(c, x, compra) {
  const d = await c.pedirDatos({
    titulo: "Editar compra",
    campos: [
      { nombre: "concepto", etiqueta: "Concepto", valor: compra.concepto, requerido: true },
      { nombre: "monto", etiqueta: "Monto total", tipo: "number", valor: compra.monto, requerido: true },
      { nombre: "cuotas", etiqueta: "Cuotas", tipo: "number", valor: compra.cuotas, min: 1 },
      { nombre: "tarjetaId", etiqueta: "Tarjeta", tipo: "select", opciones: x.f.tarjetas.map((t) => [t.id, t.nombre]), valor: compra.tarjetaId },
      { nombre: "categoria", etiqueta: "Categoría", tipo: "select", opciones: OPC_CATEGORIA, valor: compra.categoria },
      { nombre: "fecha", etiqueta: "Fecha de compra", tipo: "date", valor: compra.fecha, requerido: true },
      { nombre: "nota", etiqueta: "Nota", tipo: "textarea", valor: compra.nota || "" },
    ],
  });
  if (!d) return;
  const monto = numero(d.monto);
  if (!(monto > 0)) return c.toast("Poné un monto", { tipo: "error" });
  const cambios = { concepto: d.concepto.trim(), monto, cuotas: Math.min(60, Math.max(1, Math.round(numero(d.cuotas) || 1))), tarjetaId: d.tarjetaId, categoria: d.categoria, fecha: d.fecha, nota: (d.nota || "").trim() };
  await cambiar(c, (f) => { f.compras = reemplazar(f.compras, compra.id, cambios); }, "Compra actualizada");
}

async function editarVariable(c, x, g) {
  const d = await c.pedirDatos({
    titulo: "Editar gasto",
    campos: [
      { nombre: "concepto", etiqueta: "Concepto", valor: g.concepto, requerido: true },
      { nombre: "monto", etiqueta: `Monto (${g.moneda})`, tipo: "number", valor: g.monto, requerido: true },
      { nombre: "categoria", etiqueta: "Categoría", tipo: "select", opciones: OPC_CATEGORIA, valor: g.categoria },
      { nombre: "fecha", etiqueta: "Día", tipo: "date", valor: g.fecha, requerido: true },
      { nombre: "nota", etiqueta: "Nota", tipo: "textarea", valor: g.nota || "" },
    ],
  });
  if (!d) return;
  const monto = numero(d.monto);
  if (!(monto > 0)) return c.toast("Poné un monto", { tipo: "error" });
  await cambiar(c, (f) => { f.gastos = reemplazar(f.gastos, g.id, { concepto: d.concepto.trim(), monto, categoria: d.categoria, fecha: d.fecha, nota: (d.nota || "").trim() }); }, "Gasto actualizado");
}

// Fijos, suscripciones y préstamos: se crean o editan con lo justo.
async function editarRepetido(c, x, g, tipo) {
  const nombre = { fijo: "gasto fijo", suscripcion: "suscripción", prestamo: "préstamo" }[tipo];
  const q = g && tipo === "prestamo" ? cuotaPrestamo(g, x.mes) : null;
  const medios = [["debito", "Débito"], ["efectivo", "Efectivo"], ...x.f.tarjetas.map((t) => [`credito:${t.id}`, `Crédito · ${t.nombre}`])];
  const d = await c.pedirDatos({
    titulo: g ? `Editar ${nombre}` : `Nuevo ${nombre}`.replace("Nuevo suscripción", "Nueva suscripción"),
    texto: g ? "" : "Se suma solo todos los meses.",
    campos: [
      { nombre: "concepto", etiqueta: "Nombre", valor: g?.concepto || "", requerido: true, placeholder: { fijo: "Alquiler, luz, celular…", suscripcion: "Netflix, Spotify…", prestamo: "Mercado Crédito…" }[tipo] },
      { nombre: "monto", etiqueta: tipo === "prestamo" ? "Cuota por mes" : "Monto por mes", tipo: "number", valor: g?.monto ?? "", requerido: true },
      tipo === "suscripcion" ? { nombre: "moneda", etiqueta: "Moneda", tipo: "chips", opciones: MONEDAS, valor: g?.moneda || "ARS" } : null,
      { nombre: "dia", etiqueta: tipo === "suscripcion" ? "Día que se cobra" : "Día que vence", tipo: "number", valor: g?.dia ?? 10, min: 1 },
      tipo === "suscripcion" ? { nombre: "medio", etiqueta: "Cómo se paga", tipo: "select", opciones: medios, valor: g?.tarjetaId ? `credito:${g.tarjetaId}` : g?.medio || "debito" } : null,
      tipo === "prestamo" ? { nombre: "cuotaActual", etiqueta: "¿Qué cuota pagás este mes?", tipo: "number", valor: q?.numero ?? 1, min: 1 } : null,
      tipo === "prestamo" ? { nombre: "cuotas", etiqueta: "¿Cuántas cuotas son en total?", tipo: "number", valor: g?.cuotas ?? "", min: 1 } : null,
      { nombre: "nota", etiqueta: "Nota", tipo: "textarea", valor: g?.nota || "" },
    ].filter(Boolean),
  });
  if (!d) return;
  const monto = numero(d.monto);
  if (!(monto > 0)) return c.toast("Poné un monto", { tipo: "error" });
  const base = { concepto: d.concepto.trim(), monto, dia: Math.min(31, Math.max(1, Math.round(numero(d.dia)) || 10)), nota: (d.nota || "").trim() };
  if (tipo === "suscripcion") {
    const tarjetaId = String(d.medio || "").startsWith("credito:") ? d.medio.slice(8) : null;
    Object.assign(base, { moneda: d.moneda || "ARS", tarjetaId, medio: tarjetaId ? "credito" : d.medio === "efectivo" ? "efectivo" : "debito" });
  }
  if (tipo === "prestamo") {
    base.fecha = `${sumarMeses(x.mes, -(Math.max(1, Math.round(numero(d.cuotaActual)) || 1) - 1))}-01`;
    base.cuotas = numero(d.cuotas) > 0 ? Math.round(numero(d.cuotas)) : null;
  }
  if (g) return cambiar(c, (f) => { f.gastos = reemplazar(f.gastos, g.id, base); }, `${base.concepto}: actualizado`);
  const nuevo = {
    id: nuevoIdF(), moneda: "ARS", tipo, fecha: tipo === "fijo" ? `${x.mes}-01` : c.hoy(), hasta: null, pagos: {}, montosMes: {},
    categoria: { fijo: "casa", suscripcion: "suscripciones", prestamo: "prestamos" }[tipo], ...base,
  };
  await cambiar(c, (f) => { if (!f.gastos.some((y) => y.id === nuevo.id)) f.gastos.push(nuevo); }, `${nuevo.concepto}: se suma solo cada mes`);
}

async function marcarPagado(c, g, mes, pagado) {
  c.vibrar(10);
  await cambiar(c, (f) => {
    f.gastos = f.gastos.map((y) => {
      if (y.id !== g.id) return y;
      const pagos = { ...(y.pagos || {}) };
      if (pagado) delete pagos[mes];
      else pagos[mes] = y.montosMes?.[mes] ?? y.monto;
      return { ...y, pagos };
    });
  }, pagado ? "Marcado como no pagado" : `✓ ${g.concepto}: pagado`);
}

async function darDeBaja(c, x, g) {
  const d = await c.pedirDatos({ titulo: `Dar de baja ${g.concepto}`, texto: `Se deja de sumar después de ${nombreMes(x.mes)}.`, ok: "Dar de baja" });
  if (!d) return;
  await cambiar(c, (f) => { f.gastos = reemplazar(f.gastos, g.id, { hasta: x.mes }); }, `${g.concepto}: dada de baja`);
}

async function borrarItem(c, item, lista) {
  const d = await c.pedirDatos({ titulo: `¿Borrar ${item.concepto}?`, texto: "Se borra también en Todo en uno. No se puede deshacer.", ok: "Borrar" });
  if (!d) return;
  const ok = await cambiar(c, (f) => { f[lista] = f[lista].filter((y) => y.id !== item.id); }, "Borrado");
  if (ok) volver(c);
}

async function pagarResumen(c, x, t, rt) {
  const d = await c.pedirDatos({
    titulo: `Pagar resumen de ${t.nombre}`,
    campos: [{ nombre: "monto", etiqueta: `En pesos · debés ${c.L.fmtPlata(rt.debe)}`, tipo: "number", valor: rt.debe, requerido: true }],
  });
  if (!d) return;
  const monto = numero(d.monto);
  if (!(monto > 0)) return c.toast("Poné un monto", { tipo: "error" });
  const clave = `${t.id}:${x.mes}`;
  await cambiar(c, (f) => { f.pagosTarjeta[clave] = (Number(f.pagosTarjeta[clave]) || 0) + monto; }, `Pagaste ${c.L.fmtPlata(monto)} de ${t.nombre}`);
}

async function editarTarjeta(c, t) {
  const d = await c.pedirDatos({
    titulo: "Editar tarjeta",
    campos: [
      { nombre: "nombre", etiqueta: "Nombre", valor: t.nombre, requerido: true },
      { nombre: "limite", etiqueta: "Límite en pesos (opcional)", tipo: "number", valor: t.limite ?? "" },
      { nombre: "cierre", etiqueta: "Día de cierre", tipo: "number", valor: t.cierre, min: 1 },
      { nombre: "vence", etiqueta: "Día de vencimiento", tipo: "number", valor: t.vence, min: 1 },
      { nombre: "color", etiqueta: "Color", tipo: "chips", opciones: [["lavanda", "Lavanda"], ["rosa", "Rosa"], ["lima", "Lima"], ["naranja", "Naranja"], ["azul", "Azul"]], valor: t.color || "lavanda" },
    ],
  });
  if (!d) return;
  const dia = (v, def) => Math.min(31, Math.max(1, Math.round(numero(v)) || def));
  const cambios = { nombre: d.nombre.trim(), limite: String(d.limite ?? "") === "" ? null : numero(d.limite), cierre: dia(d.cierre, 25), vence: dia(d.vence, 5), color: d.color };
  await cambiar(c, (f) => { f.tarjetas = reemplazar(f.tarjetas, t.id, cambios); }, "Tarjeta actualizada");
}

// Si cambia la bóveda en otro celular (tiempo real), se vuelve a bajar.
export function plataCambio(c) {
  if (!p.buscado) return;
  buscar(c).then(() => { if (c.estado.vista === "plata") c.render({ suave: true }); });
}

export function plataSalir() {
  p.capas = [];
  p.fila = null;
  p.buscado = false;
  p.bandeja = "nada";
  cerrar();
}
