// NIDO · Plata: los gastos y tarjetas de cada uno, con la MISMA bóveda cifrada que usa
// "Todo en uno" (tabla bovedas). La base solo guarda datos cifrados: se abren en el
// celular con la contraseña del perfil. Cada uno ve solo la suya (RLS: user_id = auth.uid()).
//
// Regla de oro: nunca se reescribe la bóveda entera con datos "arreglados". Se abre, se
// agrega o se quita UN movimiento en la copia descifrada y se vuelve a cifrar con la misma
// llave. Si otro celular guardó antes (versión distinta), se vuelve a bajar y se reaplica.
import { abrir, abrirConLlave, cifrar, crearLlave, esBoveda, validarPin } from "./seguridad.js";
import { CATEGORIAS_GASTO, finanzasVacias, normalizarFinanzas, nuevoIdF, resumenMes, resumenTarjeta } from "./finanzas.js";

const PERFILES = ["finanzas", "completo"]; // el de "Todo en uno": solo finanzas o completo
const p = { fila: null, llave: null, datos: null, cargando: false, error: "", buscado: false, mes: null };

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
  return pantallaResumen(c);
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

function pantallaResumen(c) {
  const { el, boton, tarjeta, vacio, L } = c;
  const h = c.hoy();
  const f = normalizarFinanzas(p.datos.finanzas || {});
  const mes = mesActual(h);
  const r = resumenMes(f, mes, h);
  const plata = L.fmtPlata;

  const principal = el("section", { className: "plata-principal" },
    el("small", {}, f.sueldo.monto ? `Te queda para gastar en ${nombreMes(mes)}` : `Gastado en ${nombreMes(mes)}`),
    el("strong", { className: r.puedeGastar < 0 && f.sueldo.monto ? "negativo" : "" }, plata(f.sueldo.monto ? r.puedeGastar : r.gastos)),
    el("div", { className: "plata-fila" },
      f.sueldo.monto ? el("span", {}, el("small", {}, "Ingresos"), el("b", {}, plata(r.ingresos))) : null,
      el("span", {}, el("small", {}, "Gastos del mes"), el("b", {}, plata(r.gastos))),
      el("span", {}, el("small", {}, "Falta pagar"), el("b", {}, plata(r.porPagar)))),
    boton([c.icono("mas", "ico"), "Anotar gasto"], () => anotarGasto(c, f), "btn btn-grande ancho"));

  const tarjetas = f.tarjetas.length ? tarjeta("Tarjetas", { sub: "Lo que vence este mes" },
    el("div", { className: "lista" }, ...f.tarjetas.map((t) => {
      const rt = resumenTarjeta(f, t.id, mes, h);
      const estado = { pagado: "✓ Pagada", "sin-consumos": "Sin consumos", vencido: "Vencida", parcial: "Pagada en parte", pendiente: `Vence ${L.cuandoTexto(rt.vence, h).toLowerCase()}` }[rt.estado];
      return el("div", { className: `fila tarjeta-credito color-${t.color}` },
        el("span", { className: "fila-emoji" }, "💳"),
        el("div", { className: "fila-txt" }, el("strong", {}, t.nombre),
          el("small", {}, [estado, rt.disponible != null ? `disponible ${plata(rt.disponible)}` : ""].filter(Boolean).join(" · "))),
        el("strong", { className: "monto" }, plata(rt.debe || rt.total)));
    }))) : null;

  const movs = movimientosDelMes(f, mes);
  const cat = Object.fromEntries(CATEGORIAS_GASTO.map((x) => [x.id, x]));
  const lista = tarjeta(`Movimientos de ${nombreMes(mes)}`, {},
    movs.length ? el("div", { className: "lista" }, ...movs.slice(0, 15).map((m) => {
      const b = el("button", { type: "button", className: "fila" },
        el("span", { className: "fila-emoji" }, cat[m.categoria]?.icono || "✨"),
        el("span", { className: "fila-txt" }, el("strong", {}, m.concepto), el("small", {}, `${L.cuandoTexto(m.fecha, h)} · ${m.medio}`)),
        el("strong", { className: "monto" }, plata(m.monto)));
      b.addEventListener("click", () => verMovimiento(c, m));
      return b;
    })) : vacio("Todavía no anotaste gastos este mes.", "🧾"));

  const pie = el("div", { className: "plata-pie" },
    el("a", { className: "btn btn-suave", href: "../", rel: "noopener" }, "Sueldo, fijos y tarjetas en Todo en uno"),
    boton([c.icono("candado", "ico ico-chico"), "Cerrar"], async () => { await borrarLlave(claveLlave(c)); cerrar(); c.render(); }, "btn-mini"));

  return [principal, tarjetas, lista, pie];
}

async function anotarGasto(c, f) {
  const medios = [["efectivo", "💵 Efectivo o débito"], ...f.tarjetas.map((t) => [t.id, `💳 ${t.nombre}`])];
  const d = await c.pedirDatos({
    titulo: "Anotar gasto",
    ok: "Guardar",
    campos: [
      { nombre: "monto", etiqueta: "¿Cuánto?", tipo: "number", requerido: true, placeholder: "$" },
      { nombre: "concepto", etiqueta: "¿En qué?", placeholder: "Ej: Súper", requerido: true },
      { nombre: "medio", etiqueta: "¿Cómo pagaste?", tipo: "chips", opciones: medios, valor: "efectivo" },
      { nombre: "cuotas", etiqueta: "Cuotas", tipo: "chips", opciones: [1, 3, 6, 12].map((n) => [n, n === 1 ? "1 pago" : `${n} cuotas`]), valor: "1", visibleSi: { campo: "medio", valores: f.tarjetas.map((t) => t.id) } },
      { nombre: "categoria", etiqueta: "Categoría", tipo: "chips", opciones: CATEGORIAS_GASTO.filter((x) => !["suscripciones", "prestamos"].includes(x.id)).map((x) => [x.id, `${x.icono} ${x.nombre}`]), valor: "comida" },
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

async function verMovimiento(c, m) {
  const d = await c.pedirDatos({
    titulo: m.concepto,
    texto: `${c.L.fmtPlata(m.monto)} · ${m.medio} · ${c.L.cuandoTexto(m.fecha, c.hoy())}`,
    borrar: true,
    ok: "",
    cancelar: "Cerrar",
  });
  if (d?.borrar) await guardar(c, (datos) => sinMovimiento(datos, m.id), "Borrado");
}

// Si cambia la bóveda en otro celular (tiempo real), se vuelve a bajar.
export function plataCambio(c) {
  if (!p.buscado) return;
  buscar(c).then(() => { if (c.estado.vista === "plata") c.render({ suave: true }); });
}

export function plataSalir() {
  p.fila = null;
  p.buscado = false;
  cerrar();
}
