import { test } from "node:test";
import assert from "node:assert/strict";
import { porCategoria, ultimosMeses, dondeMas, svgAnillo } from "../js/graficos.js";
import { normalizarFinanzas } from "../js/finanzas.js";

const f = normalizarFinanzas({
  sueldo: { monto: 100000, dia: 1 },
  gastos: [
    { id: "a", concepto: "Súper", monto: 30000, tipo: "variable", categoria: "comida", fecha: "2026-12-05" },
    { id: "b", concepto: "Súper", monto: 20000, tipo: "variable", categoria: "comida", fecha: "2026-11-05" },
    { id: "c", concepto: "Movistar: pago", monto: 10000, tipo: "variable", categoria: "servicios", fecha: "2026-12-10" },
  ],
});

test("por categoría suma y ordena", () => {
  const c = porCategoria(f, "2026-12", "2026-12-22");
  assert.deepEqual(c.map((x) => [x.id, x.monto]), [["comida", 30000], ["servicios", 10000]]);
  assert.equal(Math.round(c[0].parte * 100), 75);
});

test("últimos meses y dónde más", () => {
  const m = ultimosMeses(f, "2026-12", "2026-12-22");
  assert.equal(m.length, 6);
  assert.deepEqual(m.slice(-2).map((x) => x.gastos), [20000, 40000]);
  const top = dondeMas(f, "2026-12");
  assert.equal(top[0].nombre, "Súper");
  assert.equal(top[0].monto, 50000);
  assert.equal(top[1].nombre, "Movistar");
});

test("el anillo solo lleva números y colores", () => {
  const svg = svgAnillo([{ parte: 0.5, color: "#111" }, { parte: 0.5, color: "#222" }]);
  assert.ok(svg.startsWith("<svg") && !/<script|on\w+=/i.test(svg));
});
