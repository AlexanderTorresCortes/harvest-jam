// Modelo explicable de decisión de reabastecimiento (6 pasos de PLAN_DSS.md).
// Funciones puras: reciben productos limpios + parámetros y regresan prioridades,
// cantidades sugeridas, asignación de presupuesto y explicaciones legibles.
import { calcularIndicadoresProducto } from './indicadores.js';

export const PARAMETROS_DEFECTO = Object.freeze({
  version: 'v1',
  ventanaDias: 28,
  colchonDias: 3,
  coberturaObjetivo: 7,
  minDiasVentas: 5,
  factorDemanda: 1,
  extraEntrega: 0,
  presupuesto: null, // null = sin tope
  pesos: {
    urgencia: 0.40,
    demanda: 0.25,
    margen: 0.20,
    brecha: 0.15,
  },
});

const ORDEN_PRIORIDAD = {
  critica: 0,
  alta: 1,
  media: 2,
  baja: 3,
  sobreabastecido: 4,
  insuficientes: 5,
};

const ETIQUETA_PRIORIDAD = {
  critica: 'Crítica (Emergencia)',
  alta: 'Alta · Comprar ya',
  media: 'Media · Esta semana',
  baja: 'Baja · Monitorear',
  sobreabastecido: 'Sobreabastecido · No comprar',
  insuficientes: 'Datos insuficientes',
};

const FRACCIONABLES = new Set(['kilogramo', 'litro']);

const limitar = (v, min = 0, max = 100) => Math.min(Math.max(v, min), max);
const red = (n, dec = 2) => Math.round(n * 10 ** dec) / 10 ** dec;

export function normalizarPesos(pesosEntrada = {}, defecto = PARAMETROS_DEFECTO.pesos) {
  const claves = ['urgencia', 'demanda', 'margen', 'brecha'];
  const crudos = {};
  let suma = 0;
  for (const k of claves) {
    const val = pesosEntrada?.[k];
    const n = val === undefined || val === null || val === '' ? defecto[k] : Math.max(Number(val) || 0, 0);
    crudos[k] = Number.isFinite(n) ? n : defecto[k];
    suma += crudos[k];
  }
  if (suma <= 0) return { ...defecto };
  return Object.fromEntries(claves.map((k) => [k, crudos[k] / suma]));
}

function construirExplicacion(item, params) {
  const {
    descripcion, existencia, unidadMedida, demandaDiaria, diasCobertura,
    diasEntregaEfectivos, margenEntrega, stockMinimo, vidaUtilDias,
    diasConVentas, entregaImputada, prioridad, etiquetaPrioridad, esEmergencia,
    cantidadSugerida, costoEstimado, limitadaPorVidaUtil, enPresupuesto,
  } = item;

  if (prioridad === 'insuficientes') {
    const razon = demandaDiaria <= 0
      ? 'no registra ventas en la ventana analizada'
      : `solo tiene ${diasConVentas} día(s) con ventas (mínimo requerido: ${params.minDiasVentas})`;
    return `${descripcion}: datos insuficientes porque ${razon}. No se emite recomendación automática para evitar compras sin sustento.`;
  }

  const partes = [
    `${descripcion}: ${etiquetaPrioridad}.`,
    `Existencia ${existencia} ${unidadMedida}, demanda estimada ${demandaDiaria.toFixed(2)} ${unidadMedida}/día (${diasConVentas} días con ventas en ventana de ${params.ventanaDias} días) → cobertura de ${diasCobertura.toFixed(1)} días.`,
    `Plazo de entrega ${diasEntregaEfectivos} día(s)${entregaImputada ? ' (imputado por falta de dato del proveedor)' : ''}, margen de entrega ${margenEntrega >= 0 ? '+' : ''}${margenEntrega.toFixed(1)} días.`,
  ];

  if (esEmergencia) {
    partes.push(
      existencia <= 0
        ? 'Regla de emergencia activada: producto agotado con demanda activa.'
        : 'Regla de emergencia activada: el producto se agotará antes de que llegue el proveedor.',
    );
  } else if (prioridad === 'sobreabastecido') {
    partes.push(`Riesgo de merma: la cobertura (${diasCobertura.toFixed(1)} d) supera su vida útil (${vidaUtilDias} d). Se recomienda no comprar y promover su salida.`);
    if (item.liquidacion) {
      partes.push(
        `Sugerencia de liquidación (${item.liquidacion.etiqueta}): bajar de $${item.liquidacion.precioActual.toFixed(2)} a $${item.liquidacion.precioSugerido.toFixed(2)} (costo $${item.liquidacion.precioCosto.toFixed(2)}, sin pérdida) para mover ${item.liquidacion.unidadesEnRiesgo} ${unidadMedida} en riesgo.`,
      );
    }
  } else if (existencia < stockMinimo) {
    partes.push(`Existencia por debajo del stock mínimo configurado (${stockMinimo} ${unidadMedida}).`);
  }

  if (cantidadSugerida > 0) {
    partes.push(
      `Cantidad sugerida: ${cantidadSugerida} ${unidadMedida} (costo estimado $${costoEstimado.toFixed(2)})${limitadaPorVidaUtil ? `, topada por vida útil de ${vidaUtilDias} días para evitar merma` : ''}.`,
    );
    if (!enPresupuesto) {
      partes.push('Advertencia: queda fuera del presupuesto semanal asignado en este escenario.');
    }
  } else if (limitadaPorVidaUtil) {
    partes.push('El tope por vida útil es menor que la cantidad mínima que se puede pedir.');
  } else if (prioridad !== 'sobreabastecido') {
    partes.push('Cobertura suficiente; no requiere compra en este ciclo.');
  }

  partes.push(`Parámetros ${params.version}. Recomendación sujeta a revisión humana.`);
  return partes.join(' ');
}

