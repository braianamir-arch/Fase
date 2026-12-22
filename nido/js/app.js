// NIDO: la casa de los dos. Controlador principal y pantallas.
import { SUPABASE_URL, SUPABASE_CLAVE, VERSION } from "./config.js";
import { crearCliente } from "./supabase.js";
import * as L from "./logica.js";
import { $, el, boton, icono, toast, pedirDatos, elegir, deslizarParaCerrar, vibrar } from "./ui.js";
import { vistaGym, diaQueToca } from "./gym.js";
import { vistaPlata, plataCambio, plataSalir, plataRaiz } from "./plata.js";
import * as avisos from "./avisos.js";

const db = crearCliente({ url: SUPABASE_URL, clave: SUPABASE_CLAVE });

const TABLAS = ["profiles", "settings", "work_templates", "shifts", "plans", "tasks", "inventory", "meals", "bills", "touches", "gym_sessions", "gym_routines", "gym_sets", "health_logs", "gym_settings", "shared_expenses", "dishes", "aviso_ajustes"];
const TITULOS = { hoy: "Hoy", casa: "Casa", gym: "Gym", plata: "Plata", nosotros: "Nosotros" };
const EMOJIS_PERFIL = ["🙂", "😎", "🦊", "🐻", "🐱", "🐶", "🌻", "🌙", "⭐", "🍀", "🔥", "🦋"];
const COLORES = [["#E2725B", "Terracota"], ["#5B8DEF", "Azul"], ["#E86A9E", "Rosa"], ["#3FA672", "Verde"], ["#9B6BDF", "Violeta"], ["#E9A23B", "Mostaza"]];
const ICONOS_PAGO = ["💡", "💧", "🔥", "🏠", "📶", "📱", "📺", "🚗", "🏋️", "💳", "🧾"];
const ICONOS_TAREA = ["🧹", "🧺", "🍽️", "🗑️", "🛏️", "🪴", "🐾", "🧽", "🛒", "🔧"];
const ICONOS_PLAN = ["📌", "🎬", "🍕", "🎂", "✈️", "🏖️", "🎉", "🛍️", "🩺", "☕"];
const CATEGORIAS_BASE = ["Almacén", "Baño", "Cocina", "Limpieza", "Verdulería", "Bebidas", "Mascotas", "Otros"];

const estado = {
  yo: null,
  datos: Object.fromEntries(TABLAS.map((t) => [t, []])),
  vista: "hoy",
  casaTab: "comprar",
  gymDia: null,
  comprarFiltro: "comprar",
  semanaComida: L.fechaISO(),
  enLinea: navigator.onLine,
  tiempoReal: false,
  toquesVistos: new Set(),
};
let canal = null;
let cicloRecarga = null;

const hoy = () => L.fechaISO();
const D = (t) => estado.datos[t];
const ajustes = () => Object.fromEntries(D("settings").map((s) => [s.key, s.value]));
const perfil = (id) => D("profiles").find((p) => p.id === id) || null;
const miPerfil = () => perfil(estado.yo?.id);
const pareja = () => D("profiles").find((p) => p.id !== estado.yo?.id) || null;
const nombreDe = (id) => (id === estado.yo?.id ? "Vos" : perfil(id)?.name || "—");
const nombreReal = (id) => perfil(id)?.name || "—";

// ---------- Arranque y sesión ----------
// Un aviso abre NIDO en la pantalla que corresponde (?vista=gym, ?vista=casa&tab=comprar…).
function irADestino(url) {
  let q;
  try { q = new URL(url, location.href).searchParams; } catch { return; }
  const vista = q.get("vista");
  const tab = q.get("tab");
  if (!vista || !TITULOS[vista]) return;
  if (vista === "casa" && ["comprar", "comida", "tareas", "pagos"].includes(tab)) estado.casaTab = tab;
  estado.vista = vista;
  if (estado.yo) { scrollTo({ top: 0 }); render(); }
}
irADestino(location.href);
if (location.search) try { history.replaceState(null, "", location.pathname); } catch { /* nada */ }
navigator.serviceWorker?.addEventListener("message", (e) => { if (e.data?.tipo === "abrir") irADestino(e.data.url); });

async function iniciar() {
  aplicarTema();
  deslizarParaCerrar($("#hoja"));
  armarTabs();
  registrarSW();
  addEventListener("online", () => { estado.enLinea = true; $("#sin-red").hidden = true; recargar(); });
  addEventListener("offline", () => { estado.enLinea = false; $("#sin-red").hidden = false; });
  document.addEventListener("visibilitychange", () => { if (!document.hidden) { revisarVersion(); if (estado.yo) recargar(); } });
  setInterval(() => { if (!document.hidden) revisarVersion(); }, 20 * 60 * 1000);
  db.alSalir(() => mostrarLogin("La sesión se cerró. Volvé a entrar."));

  if (!db.sesion) return mostrarLogin();
  estado.yo = db.usuario;
  const cache = leerCache();
  if (cache) {
    estado.datos = { ...estado.datos, ...cache };
    mostrarApp();
  }
  try {
    await abrirSesion();
  } catch (err) {
    if (err.estado === 401 || err.codigo === "sin_sesion") return mostrarLogin(err.message);
    if (!cache) mostrarLogin(err.message);
    else toast(err.message, { tipo: "error" });
  }
}

async function abrirSesion() {
  const habilitado = await db.leer("members", `user_id=eq.${estado.yo.id}`);
  if (!habilitado?.length) {
    await db.salir();
    mostrarLogin("Esta cuenta no está habilitada en NIDO. Falta correr el paso 2 del SQL.");
    return;
  }
  await cargarTodo();
  mostrarApp();
  if (!miPerfil()) await bienvenida();
  conectarVivo();
  // Si este celular ya tenía los avisos prendidos, se vuelve a anotar en el servidor.
  avisos.renovar(db).then((ok) => { estado.avisoActivo = ok; }).catch(() => {});
}

function mostrarLogin(mensaje = "") {
  canal?.cerrar();
  canal = null;
  clearInterval(cicloRecarga);
  estado.yo = null;
  $("#arranque").hidden = true;
  $("#app").hidden = true;
  $("#login").hidden = false;
  const err = $("#login-error");
  err.textContent = mensaje;
  err.hidden = !mensaje;
  colorBarra();
}

function mostrarApp() {
  $("#arranque").hidden = true;
  $("#login").hidden = true;
  $("#app").hidden = false;
  colorBarra();
  render();
}

$("#form-login").addEventListener("submit", async (ev) => {
  ev.preventDefault();
  const f = ev.target;
  const btn = f.querySelector("button[type=submit]");
  btn.disabled = true;
  btn.textContent = "Entrando…";
  $("#login-error").hidden = true;
  try {
    estado.yo = await db.entrar(f.email.value, f.clave.value);
    f.clave.value = "";
    await abrirSesion();
  } catch (err) {
    $("#login-error").textContent = err.message;
    $("#login-error").hidden = false;
    vibrar(40);
  } finally {
    btn.disabled = false;
    btn.textContent = "Entrar";
  }
});
$("#ver-clave").addEventListener("click", () => {
  const i = $("#form-login").clave;
  i.type = i.type === "password" ? "text" : "password";
  $("#ver-clave").textContent = i.type === "password" ? "Ver" : "Ocultar";
});

async function bienvenida() {
  const datos = await pedirDatos({
    titulo: "¡Bienvenido/a a NIDO!",
    texto: "Contanos cómo te llamás. Lo ve solo tu pareja.",
    ok: "Empezar",
    cancelar: "Después",
    campos: [
      { nombre: "name", etiqueta: "Tu nombre", requerido: true, placeholder: "Ej: Sol" },
      { nombre: "emoji", etiqueta: "Tu emoji", tipo: "chips", opciones: EMOJIS_PERFIL.map((e) => [e, e]), valor: "🙂" },
      { nombre: "color", etiqueta: "Tu color", tipo: "chips", opciones: COLORES, valor: COLORES[estado.datos.profiles.length ? 2 : 1][0] },
    ],
  });
  if (!datos) return;
  await guardarPerfil(datos);
  toast("¡Listo! Ahora cargá tus horarios en Nosotros 💛");
}

// ---------- Datos ----------
function consultas() {
  const h = hoy();
  const desde = L.sumarDias(L.inicioSemana(estado.semanaComida < h ? estado.semanaComida : h), -7);
  const hasta = L.sumarDias(L.inicioSemana(estado.semanaComida > h ? estado.semanaComida : h), 27);
  return {
    profiles: "",
    settings: "",
    work_templates: "order=start_time",
    shifts: `date=gte.${L.sumarDias(h, -7)}&date=lte.${L.sumarDias(h, 30)}`,
    plans: `date=gte.${L.sumarDias(h, -2)}&order=date,time.nullsfirst`,
    tasks: "order=created_at",
    inventory: "order=name",
    meals: `date=gte.${desde}&date=lte.${hasta}`,
    bills: "order=due_day",
    touches: "order=created_at.desc&limit=30",
    gym_sessions: `date=gte.${L.sumarDias(h, -400)}&order=date.desc,time.desc`,
    gym_routines: "order=position",
    gym_sets: "order=updated_at.desc&limit=800",
    health_logs: `date=gte.${L.sumarDias(h, -180)}&order=date,created_at`,
    gym_settings: "",
    shared_expenses: "order=date.desc,id.desc&limit=2000",
    dishes: "order=name",
    aviso_ajustes: "",
  };
}

async function cargarTodo() {
  const q = consultas();
  const resultados = await Promise.all(TABLAS.map((t) => db.leer(t, q[t])));
  TABLAS.forEach((t, i) => (estado.datos[t] = resultados[i] || []));
  guardarCache();
  revisarToques();
}

let recargando = null;
async function recargar(tablas = TABLAS) {
  if (!estado.yo) return;
  if (recargando) {
    await recargando.catch(() => {});
    return recargar(tablas);
  }
  const q = consultas();
  recargando = Promise.all(tablas.map(async (t) => (estado.datos[t] = (await db.leer(t, q[t])) || [])))
    .then(() => {
      guardarCache();
      revisarToques();
      $("#sin-red").hidden = true;
      render({ suave: true });
    })
    .catch((err) => {
      if (err.codigo === "red") $("#sin-red").hidden = false;
    })
    .finally(() => (recargando = null));
  return recargando;
}

// Cambios en vivo: se recarga solo la tabla que cambió (agrupando ráfagas).
const pendientes = new Set();
let temporizadorVivo = null;
function conectarVivo() {
  canal?.cerrar();
  canal = db.tiempoReal(({ tabla }) => {
    if (tabla === "bovedas") return plataCambio(ctx);
    if (!TABLAS.includes(tabla)) return;
    pendientes.add(tabla);
    clearTimeout(temporizadorVivo);
    temporizadorVivo = setTimeout(() => {
      const ts = [...pendientes];
      pendientes.clear();
      recargar(ts);
    }, 350);
  }, (ok) => {
    estado.tiempoReal = ok;
    $("#estado-vivo").classList.toggle("ok", ok);
    $("#estado-vivo").title = ok ? "En vivo" : "Actualizando cada 30 s";
  });
  clearInterval(cicloRecarga);
  // Respaldo: si el tiempo real no está conectado, se actualiza cada 30 segundos.
  cicloRecarga = setInterval(() => { if (!estado.tiempoReal && !document.hidden) recargar(); }, 30000);
}

