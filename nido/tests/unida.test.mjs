import { test } from "node:test";
import assert from "node:assert/strict";
import { diaQueToca, ultimaCarga, resumenSets, consejoCarga, totalDelDia, discos, estadoGlucosa, estadisticaPeso, ajustesDe, serieDeEjercicio } from "../js/gym.js";
import { elegirFila, conMovimiento, sinMovimiento, nuevoMovimiento, movimientosDelMes } from "../js/plata.js";
import { crearLlave, cifrar, abrir, abrirConLlave } from "../js/seguridad.js";
import { normalizarFinanzas } from "../js/finanzas.js";
import { fusionar3 } from "../../resumen/sync.js";

const rutinas = [{ day_key: "pa", weekday: 1, label: "Pierna A", exercises: [] }, { day_key: "ta", weekday: 2, label: "Torso A", exercises: [] }, { day_key: "pb", weekday: 4, label: "Pierna B", exercises: [] }];

test("gym: rutina que toca", () => {
  assert.equal(diaQueToca(rutinas, "2026-12-21").rutina.day_key, "pa"); // lunes
  assert.equal(diaQueToca(rutinas, "2026-12-21").hoy, true);
  const mie = diaQueToca(rutinas, "2026-12-23");
  assert.equal(mie.rutina.day_key, "pb");
  assert.equal(mie.hoy, false);
  assert.equal(diaQueToca([], "2026-12-23"), null);
});

test("gym: última carga y consejo", () => {
  const sesiones = [{ id: 1, date: "2026-10-19" }, { id: 2, date: "2026-12-22" }];
  const series = [{ session_id: 1, user_id: "u", exercise_key: "hack", sets: [{ w: 10, r: 8 }, { w: 10, r: 8 }, { w: 10, r: 8 }] }];
  const u = ultimaCarga(series, sesiones, "u", "hack", 2);
  assert.equal(u.fecha, "2026-10-19");
  assert.equal(resumenSets("discos", u.sets), "10 kg x lado · 8-8-8");
  assert.equal(consejoCarga({ type: "discos", sets: 3, reps: "6-8" }, u), "Subí la carga");
  assert.equal(consejoCarga({ type: "discos", sets: 3, reps: "8-10" }, u), "");
  assert.deepEqual(ultimaCarga([], sesiones, "u", "x", null, { w0: 16 }).sets, [{ w: 16 }]);
  assert.equal(ultimaCarga([], sesiones, "u", "x"), null);
});

test("gym: totales del día", () => {
  const logs = [{ user_id: "u", date: "2026-12-22", kind: "agua", value: 0.25 }, { user_id: "u", date: "2026-12-22", kind: "agua", value: "0.5" }, { user_id: "o", date: "2026-12-22", kind: "agua", value: 3 }];
  assert.equal(totalDelDia(logs, "u", "2026-12-22", "agua"), 0.75);
  assert.equal(totalDelDia(logs, "u", "2026-12-22", "peso"), null);
});