export function calcularLiquidacionMerma(p) {
  const existencia = Number(p.existencia || 0);
  const vidaUtil = Number(p.vidaUtilDias || 0);
  const cobertura = p.diasCobertura !== null && p.diasCobertura !== undefined ? Number(p.diasCobertura) : null;
  if (existencia <= 0 || vidaUtil <= 0 || cobertura === null || cobertura <= vidaUtil) return null;

  const precioCosto = red(Math.max(Number(p.precioC || 0), 0), 2);
  const precioActual = red(Math.max(Number(p.precioV || 0), 0), 2);
  const utilidad = Math.max(precioActual - precioCosto, 0);
  const ratioExceso = red(cobertura / vidaUtil, 2);
  const excesoDias = red(Math.max(0, cobertura - vidaUtil), 1);

  let nivel = 'suave';
  let etiqueta = 'Promoción suave';
  let factorMargen = 0.6;
  if (ratioExceso > 2.5) {
    nivel = 'remate';
    etiqueta = 'Remate al costo';
    factorMargen = 0;
  } else if (ratioExceso > 1.5) {
    nivel = 'rapida';
    etiqueta = 'Oferta rápida';
    factorMargen = 0.25;
  }

  // Garantía estricta de cero pérdida: el precio sugerido nunca baja del costo de compra.
  const crudo = precioCosto + utilidad * factorMargen;
  const candidato = factorMargen === 0 ? precioCosto : Math.ceil(crudo * 2) / 2;
  const precioSugerido = precioActual > 0
    ? red(Math.max(precioCosto, Math.min(precioActual, candidato)), 2)
    : precioCosto;

  const descuentoPesos = red(Math.max(0, precioActual - precioSugerido), 2);
  const descuentoPct = precioActual > 0 ? red((descuentoPesos / precioActual) * 100, 1) : 0;
  const gananciaUnitaria = red(Math.max(0, precioSugerido - precioCosto), 2);

  const demanda = Number(p.demandaDiaria || 0);
  const vendibleEnVida = demanda * vidaUtil;
  const excedente = Math.max(0, existencia - vendibleEnVida);
  const unidadesEnRiesgo = FRACCIONABLES.has(p.unidadMedida)
    ? red(excedente, 3)
    : Math.ceil(red(excedente, 6));
  const capitalEnRiesgo = red(unidadesEnRiesgo * precioCosto, 2);
  const recuperacionEstimada = red(unidadesEnRiesgo * precioSugerido, 2);

  return {
    nivel,
    etiqueta,
    precioActual,
    precioCosto,
    precioSugerido,
    descuentoPesos,
    descuentoPct,
    gananciaUnitaria,
    unidadesEnRiesgo,
    capitalEnRiesgo,
    recuperacionEstimada,
    excesoDias,
    ratioExceso,
  };
}