function guardarCache() {
  try {
    localStorage.setItem(`nido-cache-${estado.yo.id}`, JSON.stringify(estado.datos));
  } catch { /* lleno o privado */ }
}
function leerCache() {
  try {
    return JSON.parse(localStorage.getItem(`nido-cache-${estado.yo.id}`) || "null");
  } catch {
    return null;
  }
}

// Ejecuta un cambio en la base; si falla, avisa y vuelve a traer lo real.
async function cambiar(tabla, accion, { mensaje = "", deshacer = null } = {}) {
  try {
    const r = await accion();
    await recargar([tabla]);
    if (mensaje) toast(mensaje, { deshacer });
    return r ?? true;
  } catch (err) {
    toast(err.message, { tipo: "error" });
    recargar([tabla]);
    return null;
  }
}

// Cambio optimista: se ve al instante y después se confirma con la base.
function alInstante(tabla, id, cambios) {
  const fila = D(tabla).find((f) => f.id === id);
  if (fila) Object.assign(fila, cambios);
  render({ suave: true });
}

// ---------- Toques ----------
function revisarToques() {
  const nuevos = D("touches").filter((t) => t.to_user === estado.yo?.id && !t.seen_at && !estado.toquesVistos.has(t.id));
  if (!nuevos.length) return;
  const t = nuevos[0];
  if (!perfil(t.from_user) && !revisarToques.pidioPerfiles) {
    // Llegó un toque de alguien que todavía no tenemos cargado: primero traer los perfiles.
    revisarToques.pidioPerfiles = true;
    recargar(["profiles"]).finally(() => { revisarToques.pidioPerfiles = false; });
    return;
  }
  for (const n of nuevos) estado.toquesVistos.add(n.id);
  const info = L.toque(t.kind);
  const de = perfil(t.from_user);
  const aviso = $("#aviso-toque");
  aviso.replaceChildren(
    el("span", { className: "aviso-emoji" }, info.emoji),
    el("span", {}, el("strong", {}, `${de?.name || "Tu pareja"}`), el("small", {}, nuevos.length > 1 ? `${info.texto} y ${nuevos.length - 1} más` : info.texto)));
  aviso.hidden = false;
  aviso.classList.remove("sale");
  vibrar([30, 60, 30]);
  setTimeout(() => {
    aviso.classList.add("sale");
    setTimeout(() => (aviso.hidden = true), 300);
  }, 4500);
  aviso.onclick = () => { aviso.hidden = true; irA("hoy"); };
  const ids = nuevos.map((n) => n.id).join(",");
  db.actualizar("touches", { consulta: `id=in.(${ids})` }, { seen_at: new Date().toISOString() }).catch(() => {});
}

async function mandarToque(kind) {
  const otro = pareja();
  if (!otro) return toast("Tu pareja todavía no entró a NIDO.", { tipo: "error" });
  vibrar(15);
  const info = L.toque(kind);
  await cambiar("touches", () => db.insertar("touches", { to_user: otro.id, kind }), { mensaje: `${info.emoji} Enviado a ${otro.name}` });
}

async function escribirToque() {
  const otro = pareja();
  if (!otro) return toast("Tu pareja todavía no entró a NIDO.", { tipo: "error" });
  const d = await pedirDatos({
    titulo: `Toque para ${otro.name}`,
    texto: "Le llega como aviso al celu, cortito.",
    ok: "Mandar",
    campos: [
      { nombre: "texto", etiqueta: "¿Qué le querés decir?", requerido: true, max: 60, placeholder: "Ej: Llego en 10 😊" },
      { nombre: "emoji", etiqueta: "Emoji", tipo: "chips", opciones: L.EMOJIS_TOQUE.map((e) => [e, e]), valor: "💬" },
    ],
  });
  if (!d || !d.texto.trim()) return;
  await mandarToque(L.toqueEscrito(d.emoji, d.texto));
}

// ---------- Navegación ----------
function armarTabs() {
  for (const b of document.querySelectorAll(".tab")) {
    b.querySelector(".tab-ico").append(icono(b.dataset.ico || b.dataset.vista));
    b.addEventListener("click", () => {
      vibrar(6);
      if (estado.vista === b.dataset.vista) {
        $("#vista").scrollTo({ top: 0, behavior: "smooth" });
        scrollTo({ top: 0, behavior: "smooth" });
      }
      irA(b.dataset.vista);
    });
  }
  $("#btn-pareja").addEventListener("click", () => irA("nosotros"));
}

function irA(vista) {
  if (estado.vista === vista) {
    if (vista === "plata" && plataRaiz()) { scrollTo({ top: 0 }); render(); }
    return;
  }
  estado.vista = vista;
  scrollTo({ top: 0 });
  render();
}

const VISTAS = { hoy: vistaHoy, casa: vistaCasa, gym: () => vistaGym(ctx), plata: () => vistaPlata(ctx), nosotros: vistaNosotros };
const irACasa = (tab) => { estado.casaTab = tab; if (estado.vista === "casa") render(); else irA("casa"); };

function render({ suave = false } = {}) {
  if (!estado.yo || $("#app").hidden) return;
  const h = hoy();
  $("#fecha-hoy").textContent = L.fmtFecha(h);
  $("#titulo-vista").textContent = estado.vista === "hoy" ? `${L.saludo()}${miPerfil() ? `, ${miPerfil().name}` : ""}` : TITULOS[estado.vista];
  for (const b of document.querySelectorAll(".tab")) b.classList.toggle("activa", b.dataset.vista === estado.vista);
  const yo = miPerfil();
  $("#btn-pareja").replaceChildren(avatar(yo, "chico"));

  const faltan = D("inventory").filter((i) => i.status === "rojo").length;
  const urgentes = faltan + D("bills").filter((b) => ["vencido", "hoy"].includes(L.estadoPago(b, h).clave)).length
    + D("tasks").filter((t) => L.estadoTarea(t, h).atrasada).length;
  $("#badge-casa").textContent = urgentes;
  $("#badge-casa").hidden = !urgentes;

  const vista = $("#vista");
  const y = scrollY;
  let contenido;
  try {
    contenido = VISTAS[estado.vista]();
  } catch (err) {
    // Nunca dejar la pantalla anterior: se muestra qué falló y se puede reintentar.
    console.error(err);
    contenido = [tarjeta("No se pudo mostrar esta pantalla", {}, vacio(`Error: ${err?.message || err}`, "⚠️"),
      boton("Reintentar", () => render(), "btn ancho"))];
  }
  vista.replaceChildren(...contenido.filter(Boolean));
  vista.classList.toggle("entrar", !suave);
  if (!suave) {
    void vista.offsetWidth;
    vista.querySelectorAll(":scope > *").forEach((n, i) => n.style.setProperty("--i", Math.min(i, 8)));
  } else {
    scrollTo({ top: y });
  }
}

// ---------- Piezas comunes ----------
function avatar(p, tam = "") {
  const a = el("span", { className: `avatar ${tam}` }, p?.emoji || "🙂");
  a.style.setProperty("--color", p?.color || "#E2725B");
  return a;
}

function tarjeta(titulo, { accion = null, clase = "", sub = "" } = {}, ...hijos) {
  return el("section", { className: `tarjeta ${clase}` },
    titulo ? el("header", { className: "tarjeta-cab" },
      el("div", {}, el("h2", {}, titulo), sub ? el("p", { className: "tarjeta-sub" }, sub) : null),
      accion) : null,
    ...hijos);
}

function vacio(texto, emoji = "✨") {
  return el("div", { className: "vacio" }, el("span", {}, emoji), el("p", {}, texto));
}

const botonMas = (texto, fn) => boton([icono("mas", "ico ico-chico"), texto], fn, "btn-mini");
const botonEditar = (fn, etiqueta = "Editar") => boton(icono("lapiz"), fn, "redondo", { ariaLabel: etiqueta });

function pildora(texto, clase = "") {
  return el("span", { className: `pildora ${clase}` }, texto);
}

function cocineroTexto(cook) {
  if (!cook) return "";
  if (cook === "ambos") return "Cocinan los dos";
  if (cook === "nadie") return "Nadie cocina 😎";
  return `Cocina ${nombreReal(cook)}`;
}

