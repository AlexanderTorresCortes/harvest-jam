import assert from 'node:assert/strict';
import test from 'node:test';
import { compararEscenarios } from '../src/dss/escenarios.js';
import { calcularIndicadoresProducto } from '../src/dss/indicadores.js';
import { evaluarReabastecimiento } from '../src/dss/modelo.js';

const prodEjemploGuia = {
  codigo: 5023,
  descripcion: 'Cebolla',
  categoria: 'verdura',
  unidadMedida: 'kilogramo',
  existencia: 12,
  precioC: 18,
  precioV: 30,
  stockMinimo: 15,
  vidaUtilDias: 21,
  diasEntrega: 5,
  entregaImputada: false,
  proveedorPrincipal: 'Verduras la Guadalupana',
  diasConVentas: 24,
  unidadesVendidas: 112, // 112 / 28 = 4 kg/día
  demandaDiariaBase: 4,
  ventanaDias: 28,
};

test('El redondeo de un pedido fraccionable respeta el tope por vida útil', () => {
  const { recomendaciones: [r] } = evaluarReabastecimiento([{
    ...prodEjemploGuia,
    existencia: 0,
    demandaDiariaBase: 0.6,
    vidaUtilDias: 2,
  }]);
  assert.equal(r.cantidadSugerida, 1);
  assert.equal(r.limitadaPorVidaUtil, true);
});

test('Ejemplo de la guía: 12 u, 4/día, entrega 5 días → cobertura 3.0, margen -2, Crítica', () => {
  const ind = calcularIndicadoresProducto({
    existencia: 12,
    demandaDiaria: 4,
    stockMinimo: 15,
    diasEntrega: 5,
    vidaUtilDias: 21,
    precioCompra: 18,
    precioVenta: 30,
    diasConVentas: 24,
    minDiasVentas: 5,
  });
  assert.equal(ind.diasCobertura, 3);
  assert.equal(ind.margenEntrega, -2);
  assert.equal(ind.brechaMinimo, -3);
  assert.equal(ind.riesgoMerma, false);

  const res = evaluarReabastecimiento([prodEjemploGuia]);
  assert.equal(res.recomendaciones[0].prioridad, 'critica');
  assert.equal(res.recomendaciones[0].esEmergencia, true);
  assert.ok(res.recomendaciones[0].cantidadSugerida > 0);
});

test('Casos límite: demanda 0 sin Infinity, existencia 0 emergencia y datos insuficientes', () => {
  const sinDemanda = {
    ...prodEjemploGuia, codigo: 5030, descripcion: 'Arandano', existencia: 20,
    demandaDiariaBase: 0, unidadesVendidas: 0, diasConVentas: 0,
  };
  const pocosDias = {
    ...prodEjemploGuia, codigo: 5031, descripcion: 'Mango', existencia: 10,
    demandaDiariaBase: 2, unidadesVendidas: 6, diasConVentas: 3,
  };
  const agotado = {
    ...prodEjemploGuia, codigo: 5032, descripcion: 'Fresa', existencia: 0,
    demandaDiariaBase: 3, unidadesVendidas: 84, diasConVentas: 20, diasEntrega: 1, vidaUtilDias: 4,
  };

  const res = evaluarReabastecimiento([sinDemanda, pocosDias, agotado]);
  const porCodigo = new Map(res.recomendaciones.map((r) => [r.codigo, r]));

  assert.equal(porCodigo.get(5030).diasCobertura, null);
  assert.equal(porCodigo.get(5030).prioridad, 'insuficientes');
  assert.equal(porCodigo.get(5031).prioridad, 'insuficientes');
  assert.equal(porCodigo.get(5031).cantidadSugerida, 0);

  // Agotado → emergencia crítica y topada por vida útil de 4 días (4 * 3 = 12 kg máximo)
  assert.equal(porCodigo.get(5032).prioridad, 'critica');
  assert.equal(porCodigo.get(5032).esEmergencia, true);
  assert.equal(porCodigo.get(5032).cantidadSugerida, 12);
  assert.equal(porCodigo.get(5032).limitadaPorVidaUtil, true);
});

test('Presupuesto restringido y sobreabastecido por riesgo de merma', () => {
  const sobre = {
    ...prodEjemploGuia, codigo: 5050, descripcion: 'Cilantro', existencia: 90,
    demandaDiariaBase: 5, diasConVentas: 20, diasEntrega: 1, vidaUtilDias: 3, stockMinimo: 25,
  };
  const res = evaluarReabastecimiento([prodEjemploGuia, sobre], { presupuesto: 100 });
  const porCodigo = new Map(res.recomendaciones.map((r) => [r.codigo, r]));

  // Cobertura 18 días > vida útil 3 días → sobreabastecido, 0 compra
  assert.equal(porCodigo.get(5050).prioridad, 'sobreabastecido');
  assert.equal(porCodigo.get(5050).cantidadSugerida, 0);

  // Con presupuesto de $100 no alcanza el pedido de cebolla → fuera de presupuesto
  assert.equal(porCodigo.get(5023).enPresupuesto, false);
  assert.equal(res.resumen.fueraPresupuesto, 1);
});

test('Escenarios comparan 4 casos y el orden es reproducible', () => {
  const escenarios = compararEscenarios([prodEjemploGuia]);
  assert.equal(escenarios.length, 4);
  assert.deepEqual(escenarios.map((e) => e.id), ['base', 'demanda_alta', 'demanda_baja', 'retraso_proveedor']);

  const r1 = evaluarReabastecimiento([prodEjemploGuia]);
  const r2 = evaluarReabastecimiento([prodEjemploGuia]);
  assert.deepEqual(r1.recomendaciones, r2.recomendaciones);
});