export function evaluarReabastecimiento(productos, opciones = {}) {
  const params = {
    ...PARAMETROS_DEFECTO,
    ...opciones,
    pesos: normalizarPesos(opciones.pesos, PARAMETROS_DEFECTO.pesos),
  };

  // Paso 0: calcular indicadores con el factor de demanda y retraso del escenario
  const calculados = productos.map((p) => {
    const ind = calcularIndicadoresProducto({
      existencia: p.existencia,
      unidadesVendidas: p.unidadesVendidas,
      demandaDiaria: p.demandaDiariaBase ?? p.demandaDiaria,
      ventanaDias: p.ventanaDias ?? params.ventanaDias,
      stockMinimo: p.stockMinimo,
      diasEntrega: p.diasEntrega,
      vidaUtilDias: p.vidaUtilDias,
      precioCompra: p.precioC,
      precioVenta: p.precioV,
      diasConVentas: p.diasConVentas,
      minDiasVentas: params.minDiasVentas,
      factorDemanda: params.factorDemanda,
      extraEntrega: params.extraEntrega,
    });
    return { ...p, ...ind };
  });

  // Máximos para normalizar componentes 0–100 de manera transparente
  const maxDemanda = Math.max(0.001, ...calculados.map((p) => p.demandaDiaria));
  const maxMargen = Math.max(1, ...calculados.map((p) => Math.max(p.margenPct, 0)));

  const evaluados = calculados.map((p) => {
    // Paso 1: ¿hay datos suficientes?
    if (!p.datosSuficientes) {
      const base = {
        ...p,
        prioridad: 'insuficientes',
        etiquetaPrioridad: ETIQUETA_PRIORIDAD.insuficientes,
        esEmergencia: false,
        puntaje: null,
        desglose: null,
        cantidadSugerida: 0,
        costoEstimado: 0,
        limitadaPorVidaUtil: false,
        enPresupuesto: true,
      };
      return { ...base, explicacion: construirExplicacion(base, params) };
    }

    // Paso 2 y 3: regla de emergencia + umbrales de clasificación
    let prioridad = 'baja';
    let esEmergencia = false;

    if (p.existencia <= 0 || p.margenEntrega < 0) {
      prioridad = 'critica';
      esEmergencia = true;
    } else if (p.diasCobertura > p.vidaUtilDias) {
      prioridad = 'sobreabastecido';
    } else if (p.diasCobertura <= p.diasEntregaEfectivos || p.existencia < p.stockMinimo) {
      prioridad = 'alta';
    } else if (p.diasCobertura <= p.diasEntregaEfectivos + params.colchonDias) {
      prioridad = 'media';
    } else {
      prioridad = 'baja';
    }

    // Paso 4: puntuación ponderada (0–100)
    const horizonteUrgencia = Math.max(p.diasEntregaEfectivos + params.colchonDias * 2, 7);
    const urgencia = p.margenEntrega <= 0
      ? 100
      : limitar(((horizonteUrgencia - p.diasCobertura) / horizonteUrgencia) * 100);
    const demandaScore = limitar((p.demandaDiaria / maxDemanda) * 100);
    const margenScore = limitar((Math.max(p.margenPct, 0) / maxMargen) * 100);
    const brechaScore = p.stockMinimo > 0
      ? limitar(((p.stockMinimo - p.existencia) / p.stockMinimo) * 100)
      : 0;

    const puntaje = red(
      params.pesos.urgencia * urgencia
      + params.pesos.demanda * demandaScore
      + params.pesos.margen * margenScore
      + params.pesos.brecha * brechaScore,
      2,
    );

    // Paso 5: cantidad sugerida con tope por vida útil (evita merma)
    let cantidadSugerida = 0;
    let limitadaPorVidaUtil = false;
    const prioridadDeCompra = prioridad === 'critica' || prioridad === 'alta' || prioridad === 'media';

    if (prioridadDeCompra) {
      const necesaria = p.demandaDiaria * (p.diasEntregaEfectivos + params.coberturaObjetivo) - p.existencia;
      const topeMerma = p.demandaDiaria * p.vidaUtilDias - p.existencia;
      const paso = FRACCIONABLES.has(p.unidadMedida) ? 0.5 : 1;
      const objetivo = Math.max(0, Math.ceil(necesaria / paso) * paso);
      const maximo = Math.max(0, Math.floor(red(topeMerma / paso, 8)) * paso);
      limitadaPorVidaUtil = objetivo > maximo;
      cantidadSugerida = Math.min(objetivo, maximo);
    }

    const costoEstimado = red(cantidadSugerida * Number(p.precioC || 0), 2);
    const liquidacion = prioridad === 'sobreabastecido' ? calcularLiquidacionMerma(p) : null;

    return {
      ...p,
      prioridad,
      etiquetaPrioridad: prioridadDeCompra && cantidadSugerida === 0
        ? (limitadaPorVidaUtil ? 'Revisar vida útil' : 'Monitorear inventario')
        : ETIQUETA_PRIORIDAD[prioridad],
      esEmergencia,
      puntaje,
      desglose: {
        urgencia: red(urgencia, 1),
        demanda: red(demandaScore, 1),
        margen: red(margenScore, 1),
        brecha: red(brechaScore, 1),
      },
      cantidadSugerida,
      costoEstimado,
      limitadaPorVidaUtil,
      enPresupuesto: true,
      liquidacion,
    };
  });

  // Orden determinista: primero prioridad (Crítica → Alta → Media → Baja → Sobreabastecido → Insuficientes),
  // luego mayor puntaje y desempate por código.
  evaluados.sort((a, b) => (
    ORDEN_PRIORIDAD[a.prioridad] - ORDEN_PRIORIDAD[b.prioridad]
    || (b.puntaje ?? -1) - (a.puntaje ?? -1)
    || a.codigo - b.codigo
  ));

  // Paso 6: asignación de presupuesto semanal (si el usuario definió tope)
  const hayPresupuesto = params.presupuesto !== null && params.presupuesto !== undefined && params.presupuesto !== '';
  const presupuestoNum = hayPresupuesto ? Math.max(Number(params.presupuesto) || 0, 0) : null;
  let restante = presupuestoNum;
  let montoSugerido = 0;
  let montoCubierto = 0;
  let fueraPresupuesto = 0;

  const finales = evaluados.map((item) => {
    let enPresupuesto = true;
    if (item.cantidadSugerida > 0) {
      montoSugerido = red(montoSugerido + item.costoEstimado, 2);
      if (presupuestoNum !== null) {
        if (item.costoEstimado <= restante + 0.001) {
          restante = red(restante - item.costoEstimado, 2);
          montoCubierto = red(montoCubierto + item.costoEstimado, 2);
        } else {
          enPresupuesto = false;
          fueraPresupuesto += 1;
        }
      } else {
        montoCubierto = red(montoCubierto + item.costoEstimado, 2);
      }
    }
    const conPres = { ...item, enPresupuesto };
    return { ...conPres, explicacion: construirExplicacion(conPres, params) };
  });

  const conteos = {
    total: finales.length,
    critica: finales.filter((x) => x.prioridad === 'critica').length,
    alta: finales.filter((x) => x.prioridad === 'alta').length,
    media: finales.filter((x) => x.prioridad === 'media').length,
    baja: finales.filter((x) => x.prioridad === 'baja').length,
    sobreabastecido: finales.filter((x) => x.prioridad === 'sobreabastecido').length,
    insuficientes: finales.filter((x) => x.prioridad === 'insuficientes').length,
  };

  const conCobertura = finales.filter((x) => x.diasCobertura !== null);
  const coberturaPromedio = conCobertura.length
    ? red(conCobertura.reduce((s, x) => s + x.diasCobertura, 0) / conCobertura.length, 1)
    : null;
  const capitalEnRiesgoMerma = red(
    finales.reduce((s, x) => s + (x.liquidacion?.capitalEnRiesgo ?? 0), 0),
    2,
  );
  const recuperacionMerma = red(
    finales.reduce((s, x) => s + (x.liquidacion?.recuperacionEstimada ?? 0), 0),
    2,
  );

  return {
    parametros: params,
    resumen: {
      ...conteos,
      urgentes: conteos.critica + conteos.alta,
      montoSugerido,
      montoCubierto,
      presupuesto: presupuestoNum,
      saldoPresupuesto: presupuestoNum !== null ? red(presupuestoNum - montoCubierto, 2) : null,
      fueraPresupuesto,
      coberturaPromedio,
      capitalEnRiesgoMerma,
      recuperacionMerma,
    },
    recomendaciones: finales,
  };
}