// ---------- HOY ----------
function vistaHoy() {
  const h = hoy();
  const ahora = L.minutosAhora();
  const yo = miPerfil();
  const otro = pareja();
  const personas = [yo, otro].filter(Boolean);
  const turnos = personas.map((p) => L.turnoDelDia(p.id, h, D("shifts"), D("work_templates")));

  // Ustedes
  const filas = personas.map((p, i) => {
    const t = turnos[i];
    const e = L.estadoAhora(t, ahora);
    const fila = el("button", { type: "button", className: `persona estado-${e.clave}` },
      avatar(p),
      el("span", { className: "persona-txt" },
        el("strong", {}, p.id === estado.yo.id ? `${p.name} (vos)` : p.name),
        el("span", {}, e.texto, t && !t.off && t.lugar ? ` · ${t.lugar}` : "")),
      t && !t.off ? el("span", { className: "persona-hora" }, `${t.inicio}–${t.fin}`) : pildora(t?.off ? "Franco" : "Cargar", t?.off ? "ok" : "suave"));
    if (e.clave === "trabajando" && t) {
      const [a, b] = [L.aMinutos(t.inicio), L.aMinutos(t.fin) <= L.aMinutos(t.inicio) ? L.aMinutos(t.fin) + 1440 : L.aMinutos(t.fin)];
      const barra = el("span", { className: "progreso" }, el("span", {}));
      barra.firstChild.style.width = `${Math.round(((ahora - a) / (b - a)) * 100)}%`;
      fila.append(barra);
    }
    fila.addEventListener("click", () => editarDia(p.id, h));
    return fila;
  });
  const juntos = personas.length === 2 ? L.textoJuntos(turnos[0], turnos[1]) : "";
  const ustedes = tarjeta("Ustedes hoy", { clase: "tarjeta-ustedes" },
    ...filas,
    !otro ? el("p", { className: "nota" }, "Cuando tu pareja entre con su cuenta, aparece acá.") : null,
    juntos ? el("p", { className: "juntos" }, "💞 Juntos ", juntos) : null);

  // Toques
  const recibidos = D("touches").filter((t) => t.to_user === estado.yo.id).slice(0, 3);
  const toques = tarjeta("Toques", { sub: otro ? `Mandale algo a ${otro.name}` : "" },
    recibidos.length ? el("div", { className: "toques-recibidos" }, ...recibidos.map((t) => {
      const info = L.toque(t.kind);
      return el("div", { className: "toque-recibido" }, el("span", {}, info.emoji), el("span", {}, el("strong", {}, info.texto), el("small", {}, L.haceCuanto(t.created_at))));
    })) : null,
    el("div", { className: "segmentado chico toques-tabs" }, ...[["carino", "Cariño"], ["estado", "Cómo estoy"]].map(([v, t]) =>
      boton(t, () => { estado.toqueTab = v; vibrar(6); render({ suave: true }); }, `segmento${(estado.toqueTab || "carino") === v ? " activo" : ""}`))),
    el("div", { className: "toques" }, ...((estado.toqueTab || "carino") === "estado" ? L.ESTADOS : L.TOQUES).map((t) =>
      boton([el("span", { className: "toque-emoji" }, t.emoji), el("span", {}, t.texto)], () => mandarToque(t.id), "toque")),
    boton([el("span", { className: "toque-emoji" }, "✍️"), el("span", {}, "Escribir uno")], escribirToque, "toque toque-escribir")));

  // Alertas de pagos
  const pagosUrgentes = L.ordenarPagos(D("bills"), h).filter((b) => ["vencido", "hoy", "pronto"].includes(L.estadoPago(b, h).clave));
  const pagos = pagosUrgentes.length ? tarjeta("Pagos que se vienen", { accion: boton("Ver", () => irACasa("pagos"), "btn-mini") },
    ...pagosUrgentes.slice(0, 4).map(filaPago)) : null;

  // Comida de hoy
  const comidaHoy = ["almuerzo", "cena"].map((slot) => D("meals").find((m) => m.date === h && m.slot === slot));
  const comida = tarjeta("Comida de hoy", { accion: boton("Semana", () => irACasa("comida"), "btn-mini") },
    ...["almuerzo", "cena"].map((slot, i) => filaComida(h, slot, comidaHoy[i])));

  // Falta en casa
  const faltan = L.agruparInventario(D("inventory")).rojo;
  const falta = faltan.length ? tarjeta("Falta en casa", { accion: boton("Lista", () => irACasa("comprar"), "btn-mini") },
    el("div", { className: "chips-falta" }, ...faltan.map((i) => boton([el("span", { className: "punto rojo" }), i.name], () => marcarComprado(i), "chip-falta", { title: "Tocá cuando lo compres" }))),
    el("p", { className: "nota" }, "Tocá un producto cuando lo compres.")) : null;

  // Para hacer
  const tareasHoy = L.ordenarTareas(D("tasks"), h).filter((t) => {
    const e = L.estadoTarea(t, h);
    return !e.hecha && (e.paraHoy || e.atrasada) && (!t.assigned_to || t.assigned_to === estado.yo.id);
  });
  const tareas = tareasHoy.length ? tarjeta("Para hacer hoy", { accion: boton("Todas", () => irACasa("tareas"), "btn-mini") },
    el("div", { className: "lista" }, ...tareasHoy.slice(0, 5).map(filaTarea))) : null;

  // Planes
  const proximos = D("plans").filter((p) => !p.done && p.date >= h && p.date <= L.sumarDias(h, 14));
  const planes = proximos.length ? tarjeta("Planes", { accion: botonMas("Plan", () => editarPlan(null)) },
    el("div", { className: "lista" }, ...proximos.slice(0, 4).map(filaPlan))) : null;

  return [ustedes, comida, falta, tarjetaGymHoy(), tareas, pagos, planes, toques];
}

// Qué entrenamiento toca hoy: una sola fila que lleva a Gym.
function tarjetaGymHoy() {
  const h = hoy();
  const rutinas = D("gym_routines").filter((r) => r.user_id === estado.yo.id).sort((a, b) => a.position - b.position);
  const toca = diaQueToca(rutinas, h);
  if (!toca) return tarjetaGym(true);
  const sesion = D("gym_sessions").find((s) => s.user_id === estado.yo.id && s.date === h);
  const hechos = sesion ? D("gym_sets").filter((x) => x.session_id === sesion.id).length : 0;
  const total = toca.rutina.exercises.length;
  const b = el("button", { type: "button", className: "fila gym-hoy" },
    el("span", { className: "fila-emoji" }, hechos >= total ? "✅" : "🏋️"),
    el("span", { className: "fila-txt" },
      el("strong", {}, toca.hoy ? `Hoy toca ${toca.rutina.label}` : `Hoy descansás`),
      el("small", {}, toca.hoy ? (hechos ? `${hechos} de ${total} ejercicios` : `${total} ejercicios`) : `Lo próximo: ${toca.rutina.label}`)),
    icono("derecha"));
  b.addEventListener("click", () => { if (toca.hoy) estado.gymDia = toca.rutina.day_key; irA("gym"); });
  return tarjeta("Gym", {}, b);
}

// ---------- Turnos ----------
async function editarDia(userId, fecha) {
  if (userId !== estado.yo.id) {
    const t = L.turnoDelDia(userId, fecha, D("shifts"), D("work_templates"));
    toast(t ? (t.off ? `${nombreReal(userId)} tiene franco` : `${nombreReal(userId)}: ${t.inicio} a ${t.fin}${t.lugar ? ` en ${t.lugar}` : ""}`) : `${nombreReal(userId)} no cargó su horario`);
    return;
  }
  const plantillas = D("work_templates").filter((p) => p.user_id === userId);
  const actual = D("shifts").find((s) => s.user_id === userId && s.date === fecha);
  const opciones = [
    ...plantillas.map((p) => ({ valor: `p${p.id}`, emoji: "💼", texto: p.label || `${L.hora(p.start_time)} a ${L.hora(p.end_time)}`, detalle: `${L.hora(p.start_time)}–${L.hora(p.end_time)}${p.place ? ` · ${p.place}` : ""}` })),
    { valor: "franco", emoji: "🌴", texto: "Franco / libre" },
    { valor: "otro", emoji: "🕐", texto: "Otro horario", detalle: "Elegís la hora de entrada y salida" },
  ];
  if (actual) opciones.push({ valor: "quitar", emoji: "↩️", texto: "Volver a mi horario de siempre", detalle: "Borra lo cargado para este día" });
  if (!plantillas.length) opciones.push({ valor: "plantillas", emoji: "⚙️", texto: "Configurar mis horarios", detalle: "Así después lo elegís con un toque" });
  const v = await elegir({ titulo: `Tu horario · ${L.cuandoTexto(fecha, hoy())}`, opciones });
  if (!v) return;
  if (v === "plantillas") { irA("nosotros"); return editarPlantilla(null); }
  if (v === "quitar") return cambiar("shifts", () => db.borrar("shifts", actual.id), { mensaje: "Listo" });
  let fila = { date: fecha, off: false, start_time: null, end_time: null, place: "" };
  if (v === "franco") fila.off = true;
  else if (v === "otro") {
    const d = await pedirDatos({
      titulo: "Otro horario",
      campos: [
        { nombre: "start_time", etiqueta: "Entrada", tipo: "time", valor: actual?.start_time ? L.hora(actual.start_time) : "", requerido: true },
        { nombre: "end_time", etiqueta: "Salida", tipo: "time", valor: actual?.end_time ? L.hora(actual.end_time) : "", requerido: true },
        { nombre: "place", etiqueta: "Lugar (opcional)", valor: actual?.place || "", lista: [...new Set(plantillas.map((p) => p.place).filter(Boolean))] },
      ],
    });
    if (!d) return;
    fila = { ...fila, start_time: d.start_time, end_time: d.end_time, place: d.place.trim() };
  } else {
    const p = plantillas.find((x) => `p${x.id}` === v);
    fila = { ...fila, start_time: p.start_time, end_time: p.end_time, place: p.place };
  }
  await cambiar("shifts", () => db.insertar("shifts", { ...fila, user_id: estado.yo.id }, { conflicto: "user_id,date" }), { mensaje: "Horario guardado" });
}

