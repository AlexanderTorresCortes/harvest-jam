import assert from 'node:assert/strict';
import test from 'node:test';
import pg from 'pg';
import * as compras from '../src/dao/compras.js';
import { leerResumenProductos } from '../src/dao/dss.js';
import { evaluarReabastecimiento } from '../src/dss/modelo.js';

test('Decisiones recalcula una compra parcial, una suficiente y su eliminación sin correr ETL', {
  skip: process.env.HARVEST_TEST_DSS !== '1',
}, async (t) => {
  const cliente = new pg.Client({
    host: '127.0.0.1',
    port: 55433,
    database: 'harvest_jam_demo',
    options: '-c search_path=fruteria,public',
  });
  await cliente.connect();
  t.after(async () => {
    try {
      await cliente.query('rollback');
    } finally {
      await cliente.end();
    }
  });
  const q = async (sql, params) => (await cliente.query(sql, params)).rows;
  const codigo = 5000;
  await q('begin');
  await q('update producto set existencia = 0 where codigo = $1', [codigo]);
  const [origen] = await q(
    'select (select min(id_p) from proveedor) as proveedor, (select min(id_e) from empleado) as empleado',
  );
  const evaluar = async () => {
    const resultado = evaluarReabastecimiento(await leerResumenProductos(q));
    return resultado.recomendaciones.find((p) => p.codigo === codigo);
  };
  const registrar = (cantidad) => compras.crear(q, {
    idProveedor: origen.proveedor,
    idEmpleado: origen.empleado,
    lote: null,
    renglones: [{ codigo, cantidad, precioUnitario: null }],
  });

  const inicial = await evaluar();
  assert.equal(inicial.existencia, 0);
  assert.ok(inicial.cantidadSugerida > 1);

  await registrar(1);
  const parcial = await evaluar();
  assert.equal(parcial.existencia, 1);
  assert.ok(parcial.cantidadSugerida > 0 && parcial.cantidadSugerida < inicial.cantidadSugerida);

  const compraSuficiente = await registrar(Math.ceil(Math.max(inicial.cantidadSugerida, inicial.stockMinimo)));
  const surtido = await evaluar();
  assert.ok(surtido.existencia > parcial.existencia);
  assert.equal(surtido.cantidadSugerida, 0);

  assert.equal(await compras.eliminar(q, compraSuficiente), true);
  const revertido = await evaluar();
  assert.equal(revertido.existencia, 1);
  assert.equal(revertido.cantidadSugerida, parcial.cantidadSugerida);
});