test("plata: abre una bóveda de Todo en uno, agrega un gasto y Todo en uno lo ve igual", async () => {
  const tarjeta = { id: "t1", nombre: "Visa", limite: 500000, cierre: 25, vence: 5, color: "lavanda" };
  const original = {
    entradas: [{ id: "e1", texto: "algo" }],
    config: { tema: "oscuro", otraCosa: [1, 2] },
    finanzas: { sueldo: { monto: 900000, dia: 1 }, ingresos: [], gastos: [{ id: "g1", concepto: "Alquiler", monto: 300000, tipo: "fijo", fecha: "2026-11-01", dia: 10, campoRaro: "se mantiene" }], tarjetas: [tarjeta], compras: [], pagosTarjeta: {} },
  };
  const llave = await crearLlave("clave-segura-1");
  const boveda = await cifrar(llave, original);
  const fila = elegirFila([{ perfil: "otro", datos: boveda }, { perfil: "finanzas", datos: boveda }]);
  assert.equal(fila.perfil, "finanzas");

  const abierta = await abrir("clave-segura-1", fila.datos);
  await assert.rejects(() => abrir("mal", fila.datos));

  const compra = nuevoMovimiento({ concepto: "Zapatillas", monto: 120000, medio: "t1", cuotas: "6", categoria: "ropa", fecha: "2026-12-22" });
  const gasto = nuevoMovimiento({ concepto: "Súper", monto: "15500.5", medio: "efectivo", categoria: "comida", fecha: "2026-12-22" });
  let nuevos = conMovimiento(conMovimiento(abierta.datos, compra), gasto);
  // No se tocó nada más
  assert.deepEqual(nuevos.entradas, original.entradas);
  assert.deepEqual(nuevos.config, original.config);
  assert.equal(nuevos.finanzas.gastos[0].campoRaro, "se mantiene");
  assert.deepEqual(abierta.datos, original, "la copia original no cambia");

  // Se vuelve a cifrar con la misma llave (misma sal) y abre con la llave recordada.
  const reCifrada = await cifrar(abierta.llave, nuevos);
  assert.equal(reCifrada.sal, boveda.sal);
  const reAbierta = await abrirConLlave(abierta.llave, reCifrada);
  assert.deepEqual(reAbierta.datos, nuevos);
  // Y con la contraseña, como hace Todo en uno.
  assert.deepEqual((await abrir("clave-segura-1", reCifrada)).datos, nuevos);

  // Todo en uno los normaliza sin perderlos
  const f = normalizarFinanzas(nuevos.finanzas);
  assert.equal(f.compras.length, 1);
  assert.equal(f.compras[0].cuotas, 6);
  assert.equal(f.gastos.length, 2);
  assert.equal(movimientosDelMes(f, "2026-12").length, 2);

  // Mezcla de Todo en uno: el celular sin cambios toma lo nuevo de la nube
  assert.deepEqual(fusionar3(original, original, nuevos), nuevos);
  // Si el celular agregó otra cosa a la vez, quedan las dos
  const otroCelu = structuredClone(original);
  otroCelu.finanzas.gastos.push({ id: "g9", concepto: "Nafta", monto: 20000, tipo: "variable", fecha: "2026-12-22" });
  const mezcla = fusionar3(original, otroCelu, nuevos);
  assert.ok(mezcla.finanzas.gastos.some((g) => g.id === "g9"));
  assert.ok(mezcla.finanzas.gastos.some((g) => g.id === gasto.id));
  assert.ok(mezcla.finanzas.compras.some((c) => c.id === compra.id));

  // Borrar un movimiento
  nuevos = sinMovimiento(nuevos, compra.id);
  assert.equal(nuevos.finanzas.compras.length, 0);
  assert.equal(nuevos.finanzas.gastos.length, 2);
});

test("gym: discos, glucosa, peso y ajustes", () => {
  assert.deepEqual(discos(32.5).discos, [25, 5, 2.5]);
  const R = { lo: 80, hi: 130, post: 180, low: 70 };
  assert.equal(estadoGlucosa(65, "ayunas", R).texto, "Baja");
  assert.equal(estadoGlucosa(100, "ayunas", R).texto, "En rango");
  assert.equal(estadoGlucosa(85, "pre", R).texto, "Comé antes");
  assert.equal(estadoGlucosa(200, "despues", R).texto, "Alta");
  const pts = [{ x: "2026-12-10", y: 92 }, { x: "2026-12-12", y: 91.6 }, { x: "2026-12-18", y: 91 }, { x: "2026-12-20", y: 90.6 }];
  const st = estadisticaPeso(pts, "2026-12-22");
  assert.equal(st.ultimo.y, 90.6);
  assert.equal(Math.round(st.promedio * 10) / 10, 90.8);
  assert.ok(st.cambio < 0);
  const aj = ajustesDe([{ user_id: "u", data: { orden: ["glucosa"], glucose: { on: true } } }], "u");
  assert.deepEqual(aj.orden, ["glucosa", "metas", "cuerpo", "suplementos"]);
  assert.equal(aj.glucose.hi, 130);
  assert.deepEqual(serieDeEjercicio([{ user_id: "u", exercise_key: "a", session_id: 1, sets: [{ w: 10, r: 8 }, { w: 12, r: 6 }] }], [{ id: 1, date: "2026-12-01" }], "u", "a", "maquina"), [{ x: "2026-12-01", y: 12 }]);
});