test('Una alerta por stock bajo el mínimo explica cuándo la cobertura ya alcanza', () => {
  const { recomendaciones: [chayote] } = evaluarReabastecimiento([{
    ...prodEjemploGuia,
    descripcion: 'Chayote sin espina',
    existencia: 12.5,
    demandaDiariaBase: 1.15,
    diasEntrega: 2,
    stockMinimo: 16,
    vidaUtilDias: 12,
  }]);

  assert.equal(chayote.prioridad, 'alta');
  assert.equal(chayote.cantidadSugerida, 0);
  assert.equal(chayote.etiquetaPrioridad, 'Monitorear inventario');
  assert.match(chayote.explicacion, /no requiere compra/);
});

test('Liquidación por merma sugiere rebaja progresiva y jamás por debajo del costo', () => {
  // Suave: cobertura 12 d vs vida 10 d (ratio 1.2) → conserva 60% del margen
  const suave = {
    ...prodEjemploGuia, codigo: 5060, descripcion: 'Pera', existencia: 60,
    demandaDiariaBase: 5, vidaUtilDias: 10, precioC: 20, precioV: 30,
  };
  // Rápida: cobertura 20 d vs vida 10 d (ratio 2.0) → conserva 25% del margen
  const rapida = {
    ...prodEjemploGuia, codigo: 5061, descripcion: 'Durazno', existencia: 100,
    demandaDiariaBase: 5, vidaUtilDias: 10, precioC: 20, precioV: 30,
  };
  // Remate: cobertura 35 d vs vida 10 d (ratio 3.5) → remate exactamente al costo ($20)
  const remate = {
    ...prodEjemploGuia, codigo: 5062, descripcion: 'Cilantro', existencia: 175,
    demandaDiariaBase: 5, vidaUtilDias: 10, precioC: 20, precioV: 30,
  };

  const res = evaluarReabastecimiento([suave, rapida, remate]);
  const mapa = new Map(res.recomendaciones.map((r) => [r.codigo, r.liquidacion]));

  assert.equal(mapa.get(5060).nivel, 'suave');
  assert.equal(mapa.get(5060).precioSugerido, 26); // 20 + 10*0.6 = 26
  assert.ok(mapa.get(5060).precioSugerido >= 20);

  assert.equal(mapa.get(5061).nivel, 'rapida');
  assert.equal(mapa.get(5061).precioSugerido, 22.5); // 20 + 10*0.25 = 22.5
  assert.ok(mapa.get(5061).precioSugerido >= 20);

  assert.equal(mapa.get(5062).nivel, 'remate');
  assert.equal(mapa.get(5062).precioSugerido, 20); // exactamente al costo: cero pérdida
  assert.equal(mapa.get(5062).gananciaUnitaria, 0);
  assert.equal(mapa.get(5062).unidadesEnRiesgo, 125); // 175 - 5*10
  assert.equal(mapa.get(5062).capitalEnRiesgo, 2500);
  assert.equal(mapa.get(5062).recuperacionEstimada, 2500);
  assert.ok(res.resumen.capitalEnRiesgoMerma > 0);

  const { recomendaciones: [manojos] } = evaluarReabastecimiento([{
    ...remate,
    unidadMedida: 'manojo',
    demandaDiariaBase: 5.05,
  }]);
  assert.equal(manojos.liquidacion.unidadesEnRiesgo, 125);
});

test('Cambiar los 4 criterios (pesos) normaliza a 100 % y modifica puntaje y orden dentro de la misma prioridad', () => {
  const altoMargen = {
    ...prodEjemploGuia,
    codigo: 5070,
    descripcion: 'Mango ataulfo',
    existencia: 8,
    stockMinimo: 10,
    demandaDiariaBase: 2,
    diasEntrega: 2, // cobertura 4d -> alta (<= 2 o < 10)
    precioC: 10,
    precioV: 50, // margen 80%
  };
  const altaDemanda = {
    ...prodEjemploGuia,
    codigo: 5071,
    descripcion: 'Jitomate',
    existencia: 8,
    stockMinimo: 10,
    demandaDiariaBase: 6,
    diasEntrega: 2, // cobertura 1.33d -> critica (margenEntrega -0.67); usemos diasEntrega 1 -> cobertura 1.33d -> alta (<10)
    precioC: 25,
    precioV: 30, // margen 16.7%
  };
  altaDemanda.diasEntrega = 1;

  // Priorizando demanda (80% demanda, 5% margen) gana Jitomate
  const porDemanda = evaluarReabastecimiento([altoMargen, altaDemanda], {
    pesos: { urgencia: 10, demanda: 80, margen: 5, brecha: 5 },
  });
  assert.equal(porDemanda.recomendaciones[0].codigo, 5071);
  const sumaPesos = Object.values(porDemanda.parametros.pesos).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(sumaPesos - 1) < 0.001);

  // Priorizando margen (5% demanda, 80% margen) gana Mango ataulfo
  const porMargen = evaluarReabastecimiento([altoMargen, altaDemanda], {
    pesos: { urgencia: 10, demanda: 5, margen: 80, brecha: 5 },
  });
  assert.equal(porMargen.recomendaciones[0].codigo, 5070);
  assert.notEqual(porDemanda.recomendaciones[0].puntaje, porMargen.recomendaciones[0].puntaje);
});