async function editarPlantilla(p) {
  const d = await pedirDatos({
    titulo: p ? "Editar horario" : "Nuevo horario de trabajo",
    texto: "Marcá los días que lo hacés siempre. Si cambia (como los turnos rotativos), dejalo sin días y elegilo día por día.",
    borrar: Boolean(p),
    campos: [
      { nombre: "label", etiqueta: "Nombre", valor: p?.label || "", placeholder: "Ej: Turno mañana", requerido: true },
      { nombre: "place", etiqueta: "Lugar", valor: p?.place || "", placeholder: "Ej: Trabajo" },
      { nombre: "start_time", etiqueta: "Entrada", tipo: "time", valor: L.hora(p?.start_time), requerido: true },
      { nombre: "end_time", etiqueta: "Salida", tipo: "time", valor: L.hora(p?.end_time), requerido: true },
      { nombre: "weekdays", etiqueta: "Días fijos", tipo: "chips", multiple: true, opciones: L.DIAS_CORTOS.map((d, i) => [i + 1, d]), valor: p?.weekdays || [] },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("work_templates", () => db.borrar("work_templates", p.id), { mensaje: "Horario borrado" });
  const fila = { label: d.label.trim(), place: d.place.trim(), start_time: d.start_time, end_time: d.end_time, weekdays: d.weekdays.map(Number).sort() };
  await cambiar("work_templates", () => (p ? db.actualizar("work_templates", p.id, fila) : db.insertar("work_templates", fila)), { mensaje: "Horario guardado" });
}

// ---------- COMPRAR ----------
async function marcarComprado(i) {
  const antes = i.status;
  alInstante("inventory", i.id, { status: "verde" });
  vibrar(12);
  await cambiar("inventory", () => db.actualizar("inventory", i.id, { status: "verde", updated_by: estado.yo.id, updated_at: new Date().toISOString() }), {
    mensaje: `✓ ${i.name} comprado`,
    deshacer: () => cambiar("inventory", () => db.actualizar("inventory", i.id, { status: antes })),
  });
}

async function cambiarEstadoInv(i, nuevo = L.SIGUIENTE_ESTADO[i.status]) {
  alInstante("inventory", i.id, { status: nuevo });
  vibrar(8);
  await cambiar("inventory", () => db.actualizar("inventory", i.id, { status: nuevo, updated_by: estado.yo.id, updated_at: new Date().toISOString() }));
}

function vistaComprar() {
  const items = D("inventory");
  const g = L.agruparInventario(items);
  const cats = [...new Set([...L.categorias(items), ...CATEGORIAS_BASE])];

  const form = el("form", { className: "agregar" },
    el("input", { name: "nombre", placeholder: "Agregar algo que falta…", autocomplete: "off", maxLength: 60, enterKeyHint: "done", ariaLabel: "Producto" }),
    el("button", { type: "submit", className: "btn btn-icono", ariaLabel: "Agregar" }, icono("mas")));
  form.addEventListener("submit", async (ev) => {
    ev.preventDefault();
    const nombre = form.nombre.value.trim();
    if (!nombre) return;
    const existe = items.find((i) => i.name.toLowerCase() === nombre.toLowerCase());
    form.nombre.value = "";
    if (existe) {
      if (existe.status !== "rojo") await cambiarEstadoInv(existe, "rojo");
      toast(`${existe.name} pasó a "Se terminó"`);
      return;
    }
    await cambiar("inventory", () => db.insertar("inventory", { name: nombre, category: adivinarCategoria(nombre, items), status: "rojo", updated_by: estado.yo.id }), { mensaje: `${nombre} agregado a la lista` });
  });

  const filtro = el("div", { className: "segmentado" },
    ...[["comprar", `Para comprar (${g.rojo.length + g.amarillo.length})`], ["todo", `Todo (${items.length})`]].map(([v, t]) =>
      boton(t, () => { estado.comprarFiltro = v; render({ suave: true }); }, `segmento${estado.comprarFiltro === v ? " activo" : ""}`)));

  const compartir = boton([icono("compartir", "ico ico-chico"), "Compartir"], async () => {
    const texto = L.textoListaCompras(items);
    if (!texto) return toast("No hay nada para comprar 🎉");
    try {
      if (navigator.share) await navigator.share({ text: texto });
      else { await navigator.clipboard.writeText(texto); toast("Lista copiada. Pegala en WhatsApp."); }
    } catch { /* canceló */ }
  }, "btn-mini");

  const grupo = (clave, titulo, lista, vacioTxt) => tarjeta(titulo, { clase: `grupo-${clave}`, sub: `${lista.length} ${lista.length === 1 ? "producto" : "productos"}` },
    lista.length ? el("div", { className: "lista" }, ...lista.map((i) => filaInventario(i, cats))) : vacio(vacioTxt, clave === "rojo" ? "🎉" : "🫙"));

  return [
    form,
    el("div", { className: "fila-acciones" }, filtro, compartir),
    grupo("rojo", "🔴 Se terminó", g.rojo, "Nada que comprar"),
    grupo("amarillo", "🟡 Queda poco", g.amarillo, "Nada por terminarse"),
    estado.comprarFiltro === "todo" ? grupo("verde", "🟢 Hay en casa", g.verde, "Todavía no cargaron productos") : null,
    estado.comprarFiltro === "comprar" ? el("p", { className: "nota centro" }, "Tocá el circulito para cambiar: 🟢 hay → 🟡 queda poco → 🔴 se terminó.") : null,
  ];
}

function adivinarCategoria(nombre, items) {
  const n = nombre.toLowerCase();
  const parecido = items.find((i) => i.name.toLowerCase().split(" ")[0] === n.split(" ")[0]);
  if (parecido) return parecido.category;
  const reglas = [
    [/shamp|jab[oó]n|dent|cepillo|papel hig|desodor|crema|algod/, "Baño"],
    [/lavandina|detergente|esponja|trapo|lavarr|suaviz|bolsa|limpi|escoba/, "Limpieza"],
    [/tomate|papa|cebolla|lechuga|fruta|banana|manzana|zanahoria|verdura|palta|lim[oó]n/, "Verdulería"],
    [/agua|gaseosa|coca|cerveza|vino|jugo|soda/, "Bebidas"],
    [/perro|gato|alimento balanceado|piedritas/, "Mascotas"],
    [/leche|pan|arroz|fideo|az[uú]car|yerba|caf[eé]|aceite|harina|sal|huevo|queso|manteca|galleta|at[uú]n/, "Almacén"],
  ];
  return reglas.find(([r]) => r.test(n))?.[1] || "Otros";
}

function filaInventario(i, cats) {
  const fila = el("div", { className: `fila inv ${i.status}` },
    boton(el("span", { className: `punto ${i.status}` }), () => cambiarEstadoInv(i), "punto-btn", { ariaLabel: `Cambiar estado de ${i.name}` }),
    el("div", { className: "fila-txt" }, el("strong", {}, i.name), el("small", {}, i.category)),
    i.status !== "verde" ? boton([icono("check", "ico ico-chico"), "Compré"], () => marcarComprado(i), "btn-mini ok") : null,
    botonEditar(() => editarProducto(i, cats), `Editar ${i.name}`));
  return fila;
}

async function editarProducto(i, cats) {
  const d = await pedirDatos({
    titulo: i ? "Editar producto" : "Nuevo producto",
    borrar: Boolean(i),
    campos: [
      { nombre: "name", etiqueta: "Producto", valor: i?.name || "", requerido: true },
      { nombre: "category", etiqueta: "Categoría", valor: i?.category || "Otros", lista: cats },
      { nombre: "status", etiqueta: "Estado", tipo: "chips", opciones: [["verde", "🟢 Hay"], ["amarillo", "🟡 Queda poco"], ["rojo", "🔴 Se terminó"]], valor: i?.status || "rojo" },
    ],
  });
  if (!d) return;
  if (d.borrar) {
    return cambiar("inventory", () => db.borrar("inventory", i.id), {
      mensaje: `${i.name} borrado`,
      deshacer: () => cambiar("inventory", () => db.insertar("inventory", { name: i.name, category: i.category, status: i.status })),
    });
  }
  const fila = { name: d.name.trim(), category: d.category.trim() || "Otros", status: d.status, updated_by: estado.yo.id, updated_at: new Date().toISOString() };
  await cambiar("inventory", () => (i ? db.actualizar("inventory", i.id, fila) : db.insertar("inventory", fila)), { mensaje: "Guardado" });
}

// ---------- COMIDA ----------
function filaComida(fecha, slot, m) {
  const cocinero = m?.cook && m.cook !== "ambos" && m.cook !== "nadie" ? perfil(m.cook) : null;
  const b = el("button", { type: "button", className: `fila comida${m?.title ? "" : " vacia"}` },
    el("span", { className: "comida-slot" }, slot === "almuerzo" ? "☀️" : "🌙"),
    el("span", { className: "fila-txt" },
      el("strong", {}, m?.title || (slot === "almuerzo" ? "¿Qué almorzamos?" : "¿Qué cenamos?")),
      el("small", {}, `${slot === "almuerzo" ? "Almuerzo" : "Cena"}${m?.cook ? ` · ${cocineroTexto(m.cook)}` : ""}`)),
    cocinero ? avatar(cocinero, "chico") : m?.cook === "ambos" ? el("span", { className: "avatar chico neutro" }, "👫") : m?.cook === "nadie" ? el("span", { className: "avatar chico neutro" }, "😎") : null);
  b.addEventListener("click", () => editarComida(fecha, slot, m));
  return b;
}

function opcionesCocinero() {
  return [...D("profiles").map((p) => [p.id, `${p.emoji} ${p.name}`]), ["ambos", "👫 Los dos"], ["nadie", "😎 Nadie (pedimos)"], ["", "Sin definir"]];
}

async function editarComida(fecha, slot, m) {
  const anteriores = [...new Set(D("meals").map((x) => x.title).filter(Boolean))].slice(0, 30);
  const d = await pedirDatos({
    titulo: `${slot === "almuerzo" ? "Almuerzo" : "Cena"} · ${L.cuandoTexto(fecha, hoy())}`,
    borrar: Boolean(m),
    campos: [
      { nombre: "title", etiqueta: "¿Qué comen?", valor: m?.title || "", placeholder: "Ej: Milanesas con puré", lista: [...new Set([...anteriores, ...D("dishes").map((x) => x.name)])] },
      { nombre: "ingredientes", etiqueta: "Ingredientes (opcional, separados por coma)", valor: (platoDe(m)?.ingredients || []).join(", "), placeholder: "Ej: carne, pan rallado, huevo, papas",
        ayudaFn: (v) => { const p = platoPorNombre(v.title); return p && !v.ingredientes ? `Ya lo tenés guardado: ${p.ingredients.join(", ")}` : "Con esto NIDO te dice qué falta comprar."; } },
      { nombre: "cook", etiqueta: "¿Quién cocina?", tipo: "chips", opciones: opcionesCocinero(), valor: m?.cook ?? "" },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("meals", () => db.borrar("meals", m.id), { mensaje: "Borrado" });
  const titulo = d.title.trim();
  const ingredientes = separarIngredientes(d.ingredientes);
  await cambiar("meals", async () => {
    let plato = platoPorNombre(titulo);
    if (titulo && (ingredientes.length || plato)) {
      const lista = ingredientes.length ? ingredientes : plato.ingredients;
      if (!plato) [plato] = await db.insertar("dishes", { name: titulo, ingredients: lista });
      else if (ingredientes.length && ingredientes.join("|") !== plato.ingredients.join("|")) [plato] = await db.actualizar("dishes", plato.id, { ingredients: lista });
    }
    return db.insertar("meals", { date: fecha, slot, title: titulo, cook: d.cook, dish_id: titulo ? plato?.id ?? null : null }, { conflicto: "date,slot" });
  }, { mensaje: "Guardado" });
  if (ingredientes.length) await recargar(["dishes"]);
}

const platoPorNombre = (nombre) => { const n = String(nombre || "").trim().toLowerCase(); return n ? D("dishes").find((x) => x.name.toLowerCase() === n) || null : null; };
const platoDe = (m) => (m?.dish_id ? D("dishes").find((x) => x.id === m.dish_id) : null) || platoPorNombre(m?.title);
export function separarIngredientes(texto) {
  const vistos = new Set();
  return String(texto || "").split(/[,\n;]+/).map((x) => x.trim().replace(/\s+/g, " ")).filter((x) => x && x.length <= 40)
    .map((x) => x.charAt(0).toUpperCase() + x.slice(1)).filter((x) => !vistos.has(x.toLowerCase()) && vistos.add(x.toLowerCase())).slice(0, 40);
}

// Ingredientes del menú (de hoy en adelante, en la semana que se ve) contra lo que hay en casa.
function faltantesDelMenu(sem) {
  const h = hoy();
  const inv = new Map(D("inventory").map((i) => [i.name.trim().toLowerCase(), i]));
  const faltan = [], enLista = [], hay = [];
  const vistos = new Set();
  for (const d of sem) {
    if (d.fecha < h) continue;
    for (const m of [d.almuerzo, d.cena]) {
      for (const ing of platoDe(m)?.ingredients || []) {
        const k = ing.toLowerCase();
        if (vistos.has(k)) continue;
        vistos.add(k);
        const i = inv.get(k);
        if (!i || i.status === "amarillo") faltan.push({ nombre: ing, item: i || null });
        else if (i.status === "rojo") enLista.push(ing);
        else hay.push(ing);
      }
    }
  }
  return { faltan, enLista, hay };
}

async function pasarACompras(faltan) {
  const items = D("inventory");
  const ahora = new Date().toISOString();
  vibrar([10, 40, 10]);
  await cambiar("inventory", () => Promise.all(faltan.map((f) => (f.item
    ? db.actualizar("inventory", f.item.id, { status: "rojo", updated_by: estado.yo.id, updated_at: ahora })
    : db.insertar("inventory", { name: f.nombre, category: adivinarCategoria(f.nombre, items), status: "rojo", updated_by: estado.yo.id, updated_at: ahora })))),
  { mensaje: `✓ ${faltan.length === 1 ? "Pasó 1 cosa" : `Pasaron ${faltan.length} cosas`} a Compras` });
}

function tarjetaFaltantes(sem) {
  const { faltan, enLista, hay } = faltantesDelMenu(sem);
  if (!faltan.length && !enLista.length && !hay.length) return null;
  if (!faltan.length) {
    return el("section", { className: "aviso-menu ok" },
      el("strong", {}, "✓ Tenés todo para el menú"),
      el("p", {}, enLista.length ? `${enLista.length === 1 ? "1 cosa ya está" : `${enLista.length} cosas ya están`} en Compras.` : "No falta nada de lo que anotaron."));
  }
  return el("section", { className: "aviso-menu" },
    el("strong", {}, `Para el menú ${faltan.length === 1 ? "falta 1 cosa" : `faltan ${faltan.length} cosas`}`),
    el("div", { className: "chips-menu" }, ...faltan.map((f) => el("span", {}, f.nombre))),
    boton(faltan.length === 1 ? "Pasarla a Compras" : `Pasar las ${faltan.length} a Compras`, () => pasarACompras(faltan), "btn ancho"),
    enLista.length ? el("small", {}, `${enLista.length === 1 ? "Otra ya está" : `Otras ${enLista.length} ya están`} en Compras.`) : null);
}

async function quienCocinaHoy(cook) {
  const h = hoy();
  const m = D("meals").find((x) => x.date === h && x.slot === "cena");
  vibrar(10);
  await cambiar("meals", () => db.insertar("meals", { date: h, slot: "cena", title: m?.title || "", cook }, { conflicto: "date,slot" }), { mensaje: cocineroTexto(cook) || "Listo" });
}

function vistaComida() {
  const h = hoy();
  const sem = L.menuSemana(D("meals"), estado.semanaComida);
  const ini = sem[0].fecha;
  const fin = sem[6].fecha;
  const esEsta = ini === L.inicioSemana(h);
  const cenaHoy = D("meals").find((x) => x.date === h && x.slot === "cena");

  const cambiarSemana = async (n) => {
    estado.semanaComida = L.sumarDias(estado.semanaComida, n * 7);
    render({ suave: true });
    await recargar(["meals"]);
  };
  const nav = el("div", { className: "nav-semana" },
    boton(icono("izquierda"), () => cambiarSemana(-1), "redondo", { ariaLabel: "Semana anterior" }),
    el("div", { className: "nav-semana-txt" },
      el("strong", {}, esEsta ? "Esta semana" : ini > h ? "Semana que viene" : "Semana pasada"),
      el("small", {}, `${L.fmtFecha(ini, { day: "numeric", month: "short" })} al ${L.fmtFecha(fin, { day: "numeric", month: "short" })}`)),
    boton(icono("derecha"), () => cambiarSemana(1), "redondo", { ariaLabel: "Semana siguiente" }));

  const quien = tarjeta("¿Quién cocina hoy?", { sub: cenaHoy?.title ? `Cena: ${cenaHoy.title}` : "Para la cena" },
    el("div", { className: "chips chips-grandes" }, ...opcionesCocinero().filter(([v]) => v !== "").map(([v, t]) =>
      boton(t, () => quienCocinaHoy(v), `chip${cenaHoy?.cook === v ? " activo" : ""}`))));

  // Quién cocinó más esta semana (para repartir)
  const cuenta = {};
  for (const d of sem) for (const m of [d.almuerzo, d.cena]) if (m?.cook) cuenta[m.cook] = (cuenta[m.cook] || 0) + 1;
  const reparto = D("profiles").filter((p) => cuenta[p.id]).map((p) => `${p.emoji} ${p.name}: ${cuenta[p.id]}`);
  if (cuenta.ambos) reparto.push(`👫 Juntos: ${cuenta.ambos}`);

  const dias = sem.map((d) => el("section", { className: `dia${d.fecha === h ? " hoy" : ""}${d.fecha < h ? " pasado" : ""}` },
    el("header", {}, el("strong", {}, L.DIAS[L.diaSemana(d.fecha) - 1]), el("small", {}, d.fecha === h ? "Hoy" : L.fmtFecha(d.fecha, { day: "numeric", month: "short" }))),
    filaComida(d.fecha, "almuerzo", d.almuerzo),
    filaComida(d.fecha, "cena", d.cena)));

  const vacia = sem.every((d) => !d.almuerzo?.title && !d.cena?.title);
  const copiar = vacia ? boton("Copiar el menú de la semana anterior", async () => {
    const previa = L.menuSemana(D("meals"), L.sumarDias(ini, -7));
    const filas = previa.flatMap((d, i) => [d.almuerzo, d.cena].filter((m) => m?.title).map((m) => ({ date: sem[i].fecha, slot: m.slot, title: m.title, cook: m.cook })));
    if (!filas.length) return toast("La semana anterior también está vacía");
    await cambiar("meals", () => db.insertar("meals", filas, { conflicto: "date,slot" }), { mensaje: "Menú copiado" });
  }, "btn btn-suave ancho") : null;

  return [
    esEsta ? quien : null,
    tarjetaFaltantes(sem),
    nav,
    reparto.length ? el("p", { className: "nota centro" }, `Esta semana cocinaron · ${reparto.join(" · ")}`) : null,
    copiar,
    el("div", { className: "dias" }, ...dias),
  ];
}

// ---------- CASA ----------
function vistaCasa() {
  const h = hoy();
  const faltan = D("inventory").filter((i) => i.status === "rojo").length;
  const tareas = D("tasks").filter((t) => L.estadoTarea(t, h).atrasada).length;
  const pagos = D("bills").filter((b) => ["vencido", "hoy"].includes(L.estadoPago(b, h).clave)).length;
  if (!["comprar", "comida", "tareas", "pagos"].includes(estado.casaTab)) estado.casaTab = "comprar";
  const tabs = el("div", { className: "segmentado casa-tabs" },
    ...[["comprar", "Compras", faltan], ["comida", "Comida", 0], ["tareas", "Tareas", tareas], ["pagos", "Pagos", pagos]].map(([v, t, n]) =>
      boton([t, n ? el("span", { className: "punto-aviso" }, String(n)) : null], () => { estado.casaTab = v; vibrar(6); render({ suave: true }); }, `segmento${estado.casaTab === v ? " activo" : ""}`)));
  const contenido = { comprar: vistaComprar, comida: vistaComida, tareas: casaTareas, pagos: casaPagos }[estado.casaTab]();
  return [tabs, ...contenido];
}

function filaTarea(t) {
  const h = hoy();
  const e = L.estadoTarea(t, h);
  const sub = [L.FRECUENCIAS[t.frequency]];
  if (t.assigned_to) sub.push(t.assigned_to === estado.yo.id ? "Te toca a vos" : `Le toca a ${nombreReal(t.assigned_to)}`);
  if (e.hecha && t.done_by) sub.push(`Hecha por ${nombreDe(t.done_by)}`);
  else if (t.due_date) sub.push(e.atrasada ? `Atrasada (${L.cuandoTexto(t.due_date, h)})` : `Para ${L.cuandoTexto(t.due_date, h).toLowerCase()}`);
  const check = boton(icono("check"), () => marcarTarea(t), `check${e.hecha ? " hecho" : ""}`, { ariaLabel: e.hecha ? "Desmarcar" : "Marcar hecha", ariaPressed: String(e.hecha) });
  return el("div", { className: `fila tarea${e.hecha ? " hecha" : ""}${e.atrasada ? " atrasada" : ""}` },
    check,
    el("span", { className: "fila-emoji" }, t.icon),
    el("div", { className: "fila-txt" }, el("strong", {}, t.title), el("small", {}, sub.join(" · "))),
    botonEditar(() => editarTarea(t), `Editar ${t.title}`));
}

async function marcarTarea(t) {
  const h = hoy();
  const e = L.estadoTarea(t, h);
  const antes = { last_done: t.last_done, done_by: t.done_by };
  const nuevo = e.hecha ? { last_done: null, done_by: null } : { last_done: h, done_by: estado.yo.id };
  alInstante("tasks", t.id, nuevo);
  vibrar(e.hecha ? 6 : [10, 40, 10]);
  await cambiar("tasks", () => db.actualizar("tasks", t.id, nuevo), {
    mensaje: e.hecha ? "" : `✓ ${t.title}`,
    deshacer: e.hecha ? null : () => cambiar("tasks", () => db.actualizar("tasks", t.id, antes)),
  });
}

function casaTareas() {
  const h = hoy();
  const lista = L.ordenarTareas(D("tasks"), h);
  const pendientes = lista.filter((t) => !L.estadoTarea(t, h).hecha);
  const hechas = lista.filter((t) => L.estadoTarea(t, h).hecha);
  return [
    tarjeta("Pendientes", { accion: botonMas("Tarea", () => editarTarea(null)), sub: pendientes.length ? `${pendientes.length} por hacer` : "" },
      pendientes.length ? el("div", { className: "lista" }, ...pendientes.map(filaTarea)) : vacio(D("tasks").length ? "Todo hecho. ¡Casa impecable!" : "Cargá las tareas de la casa: lavar ropa, sacar la basura, limpiar el baño…", "🧹")),
    hechas.length ? tarjeta("Hechas", { sub: "Las que se repiten vuelven a aparecer solas" }, el("div", { className: "lista" }, ...hechas.map(filaTarea))) : null,
  ];
}

async function editarTarea(t) {
  const d = await pedirDatos({
    titulo: t ? "Editar tarea" : "Nueva tarea",
    borrar: Boolean(t),
    campos: [
      { nombre: "title", etiqueta: "Tarea", valor: t?.title || "", placeholder: "Ej: Sacar la basura", requerido: true },
      { nombre: "icon", etiqueta: "Ícono", tipo: "chips", opciones: ICONOS_TAREA.map((e) => [e, e]), valor: t?.icon || "🧹" },
      { nombre: "frequency", etiqueta: "¿Cada cuánto?", tipo: "chips", opciones: Object.entries(L.FRECUENCIAS), valor: t?.frequency || "weekly" },
      { nombre: "due_date", etiqueta: "¿Para cuándo?", tipo: "date", valor: t?.due_date || "", visibleSi: { campo: "frequency", valores: ["once"] } },
      { nombre: "assigned_to", etiqueta: "¿A quién le toca?", tipo: "chips", opciones: [...D("profiles").map((p) => [p.id, `${p.emoji} ${p.name}`]), ["", "Cualquiera"]], valor: t?.assigned_to || "" },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("tasks", () => db.borrar("tasks", t.id), { mensaje: "Tarea borrada" });
  const fila = { title: d.title.trim(), icon: d.icon, frequency: d.frequency, due_date: d.frequency === "once" && d.due_date ? d.due_date : null, assigned_to: d.assigned_to || null };
  await cambiar("tasks", () => (t ? db.actualizar("tasks", t.id, fila) : db.insertar("tasks", fila)), { mensaje: "Tarea guardada" });
}

function filaPago(b) {
  const h = hoy();
  const e = L.estadoPago(b, h);
  return el("div", { className: `fila pago ${e.clave}` },
    el("span", { className: "fila-emoji" }, b.icon),
    el("div", { className: "fila-txt" },
      el("strong", {}, b.title),
      el("small", {}, [b.amount ? L.fmtPlata(b.amount) : null, e.clave === "pagado" && b.paid_by ? `${e.texto} (${nombreDe(b.paid_by)})` : e.texto].filter(Boolean).join(" · ")),
      b.note ? el("details", { className: "nota-oculta" }, el("summary", {}, "📝 Nota"), el("p", {}, b.note)) : null),
    e.clave === "pagado"
      ? boton(icono("check", "ico ico-chico"), () => marcarPago(b), "btn-mini ok activo", { ariaLabel: "Desmarcar pago" })
      : boton("Pagar", () => marcarPago(b), "btn-mini"),
    botonEditar(() => editarPago(b), `Editar ${b.title}`));
}

async function marcarPago(b) {
  const mes = L.mesISO(hoy());
  const pagado = b.paid_month === mes;
  const antes = { paid_month: b.paid_month, paid_by: b.paid_by };
  const nuevo = pagado ? { paid_month: null, paid_by: null } : { paid_month: mes, paid_by: estado.yo.id };
  alInstante("bills", b.id, nuevo);
  vibrar(10);
  // Un pago del mes con monto también cuenta en las cuentas de los dos.
  const conCuenta = async (fn) => { const r = await fn(); if (b.amount > 0) await (pagado ? sacarDeCuentas(b, mes) : sumarACuentas(b, mes)).catch(() => {}); return r; };
  await cambiar("bills", () => conCuenta(() => db.actualizar("bills", b.id, nuevo)), {
    mensaje: pagado ? "" : `✓ ${b.title} pagado`,
    deshacer: pagado ? null : () => cambiar("bills", () => db.actualizar("bills", b.id, antes)),
  });
}

function sumarACuentas(b, mes) {
  return db.insertar("shared_expenses", { concept: b.title, icon: b.icon || "🧾", amount: Number(b.amount), paid_by: estado.yo.id, date: hoy(), bill_id: b.id, bill_month: mes }, { conflicto: "bill_id,bill_month" })
    .then(() => recargar(["shared_expenses"]));
}
function sacarDeCuentas(b, mes) {
  return db.borrar("shared_expenses", { consulta: `bill_id=eq.${b.id}&bill_month=eq.${mes}` }).then(() => recargar(["shared_expenses"]));
}

// Saldo entre los dos: positivo = el otro me debe a mí.
export function saldoCuentas(gastos, yo, mes) {
  let neto = 0, mio = 0, otro = 0;
  for (const g of gastos) {
    const monto = Number(g.amount) || 0;
    const parte = g.kind === "saldo" || g.split === "todo" ? monto : monto / 2;
    neto += g.paid_by === yo ? parte : -parte;
    if (g.kind !== "saldo" && String(g.date).startsWith(mes)) { if (g.paid_by === yo) mio += monto; else otro += monto; }
  }
  return { neto: Math.round(neto * 100) / 100, mio, otro };
}

const ICONOS_GASTO = ["🛒", "🧴", "💡", "🏠", "🍕", "🚗", "🐾", "🎁", "💊", "🧾"];

function tarjetaCuentas() {
  const h = hoy();
  const mes = L.mesISO(h);
  const otro = pareja();
  const s = saldoCuentas(D("shared_expenses"), estado.yo.id, mes);
  const r = Math.round(s.neto);
  const nombreOtro = otro?.name || "Tu pareja";
  const titulo = Math.abs(r) < 1 ? "Están a mano" : r > 0 ? `${nombreOtro} te debe ${L.fmtPlata(r)}` : `Le debés ${L.fmtPlata(-r)} a ${nombreOtro}`;
  const mesNombre = L.deISO(h).toLocaleDateString("es-AR", { month: "long" });
  const hero = el("section", { className: `cuentas-hero${Math.abs(r) < 1 ? " a-mano" : ""}` },
    el("small", {}, "Cuentas de los dos"),
    el("strong", {}, titulo),
    el("div", { className: "cuentas-dos" },
      el("span", {}, el("small", {}, `Vos pusiste en ${mesNombre}`), el("b", {}, L.fmtPlata(s.mio))),
      el("span", {}, el("small", {}, `${nombreOtro} puso`), el("b", {}, L.fmtPlata(s.otro)))));
  const acciones = el("div", { className: "acciones-cuentas" },
    boton([icono("mas", "ico ico-chico"), "Gasto de los dos"], () => editarGastoCompartido(null), "btn"),
    Math.abs(r) >= 1 ? boton("Saldar", () => saldar(r), "btn btn-suave") : null);
  const lista = D("shared_expenses").slice(0, 12);
  const filas = lista.map((g) => {
    const quien = g.paid_by === estado.yo.id ? "Vos" : perfil(g.paid_by)?.name || "—";
    const sub = g.kind === "saldo" ? `${quien} saldó la cuenta` : `${quien} · ${g.bill_id ? "pago del mes" : g.split === "todo" ? "lo debe entero el otro" : "a medias"}`;
    const b = el("button", { type: "button", className: "fila" },
      el("span", { className: "fila-emoji" }, g.kind === "saldo" ? "🤝" : g.icon || "🧾"),
      el("span", { className: "fila-txt" }, el("strong", {}, g.concept), el("small", {}, `${L.cuandoTexto(g.date, h)} · ${sub}`)),
      el("strong", { className: "monto" }, L.fmtPlata(Number(g.amount))));
    b.addEventListener("click", () => editarGastoCompartido(g));
    return b;
  });
  return [hero, acciones, tarjeta("Gastos de la casa", { sub: "Lo de cada uno en Plata sigue siendo privado" },
    filas.length ? el("div", { className: "lista" }, ...filas) : vacio("Anotá el súper, la limpieza o lo que paguen para la casa, y NIDO lleva la cuenta.", "🧾"))];
}

async function editarGastoCompartido(g) {
  const otro = pareja();
  const quienes = [[estado.yo.id, `${miPerfil()?.emoji || "🙂"} Yo`], ...(otro ? [[otro.id, `${otro.emoji} ${otro.name}`]] : [])];
  const d = await pedirDatos({
    titulo: g ? (g.kind === "saldo" ? "Saldo" : "Editar gasto de los dos") : "Gasto de los dos",
    borrar: Boolean(g),
    campos: [
      { nombre: "amount", etiqueta: "¿Cuánto?", tipo: "number", valor: g?.amount ?? "", requerido: true, placeholder: "$" },
      ...(g?.kind === "saldo" ? [] : [
        { nombre: "concept", etiqueta: "¿En qué?", valor: g?.concept || "", requerido: true, placeholder: "Ej: Súper" },
        { nombre: "icon", etiqueta: "Ícono", tipo: "chips", opciones: ICONOS_GASTO.map((e) => [e, e]), valor: g?.icon || "🛒" },
      ]),
      { nombre: "paid_by", etiqueta: "¿Quién pagó?", tipo: "chips", opciones: quienes, valor: g?.paid_by || estado.yo.id },
      ...(g?.kind === "saldo" ? [] : [{ nombre: "split", etiqueta: "¿Cómo se reparte?", tipo: "chips", opciones: [["mitad", "A medias"], ["todo", "Lo debe entero el otro"]], valor: g?.split || "mitad" }]),
      { nombre: "date", etiqueta: "Día", tipo: "date", valor: g?.date || hoy(), requerido: true },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("shared_expenses", () => db.borrar("shared_expenses", g.id), { mensaje: "Borrado" });
  const monto = Number(String(d.amount).replace(",", "."));
  if (!(monto > 0)) return toast("Poné un monto", { tipo: "error" });
  const fila = { amount: Math.round(monto * 100) / 100, paid_by: d.paid_by, date: d.date };
  if (g?.kind !== "saldo") Object.assign(fila, { concept: d.concept.trim().slice(0, 80), icon: d.icon, split: d.split });
  vibrar(10);
  await cambiar("shared_expenses", () => (g ? db.actualizar("shared_expenses", g.id, fila) : db.insertar("shared_expenses", { ...fila, kind: "gasto" })), { mensaje: g ? "Guardado" : `✓ ${fila.concept}: ${L.fmtPlata(fila.amount)}` });
}

async function saldar(neto) {
  const otro = pareja();
  const deudor = neto > 0 ? otro : miPerfil();
  const acreedor = neto > 0 ? miPerfil() : otro;
  const monto = Math.abs(neto);
  const d = await pedirDatos({ titulo: "Saldar la cuenta", texto: `Anota que ${deudor?.name || "uno"} le pagó ${L.fmtPlata(monto)} a ${acreedor?.name || "el otro"}. Las cuentas quedan en cero.`, ok: "Saldar" });
  if (!d) return;
  vibrar([10, 40, 10]);
  await cambiar("shared_expenses", () => db.insertar("shared_expenses", { kind: "saldo", concept: "Saldo", icon: "🤝", amount: monto, paid_by: deudor.id, split: "todo", date: hoy() }), { mensaje: "🤝 Quedaron a mano" });
}

function casaPagos() {
  const h = hoy();
  const lista = L.ordenarPagos(D("bills"), h);
  const falta = L.totalPendiente(D("bills"), h);
  const pagados = lista.filter((b) => L.estadoPago(b, h).clave === "pagado").length;
  const mesNombre = L.deISO(h).toLocaleDateString("es-AR", { month: "long" });
  return [
    ...tarjetaCuentas(),
    D("bills").length ? el("section", { className: "resumen-pagos" },
      el("div", {}, el("small", {}, `Falta pagar en ${mesNombre}`), el("strong", {}, L.fmtPlata(falta))),
      el("div", {}, el("small", {}, "Pagados"), el("strong", {}, `${pagados} de ${lista.length}`))) : null,
    tarjeta("Pagos del mes", { accion: botonMas("Pago", () => editarPago(null)), sub: "Se renuevan solos cada mes" },
      lista.length ? el("div", { className: "lista" }, ...lista.map(filaPago)) : vacio("Cargá los pagos fijos: alquiler, luz, agua, gas, internet…", "🧾")),
  ];
}

async function editarPago(b) {
  const d = await pedirDatos({
    titulo: b ? "Editar pago" : "Nuevo pago mensual",
    borrar: Boolean(b),
    campos: [
      { nombre: "title", etiqueta: "Qué es", valor: b?.title || "", placeholder: "Ej: Alquiler", requerido: true },
      { nombre: "icon", etiqueta: "Ícono", tipo: "chips", opciones: ICONOS_PAGO.map((e) => [e, e]), valor: b?.icon || "💡" },
      { nombre: "amount", etiqueta: "Monto aproximado (opcional)", tipo: "number", valor: b?.amount ?? "", placeholder: "$" },
      { nombre: "due_day", etiqueta: "Día que vence", tipo: "number", valor: b?.due_day ?? 10, requerido: true, min: 1 },
      { nombre: "note", etiqueta: "Nota (opcional, se ve solo al tocarla)", tipo: "textarea", valor: b?.note || "", placeholder: "Ej: se paga por Mercado Pago, alias…" },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("bills", () => db.borrar("bills", b.id), { mensaje: "Pago borrado" });
  const dia = Math.min(31, Math.max(1, Math.round(Number(d.due_day) || 1)));
  const fila = { title: d.title.trim(), icon: d.icon, amount: d.amount === "" ? null : Math.max(0, Number(d.amount) || 0), due_day: dia, note: d.note.trim() };
  await cambiar("bills", () => (b ? db.actualizar("bills", b.id, fila) : db.insertar("bills", fila)), { mensaje: "Pago guardado" });
}

function tarjetaGym(compacta = false, conBoton = true) {
  const h = hoy();
  const nombre = ajustes().gym_name || "Gym";
  const personas = [miPerfil(), pareja()].filter(Boolean);
  if (!personas.length) return null;
  const fuiHoy = D("gym_sessions").some((s) => s.user_id === estado.yo.id && s.date === h);
  const filas = personas.map((p) => {
    const n = L.gymSemana(D("gym_sessions"), p.id, h);
    const objetivo = p.gym_goal || 0;
    const racha = L.rachaGym(D("gym_sessions"), p.id, objetivo, h);
    const puntos = el("span", { className: "puntos-gym" }, ...Array.from({ length: Math.max(objetivo, n) }, (_, i) => el("span", { className: i < n ? "lleno" : "" })));
    return el("div", { className: "fila gym" }, avatar(p, "chico"),
      el("div", { className: "fila-txt" }, el("strong", {}, p.id === estado.yo.id ? "Vos" : p.name),
        el("small", {}, `${n} de ${objetivo} esta semana${racha > 1 ? ` · 🔥 ${racha} semanas seguidas` : ""}`)),
      puntos);
  });
  return tarjeta(compacta ? `🏋️ ${nombre}` : "La semana", { accion: compacta ? boton("Ver", () => irA("gym"), "btn-mini") : null },
    ...filas,
    fuiHoy
      ? el("p", { className: "nota ok" }, "✓ Hoy ya entrenaste. ¡Bien!")
      : conBoton ? boton("💪 Fui hoy", () => registrarGym(h), "btn ancho") : null);
}

async function registrarGym(fecha, hora = null) {
  vibrar([10, 40, 10]);
  const ahora = new Date();
  const h = hora || `${String(ahora.getHours()).padStart(2, "0")}:${String(ahora.getMinutes()).padStart(2, "0")}`;
  await cambiar("gym_sessions", () => db.insertar("gym_sessions", { date: fecha, time: h }), { mensaje: "💪 Entrenamiento registrado" });
}

// ---------- Planes ----------
function filaPlan(p) {
  const h = hoy();
  const b = el("button", { type: "button", className: "fila plan" },
    el("span", { className: "fila-emoji" }, p.icon),
    el("span", { className: "fila-txt" }, el("strong", {}, p.title),
      el("small", {}, `${L.cuandoTexto(p.date, h)}${p.time ? ` · ${L.hora(p.time)}` : ""}`)),
    p.note ? el("span", { className: "pildora suave" }, "📝") : null);
  b.addEventListener("click", () => editarPlan(p));
  return b;
}

async function editarPlan(p) {
  const d = await pedirDatos({
    titulo: p ? "Editar plan" : "Nuevo plan",
    borrar: Boolean(p),
    campos: [
      { nombre: "title", etiqueta: "¿Qué hacemos?", valor: p?.title || "", placeholder: "Ej: Cine, cumple de Juli…", requerido: true },
      { nombre: "icon", etiqueta: "Ícono", tipo: "chips", opciones: ICONOS_PLAN.map((e) => [e, e]), valor: p?.icon || "📌" },
      { nombre: "date", etiqueta: "Día", tipo: "date", valor: p?.date || hoy(), requerido: true },
      { nombre: "time", etiqueta: "Hora (opcional)", tipo: "time", valor: L.hora(p?.time) },
      { nombre: "note", etiqueta: "Nota (opcional)", tipo: "textarea", valor: p?.note || "" },
    ],
  });
  if (!d) return;
  if (d.borrar) return cambiar("plans", () => db.borrar("plans", p.id), { mensaje: "Plan borrado" });
  const fila = { title: d.title.trim(), icon: d.icon, date: d.date, time: d.time || null, note: d.note.trim() };
  await cambiar("plans", () => (p ? db.actualizar("plans", p.id, fila) : db.insertar("plans", fila)), { mensaje: "Plan guardado" });
}

// ---------- NOSOTROS ----------
function vistaNosotros() {
  const h = hoy();
  const yo = miPerfil();
  const otro = pareja();
  const aj = ajustes();
  const dias = L.diasJuntos(aj.couple_since, h);

  const pareja1 = el("section", { className: "tarjeta tarjeta-pareja" },
    el("div", { className: "pareja-avatares" }, avatar(yo, "grande"), el("span", { className: "corazon" }, "❤️"), avatar(otro, "grande")),
    el("h2", {}, `${yo?.name || "Vos"} & ${otro?.name || "…"}`),
    el("p", {}, aj.couple_since ? `Juntos desde ${L.deISO(aj.couple_since).toLocaleDateString("es-AR", { month: "long", year: "numeric" })}` : "¿Desde cuándo están juntos?"),
    dias != null ? el("p", { className: "dias-juntos" }, el("strong", {}, dias.toLocaleString("es-AR")), " días en el nido") : null,
    boton(aj.couple_since ? "Cambiar fecha" : "Poner fecha", () => editarAjuste("couple_since", "¿Desde cuándo están juntos?", "date", aj.couple_since || "2026-05-01"), "btn-mini"));

  // Semana de los dos
  const grilla = el("div", { className: "grilla-semana" },
      el("span", {}), ...[yo, otro].filter(Boolean).map((p) => el("span", { className: "grilla-cab" }, avatar(p, "chico"))),
      ...L.semana(h).flatMap((f) => [
        el("span", { className: `grilla-dia${f === h ? " hoy" : ""}` }, `${L.DIAS_CORTOS[L.diaSemana(f) - 1]} ${Number(f.slice(8))}`),
        ...[yo, otro].filter(Boolean).map((p) => {
          const t = L.turnoDelDia(p.id, f, D("shifts"), D("work_templates"));
          const b = el("button", { type: "button", className: `grilla-turno${t?.off ? " franco" : ""}${!t ? " nada" : ""}${p.id === estado.yo.id ? " mio" : ""}` },
            t ? (t.off ? "Franco" : `${t.inicio}–${t.fin}`) : "—");
          b.addEventListener("click", () => editarDia(p.id, f));
          return b;
        }),
      ]));
  grilla.style.setProperty("--cols", String([yo, otro].filter(Boolean).length || 1));
  const semanaDos = tarjeta("Horarios de la semana", { sub: "Tocá un día tuyo para cambiarlo" }, grilla);

  const plantillas = D("work_templates").filter((p) => p.user_id === estado.yo.id);
  const misHorarios = tarjeta("Mis horarios de trabajo", { accion: botonMas("Horario", () => editarPlantilla(null)), sub: "Para elegirlos con un toque" },
    plantillas.length ? el("div", { className: "lista" }, ...plantillas.map((p) => {
      const b = el("button", { type: "button", className: "fila" },
        el("span", { className: "fila-emoji" }, "💼"),
        el("span", { className: "fila-txt" }, el("strong", {}, p.label || "Horario"),
          el("small", {}, `${L.hora(p.start_time)}–${L.hora(p.end_time)}${p.place ? ` · ${p.place}` : ""} · ${p.weekdays?.length ? p.weekdays.map((d) => L.DIAS_CORTOS[d - 1]).join(", ") : "días variables"}`)),
        icono("lapiz"));
      b.addEventListener("click", () => editarPlantilla(p));
      return b;
    })) : vacio("Cargá tu horario de trabajo (o tus turnos) y NIDO calcula cuándo se ven.", "💼"));

  const perfilCard = tarjeta("Mi perfil", {},
    el("div", { className: "fila" }, avatar(yo),
      el("div", { className: "fila-txt" }, el("strong", {}, yo?.name || "Sin nombre"), el("small", {}, db.usuario?.email || "")),
      botonEditar(editarPerfil, "Editar perfil")));

  const temaActual = leerTema();
  const opciones = tarjeta("Ajustes", {},
    el("div", { className: "ajuste" }, el("span", {}, "Tema"),
      el("div", { className: "segmentado chico" }, ...[["auto", "Auto"], ["claro", "Claro"], ["oscuro", "Oscuro"]].map(([v, t]) =>
        boton(t, () => { guardarTema(v); render({ suave: true }); }, `segmento${temaActual === v ? " activo" : ""}`)))),
    boton(["🏋️ Nombre del gym", el("small", {}, aj.gym_name || "Gym")], () => editarAjuste("gym_name", "Nombre del gym", "text", aj.gym_name || ""), "fila-ajuste"),
    boton(["📲 Instalar en el celular", el("small", {}, "Cómo agregarla a la pantalla de inicio")], ayudaInstalar, "fila-ajuste"),
    boton([icono("salir"), "Cerrar sesión"], async () => {
      if (!confirm("¿Cerrar sesión en este celular?")) return;
      try { localStorage.removeItem(`nido-cache-${estado.yo.id}`); } catch { /* nada */ }
      plataSalir();
      await db.salir();
    }, "fila-ajuste peligro"));

  const proximos = D("plans").filter((p) => !p.done && p.date >= h);
  const planes = tarjeta("Planes", { accion: botonMas("Plan", () => editarPlan(null)) },
    proximos.length ? el("div", { className: "lista" }, ...proximos.slice(0, 8).map(filaPlan)) : vacio("Sin planes. ¿Salimos a algún lado?", "📅"));

  return [pareja1, planes, tarjetaAvisos(), semanaDos, misHorarios, perfilCard, opciones, el("p", { className: "version" }, `NIDO ${VERSION} · ${estado.tiempoReal ? "en vivo" : "actualiza cada 30 s"}`)];
}

const AVISOS_BASE = { gym: true, tarjeta: true, compras: true, pagos: false, toques: true };
const misAvisos = () => ({ ...AVISOS_BASE, ...(D("aviso_ajustes").find((a) => a.user_id === estado.yo.id) || {}) });

function tarjetaAvisos() {
  if (!avisos.soporta()) {
    const txt = avisos.esIOS() && !avisos.instalada()
      ? "En iPhone los avisos llegan con NIDO en la pantalla de inicio: en Safari tocá Compartir, Agregar a inicio, y abrila desde el ícono."
      : "Este navegador no puede recibir avisos. Abrí NIDO desde el ícono de la pantalla de inicio.";
    return tarjeta("Avisos", {}, vacio(txt, "🔔"));
  }
  if (estado.avisoActivo === undefined) {
    estado.avisoActivo = null;
    avisos.suscripcion().then((s) => { estado.avisoActivo = Boolean(s) && avisos.permiso() === "granted"; render({ suave: true }); });
  }
  const aj = misAvisos();
  const activo = estado.avisoActivo === true;
  const interruptor = (clave, titulo, sub) => {
    const input = el("input", { type: "checkbox", className: "interruptor", checked: aj[clave], disabled: !activo, role: "switch", ariaLabel: titulo });
    input.addEventListener("change", () => cambiarAviso(clave, input.checked));
    return el("label", { className: `ajuste-aviso${activo ? "" : " apagado"}` }, el("span", {}, el("strong", {}, titulo), el("small", {}, sub)), input);
  };
  const bloqueado = avisos.permiso() === "denied";
  return tarjeta("Avisos", { sub: activo ? "Prendidos en este celular" : "Cada uno elige los suyos" },
    interruptor("toques", "Toques", "Cuando te manden un Te extraño, un Abrazo…"),
    interruptor("gym", "Día de gym", "A las 9, solo los días que tenés rutina"),
    interruptor("tarjeta", "Vencimiento de tarjeta", "Un día antes y el mismo día. Solo guarda nombre y día"),
    interruptor("compras", "El otro sumó a Compras", "Junta varias cosas en un solo aviso"),
    interruptor("pagos", "Pagos de la casa", "El día que vence la luz, el agua…"),
    el("p", { className: "nota" }, "No avisa entre las 23 y las 8."),
    activo
      ? el("div", { className: "botones-avisos" },
        boton("Probar aviso", probarAviso, "btn btn-suave"),
        boton("Apagar en este celular", async () => { await avisos.apagar(db); estado.avisoActivo = false; render({ suave: true }); toast("Avisos apagados en este celular"); }, "btn-mini"))
      : boton(bloqueado ? "Avisos bloqueados: habilitalos en el celular" : "Activar avisos", activarAvisos, "btn btn-grande ancho"));
}

async function activarAvisos() {
  try {
    await avisos.activar(db);
    estado.avisoActivo = true;
    if (!D("aviso_ajustes").some((a) => a.user_id === estado.yo.id)) await db.insertar("aviso_ajustes", { user_id: estado.yo.id, ...AVISOS_BASE }, { conflicto: "user_id" }).catch(() => {});
    await recargar(["aviso_ajustes"]);
    vibrar([10, 40, 10]);
    toast("🔔 Avisos prendidos");
    probarAviso();
  } catch (err) {
    toast(err.message, { tipo: "error" });
    render({ suave: true });
  }
}

async function probarAviso() {
  try {
    const r = await db.funcion("avisos", { modo: "prueba" });
    toast(r?.enviados ? "Te mandé un aviso de prueba" : "No encontré este celular. Tocá Activar de nuevo.", r?.enviados ? {} : { tipo: "error" });
    if (!r?.enviados) { estado.avisoActivo = false; render({ suave: true }); }
  } catch (err) {
    toast(err.message, { tipo: "error" });
  }
}

async function cambiarAviso(clave, valor) {
  const fila = { ...misAvisos(), [clave]: valor, user_id: estado.yo.id, updated_at: new Date().toISOString() };
  await cambiar("aviso_ajustes", () => db.insertar("aviso_ajustes", fila, { conflicto: "user_id" }), { mensaje: valor ? "Aviso prendido" : "Aviso apagado" });
  if (clave === "tarjeta" && !valor) { firmaTarjetas = null; await db.borrar("aviso_tarjetas", { consulta: `user_id=eq.${estado.yo.id}` }).catch(() => {}); }
}

// Plata está cifrada: para avisar del vencimiento se guarda solo el nombre y el día de cada tarjeta.
let firmaTarjetas = null;
async function avisoTarjetas(tarjetas = []) {
  if (estado.avisoActivo !== true || !misAvisos().tarjeta) return;
  const vistos = new Set();
  const filas = tarjetas.map((t) => ({ user_id: estado.yo.id, nombre: String(t.nombre || "Tarjeta").trim().slice(0, 40) || "Tarjeta", dia: Math.min(31, Math.max(1, Math.round(Number(t.vence)) || 5)) }))
    .filter((f) => !vistos.has(f.nombre.toLowerCase()) && vistos.add(f.nombre.toLowerCase()));
  const firma = JSON.stringify(filas);
  if (firma === firmaTarjetas) return;
  firmaTarjetas = firma;
  try {
    await db.borrar("aviso_tarjetas", { consulta: `user_id=eq.${estado.yo.id}` });
    if (filas.length) await db.insertar("aviso_tarjetas", filas, { conflicto: "user_id,nombre" });
  } catch { firmaTarjetas = null; }
}

async function guardarPerfil(datos) {
  const fila = { id: estado.yo.id, name: datos.name.trim().slice(0, 30), emoji: datos.emoji || "🙂", color: datos.color || "#E2725B", gym_goal: Math.min(7, Math.max(0, Number(datos.gym_goal ?? miPerfil()?.gym_goal ?? 3))), updated_at: new Date().toISOString() };
  await cambiar("profiles", () => (miPerfil() ? db.actualizar("profiles", { consulta: `id=eq.${estado.yo.id}` }, fila) : db.insertar("profiles", fila)));
}

async function editarPerfil() {
  const yo = miPerfil();
  const d = await pedirDatos({
    titulo: "Mi perfil",
    campos: [
      { nombre: "name", etiqueta: "Nombre", valor: yo?.name || "", requerido: true },
      { nombre: "emoji", etiqueta: "Emoji", tipo: "chips", opciones: EMOJIS_PERFIL.map((e) => [e, e]), valor: yo?.emoji || "🙂" },
      { nombre: "color", etiqueta: "Color", tipo: "chips", opciones: COLORES, valor: yo?.color || COLORES[0][0] },
      { nombre: "gym_goal", etiqueta: "Días de gym por semana (objetivo)", tipo: "chips", opciones: [0, 1, 2, 3, 4, 5, 6, 7].map((n) => [n, String(n)]), valor: String(yo?.gym_goal ?? 3) },
    ],
  });
  if (!d) return;
  await guardarPerfil(d);
  toast("Perfil guardado");
}

async function editarAjuste(clave, titulo, tipo, valor) {
  const d = await pedirDatos({ titulo, campos: [{ nombre: "v", etiqueta: titulo, tipo, valor, requerido: tipo === "date" }] });
  if (!d) return;
  await cambiar("settings", () => db.insertar("settings", { key: clave, value: d.v.trim() || null }, { conflicto: "key" }), { mensaje: "Guardado" });
}

function ayudaInstalar() {
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  pedirDatos({
    titulo: "Instalar NIDO",
    texto: ios
      ? "En Safari: tocá el botón Compartir (el cuadrado con la flecha) → «Agregar a inicio» → Agregar. Se abre como una app, sin barras."
      : "En Chrome: tocá los tres puntitos → «Agregar a la pantalla principal» o «Instalar app».",
    ok: "",
    cancelar: "Entendido",
  });
}

// ---------- Tema ----------
function leerTema() {
  try { return localStorage.getItem("nido-tema") || "auto"; } catch { return "auto"; }
}
function guardarTema(v) {
  try { localStorage.setItem("nido-tema", v); } catch { /* nada */ }
  aplicarTema();
}
function aplicarTema() {
  const t = leerTema();
  if (t === "auto") delete document.documentElement.dataset.tema;
  else document.documentElement.dataset.tema = t === "oscuro" ? "oscuro" : "claro";
  colorBarra();
}
function colorBarra() {
  const fondo = getComputedStyle(document.body).getPropertyValue("--fondo").trim() || "#F4F4F6";
  $("#color-tema").setAttribute("content", fondo);
}
matchMedia("(prefers-color-scheme: dark)").addEventListener?.("change", colorBarra);

// ---------- Service worker ----------
function registrarSW() {
  if (!("serviceWorker" in navigator) || location.protocol === "file:") return;
  navigator.serviceWorker.register("sw.js", { updateViaCache: "none" }).catch(() => {});
}

// La app queda abierta en el celular por días: al volver a ella se fija si hay una versión
// nueva publicada y, si la hay, se recarga sola (salvo que haya algo a medio escribir).
let revisandoVersion = false;
async function revisarVersion() {
  if (revisandoVersion || !navigator.onLine || location.protocol === "file:") return;
  revisandoVersion = true;
  try {
    const r = await fetch(`js/config.js?v=${Date.now()}`, { cache: "no-store" });
    const nueva = r.ok ? (await r.text()).match(/VERSION = "([^"]+)"/)?.[1] : null;
    if (!nueva || nueva === VERSION) return;
    navigator.serviceWorker?.getRegistration?.().then((reg) => reg?.update()).catch(() => {});
    if ($("#hoja")?.open) return; // se vuelve a fijar la próxima vez
    toast(`Actualizando NIDO a la ${nueva}…`);
    setTimeout(() => location.reload(), 700);
  } catch { /* sin internet: queda la que está */ } finally {
    revisandoVersion = false;
  }
}

// Lo que necesitan las pantallas de Gym y Plata (módulos aparte).
function ajusteLocal(clave, valor) {
  const k = `nido-${clave}-${estado.yo?.id}`;
  try {
    if (valor === undefined) return localStorage.getItem(k);
    localStorage.setItem(k, valor);
  } catch { return null; }
  return valor;
}
const ctx = {
  get estado() { return estado; }, D, db, L, hoy, el, boton, icono, toast, pedirDatos, elegir, vibrar,
  cambiar, recargar, render, tarjeta, vacio, avatar, pildora, botonMas, botonEditar, miPerfil, pareja, tarjetaGym, registrarGym, ajusteLocal, avisoTarjetas,
};

// Título grande arriba (como One UI) que se achica al bajar.
// Encabezado: se achica cuando la fila del título queda pegada arriba, con margen para que
// no titile justo en el borde.
{
  let compacta = false, pedido = false;
  const mirar = () => {
    pedido = false;
    const y = scrollY;
    const pega = innerHeight * 0.09 + 20; // donde la fila del título queda pegada arriba
    const quiere = compacta ? y > pega - 28 : y > pega - 4;
    if (quiere !== compacta) { compacta = quiere; document.body.classList.toggle("compacta", compacta); }
  };
  addEventListener("scroll", () => { if (!pedido) { pedido = true; requestAnimationFrame(mirar); } }, { passive: true });
}

// Al pasar la medianoche o volver a la app, "hoy" cambia: se repinta cada minuto.
setInterval(() => { if (estado.yo && !document.hidden && !$("#hoja").open) render({ suave: true }); }, 60000);

iniciar();
