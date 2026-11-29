// /api/dss — Módulo de apoyo a decisiones (indicadores, prioridades y escenarios).
import { Router } from 'express';
import * as dssDao from '../dao/dss.js';
import { compararEscenarios } from '../dss/escenarios.js';
import { DEFINICION_INDICADORES } from '../dss/indicadores.js';
import { evaluarReabastecimiento, normalizarPesos, PARAMETROS_DEFECTO } from '../dss/modelo.js';
import { requiere, ruta } from '../middleware.js';
import { PERMISOS as P } from '../permisos.js';

const router = Router();

function leerOpcionesEscenario(origen, paramsBd) {
  const base = paramsBd ?? PARAMETROS_DEFECTO;
  const numAcotado = (valor, defecto, min, max) => {
    if (valor === undefined || valor === null || valor === '') return defecto;
    const n = Number(valor);
    if (!Number.isFinite(n)) return defecto;
    return Math.min(Math.max(n, min), max);
  };
  const presRaw = origen.presupuesto;
  const presupuesto = presRaw === undefined || presRaw === null || presRaw === ''
    ? null
    : Math.round(numAcotado(presRaw, 0, 0, 9_999_999_999.99) * 100) / 100;

  const hayPesos = ['pesoUrgencia', 'pesoDemanda', 'pesoMargen', 'pesoBrecha']
    .some((c) => origen[c] !== undefined && origen[c] !== null && origen[c] !== '');
  let pesos = base.pesos;
  if (hayPesos) {
    const raw = {
      urgencia: origen.pesoUrgencia,
      demanda: origen.pesoDemanda,
      margen: origen.pesoMargen,
      brecha: origen.pesoBrecha,
    };
    const algunoMayorAUno = Object.values(raw).some(
      (v) => v !== undefined && v !== null && v !== '' && Number(v) > 1,
    );
    const escala = algunoMayorAUno ? 100 : 1;
    const pesosAcotados = Object.fromEntries(Object.entries(raw).map(([clave, valor]) => [
      clave,
      numAcotado(valor, base.pesos[clave] * escala, 0, escala),
    ]));
    pesos = normalizarPesos(pesosAcotados, base.pesos);
  }

  return {
    ...base,
    factorDemanda: numAcotado(origen.factorDemanda, 1, 0.2, 3),
    extraEntrega: Math.round(numAcotado(origen.extraEntrega, 0, 0, 15)),
    colchonDias: Math.round(numAcotado(origen.colchonDias, base.colchonDias, 0, 14)),
    coberturaObjetivo: Math.round(numAcotado(origen.coberturaObjetivo, base.coberturaObjetivo, 1, 30)),
    minDiasVentas: Math.round(numAcotado(origen.minDiasVentas, base.minDiasVentas, 1, 28)),
    presupuesto,
    pesos,
  };
}

router.get('/analisis', requiere(P.VER_DSS), ruta(async (req, res) => {
  const [productos, paramsBd, corridasEtl, corridasDss, lotesParaRevisar] = await Promise.all([
    dssDao.leerResumenProductos(req.consultar),
    dssDao.leerParametrosDss(req.consultar),
    dssDao.listarCorridasEtl(req.consultar, 1, { soloCargasValidas: true }),
    dssDao.listarCorridasDss(req.consultar, 8),
    dssDao.listarLotesParaRevisar(req.consultar),
  ]);

  const opciones = leerOpcionesEscenario(req.query, paramsBd);
  const evaluacion = evaluarReabastecimiento(productos, opciones);
  const escenarios = compararEscenarios(productos, {
    ...opciones,
    factorDemanda: 1,
    extraEntrega: 0,
  });

  const ultimaCompleta = corridasEtl[0] ?? null;

  res.json({
    etlListo: productos.length > 0,
    fechaCorte: productos[0]?.fechaCorte ?? ultimaCompleta?.fechaCorte ?? null,
    ultimaCorridaEtl: ultimaCompleta,
    pesosBase: normalizarPesos(paramsBd?.pesos),
    definicionIndicadores: DEFINICION_INDICADORES,
    evaluacion,
    escenarios,
    corridasGuardadas: corridasDss,
    lotesParaRevisar,
  });
}));

router.post('/guardar-corrida', requiere(P.EJECUTAR_DSS), ruta(async (req, res) => {
  const [productos, paramsBd] = await Promise.all([
    dssDao.leerResumenProductos(req.consultar),
    dssDao.leerParametrosDss(req.consultar),
  ]);

  const opciones = leerOpcionesEscenario(req.body ?? {}, paramsBd);
  const escenario = String(req.body?.escenario ?? 'Escenario personalizado').slice(0, 60);
  const evaluacion = evaluarReabastecimiento(productos, opciones);
  const fechaCorte = productos[0]?.fechaCorte ?? null;

  const guardada = await req.transaccion((q) => dssDao.guardarCorridaDss(q, {
    ejecutadoPor: req.sesion.empleado?.nombre ?? req.sesion.usuario,
    escenario,
    evaluacion,
    fechaCorte,
  }));

  res.status(201).json({ ...guardada, escenario, resumen: evaluacion.resumen });
}));

router.get('/corridas/:id', requiere(P.VER_DSS), ruta(async (req, res) => {
  const id = Number(req.params.id);
  if (!Number.isInteger(id) || id <= 0) {
    return res.status(400).json({ error: 'Identificador de foto inválido.' });
  }
  const corrida = await dssDao.obtenerCorridaDss(req.consultar, id);
  if (!corrida) {
    return res.status(404).json({ error: 'No se encontró la foto de decisión solicitada.' });
  }
  return res.json(corrida);
}));

export default router;
