import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { aplicarBandeja, confirmarLlegado, descartarLlegado, marcarVencimiento, limpiarVencimientos, marcarPaso, porVencerOrdenado } from "../js/bandeja.js";
import { normalizarFinanzas, finanzasVacias, proyeccion } from "../js/finanzas.js";

const plan = JSON.parse(readFileSync(new URL("./plan-ejemplo.json", import.meta.url)));
const vacia = () => ({ entradas: [], config: {}, finanzas: finanzasVacias() });

test("el plan carga sueldo, tarjeta, préstamos, fijos, por vencer y pasos una sola vez", () => {
  const filas = [{ id: "1", tipo: "plan", ref: "plan-pagos-2026-12", datos: plan }];
  const { datos } = aplicarBandeja(vacia(), filas);
  const otra = aplicarBandeja(datos, filas).datos; // aplicar dos veces no duplica
  const f = normalizarFinanzas(otra.finanzas);
  assert.equal(f.sueldo.monto, 500000);
  assert.equal(f.tarjetas.length, 1);
  assert.equal(f.gastos.length, 3);
  assert.equal(otra.porVencer.length, 2);
  assert.equal(otra.plan.pasos.length, 5);
  assert.equal(otra.plan.alCobrar.length, 6);
  const enero = proyeccion(f, "2027-01", 1)[0];
  assert.equal(enero.prestamos, 10000 + 50000);
  assert.equal(enero.fijos, 15000);
  const julio = proyeccion(f, "2027-07", 1)[0];
  assert.equal(julio.prestamos, 0); // el préstamo terminó en junio
});

test("gastos de mails: se suman a la tarjeta o como gasto suelto, sin repetirse", () => {
  const base = aplicarBandeja(vacia(), [{ id: "1", tipo: "plan", ref: "plan", datos: plan }]).datos;
  const filas = [
    { id: "2", tipo: "gasto", ref: "mail:a", datos: { empresa: "Tarjeta A", concepto: "Compra con tarjeta: YPF", clase: "Compra", monto: 20000, moneda: "ARS", fecha: "2026-12-22" } },
    { id: "3", tipo: "gasto", ref: "mail:b", datos: { empresa: "PedidosYa", concepto: "Pago por Mercado Pago", clase: "Pago", monto: 8500.5, moneda: "ARS", fecha: "2026-12-21" } },
    { id: "4", tipo: "gasto", ref: "mail:c", datos: { empresa: "Google Play", concepto: "YouTube Premium", clase: "Compra", monto: 2.99, moneda: "USD", fecha: "2026-12-20" } },
    { id: "5", tipo: "factura", ref: "mail:d", datos: { empresa: "Movistar", concepto: "Factura móvil 50GB", monto: 61000, moneda: "ARS", vence: "2027-02-04" } },
  ];
  let { datos, nuevos } = aplicarBandeja(base, filas);
  assert.equal(nuevos, 4);
  assert.equal(aplicarBandeja(datos, filas).nuevos, 0);
  assert.equal(datos.llegados.length, 3);
  const [nx, py, gp] = datos.llegados;
  datos = confirmarLlegado(datos, nx.id, "2026-12-22");
  datos = confirmarLlegado(datos, py.id, "2026-12-22");
  datos = descartarLlegado(datos, gp.id);
  assert.equal(datos.llegados.length, 0);
  const f = normalizarFinanzas(datos.finanzas);
  assert.equal(f.compras.length, 1);
  assert.equal(f.compras[0].concepto, "YPF");
  assert.equal(f.compras[0].categoria, "transporte");
  const suelto = f.gastos.find((g) => g.tipo === "variable");
  assert.equal(suelto.concepto, "PedidosYa");
  assert.equal(suelto.categoria, "comida");
  // Ya confirmado o descartado: si vuelve a llegar, no aparece de nuevo.
  assert.equal(aplicarBandeja(datos, filas).nuevos, 0);
  // La factura de Movistar 50GB actualizó el fijo de febrero.
  assert.equal(f.gastos.find((g) => g.concepto === "Movistar 50GB").montosMes["2027-02"], 61000);
});

test("por vencer: ordenado, se marca pagada y se limpia a los 40 días", () => {
  let d = aplicarBandeja(vacia(), [{ id: "1", tipo: "plan", ref: "plan", datos: plan }]).datos;
  const [primera] = porVencerOrdenado(d);
  assert.equal(primera.empresa, "Tarjeta A");
  d = marcarVencimiento(d, primera.id, true, "2026-12-27");
  assert.equal(porVencerOrdenado(d).length, 1);
  assert.equal(limpiarVencimientos(d, "2027-01-10").cambio, false);
  assert.equal(limpiarVencimientos(d, "2027-02-10").datos.porVencer.length, 1);
  const paso = d.plan.pasos[0];
  d = marcarPaso(d, paso.id, true);
  assert.equal(d.plan.pasos[0].hecho, true);
});

test("los datos de Todo en uno no se pierden al aplicar la bandeja", () => {
  const datos = { entradas: [{ id: "x" }], config: { cotizacion: { tasas: { USD: 1000 } } }, finanzas: { ...finanzasVacias(), gastos: [{ id: "g", concepto: "Luz", monto: 1, tipo: "fijo", fecha: "2026-01-01" }] } };
  const r = aplicarBandeja(datos, [{ id: "1", tipo: "gasto", ref: "mail:z", datos: { empresa: "X", monto: 10, fecha: "2026-12-01" } }]).datos;
  assert.deepEqual(r.entradas, datos.entradas);
  assert.deepEqual(r.config, datos.config);
  assert.equal(r.finanzas.gastos[0].concepto, "Luz");
});
