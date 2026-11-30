// Módulo de Apoyo a Decisiones (DSS): Priorización de reabastecimiento y escenarios.
import { useEffect, useMemo, useState } from 'react';
import {
  LuArrowUpRight, LuBookmarkCheck, LuChevronDown, LuCircleAlert, LuCircleCheck, LuCircleHelp, LuClock, LuCompass,
  LuDownload, LuEye, LuFilter, LuHistory, LuHourglass, LuInfo, LuPackagePlus, LuPrinter, LuRefreshCw, LuRotateCcw,
  LuShieldAlert, LuShoppingCart, LuSlidersHorizontal, LuTag, LuTrendingUp, LuTriangleAlert, LuTruck, LuWallet, LuX,
} from 'react-icons/lu';
import { api } from '../api.js';
import { useSesion } from '../auth.jsx';
import { Modal, useDialogos } from '../componentes/dialogos.jsx';
import { ContadorAnimado, EsqueletoDashboard } from '../componentes/Efectos.jsx';
import OfertasCaducidad from '../componentes/OfertasCaducidad.jsx';
import { Tabla } from '../componentes/Tabla.jsx';
import {
  Boton, Buscador, CabeceraPagina, Campo, Cargando, Insignia, MensajeError, Paginacion, Panel, Segmentado, Vacio,
} from '../componentes/ui.jsx';
import { abreviaturaUnidad, cantidad, fecha, fechaHora, moneda, monedaRedonda, numero, porcentaje } from '../formato.js';
import { useApi, useRetardo } from '../hooks.js';
import { Link } from '../router.jsx';

const PRIORIDAD_META = {
  critica: { etiqueta: 'Pedir hoy', tono: 'critico' },
  alta: { etiqueta: 'Pedir pronto', tono: 'critico' },
  media: { etiqueta: 'Esta semana', tono: 'aviso' },
  baja: { etiqueta: 'Bien surtido', tono: 'ok' },
  sobreabastecido: { etiqueta: 'Riesgo merma', tono: 'info' },
  insuficientes: { etiqueta: 'Faltan ventas', tono: 'neutro' },
};

const alertaSinPedido = (r) => r.cantidadSugerida === 0
  && ['critica', 'alta', 'media'].includes(r.prioridad);

function InsigniaAccion({ item, icono }) {
  const meta = PRIORIDAD_META[item.prioridad];
  const alerta = alertaSinPedido(item);
  return (
    <Insignia tono={alerta ? 'aviso' : meta?.tono ?? 'neutro'} icono={icono}>
      {alerta ? item.etiquetaPrioridad ?? 'Revisar inventario' : meta?.etiqueta ?? item.prioridad}
    </Insignia>
  );
}

// Formateo visual de días enteros (sin alterar el cálculo interno exacto).
function diasRedondeados(valor, { corto = false, capital = false } = {}) {
  if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return '—';
  const abs = Math.abs(Number(valor));
  if (abs === 0) return corto ? '0 d' : '0 días';
  if (abs < 1) {
    if (corto) return '< 1 d';
    return capital ? 'Menos de 1 día' : 'menos de 1 día';
  }
  const ent = Math.round(abs);
  if (corto) return `${ent} d`;
  return `${ent} ${ent === 1 ? 'día' : 'días'}`;
}

function margenRedondeado(valor, { corto = false } = {}) {
  if (valor === null || valor === undefined || !Number.isFinite(Number(valor))) return '—';
  const n = Number(valor);
  if (n === 0) return corto ? '0 d' : '0 días';
  const signo = n > 0 ? '+' : '−';
  const abs = Math.abs(n);
  if (abs < 1) return corto ? `${signo}<1 d` : `${signo} menos de 1 día`;
  const ent = Math.round(abs);
  return corto ? `${signo}${ent} d` : `${signo}${ent} ${ent === 1 ? 'día' : 'días'}`;
}

function textoFaltaDias(valorAbs, { corto = false, capital = false } = {}) {
  const abs = Math.abs(Number(valorAbs || 0));
  if (abs < 1) {
    const verbo = capital ? 'Falta' : 'falta';
    return corto ? `${verbo} < 1 d` : `${verbo} menos de 1 día`;
  }
  const ent = Math.round(abs);
  const verbo = ent === 1 ? (capital ? 'Falta' : 'falta') : (capital ? 'Faltan' : 'faltan');
  return corto ? `${verbo} ${ent} d` : `${verbo} ${ent} ${ent === 1 ? 'día' : 'días'}`;
}

const VEREDICTO_META = {
  critica: {
    titulo: 'Pedido de emergencia hoy',
    subtitulo: 'El inventario actual se agota antes de que llegue el proveedor.',
    tono: 'critico',
  },
  alta: {
    titulo: 'Prioridad alta de compra',
    subtitulo: 'El stock está al límite del plazo de entrega o por debajo del mínimo.',
    tono: 'critico',
  },
  media: {
    titulo: 'Incluir en la compra de esta semana',
    subtitulo: 'Todavía hay margen, pero conviene pedir pronto para no quedar justo.',
    tono: 'aviso',
  },
  baja: {
    titulo: 'Sin compra necesaria por ahora',
    subtitulo: 'La existencia actual cubre cómodamente los próximos días.',
    tono: 'ok',
  },
  sobreabastecido: {
    titulo: 'No comprar · Riesgo de merma',
    subtitulo: 'El stock actual dura más días que la vida útil del producto; conviene promover su salida.',
    tono: 'aviso',
  },
  insuficientes: {
    titulo: 'Aún faltan datos de venta',
    subtitulo: 'No hay suficientes días con movimiento reciente para sugerir una compra confiable.',
    tono: 'neutro',
  },
};

function ModalPorQue({ item, parametros, fechaCorte, puedeComprar, alCerrar, alAplicarOferta, aplicandoOferta }) {
  const veredicto = item && (alertaSinPedido(item) ? {
    titulo: 'Sin pedido sugerido',
    subtitulo: item.limitadaPorVidaUtil
      ? 'El tope por vida útil impide recomendar una cantidad.'
      : 'La existencia cubre el periodo previsto. Vigila el stock mínimo.',
    tono: 'aviso',
  } : VEREDICTO_META[item.prioridad] ?? VEREDICTO_META.baja);
  const ventana = parametros?.ventanaDias ?? 28;
  const minDias = parametros?.minDiasVentas ?? 5;
  const unidadCorta = item ? abreviaturaUnidad(item.unidadMedida) : '';
  const excesoMerma = item && item.diasCobertura !== null ? Math.max(0, item.diasCobertura - item.vidaUtilDias) : 0;

  return (
    <Modal
      abierto={Boolean(item)}
      alCerrar={alCerrar}
      titulo={item ? `${item.liquidacion ? 'Detalles de oferta' : '¿Por qué?'} · ${item.descripcion}` : ''}
      descripcion={item ? `Código ${item.codigo} · Proveedor: ${item.proveedorPrincipal} · Corte ${fechaCorte ? fecha(fechaCorte) : '—'}` : undefined}
      ancho="grande"
      pie={
        <>
          {item && item.cantidadSugerida > 0 && puedeComprar && (
            <Link to={`/compras/nueva?producto=${item.codigo}`} className="boton boton--secundario boton--normal modal__accion-izq">
              <LuPackagePlus className="boton__icono" aria-hidden="true" />
              Ir a registrar compra
            </Link>
          )}
          {item?.liquidacion && alAplicarOferta && (
            <Boton variante="secundario" icono={LuTag} cargando={aplicandoOferta} onClick={() => alAplicarOferta(item)}>
              Aplicar oferta de {moneda(item.liquidacion.precioSugerido)}
            </Boton>
          )}
          <Boton variante="primario" onClick={alCerrar}>Entendido</Boton>
        </>
      }
    >
      {item && veredicto && (
        <div className="dss-porque">
          <div className="dss-porque__resumen">
            <InsigniaAccion item={item} />
            {item.puntaje !== null && (
              <span className="dss-porque__puntaje numeros">Puntaje: <strong>{item.puntaje}</strong> / 100</span>
            )}
            {item.entregaImputada && (
              <Insignia tono="aviso">Entrega estimada</Insignia>
            )}
            {item.limitadaPorVidaUtil && (
              <Insignia tono="info">Topada por vida útil ({item.vidaUtilDias} d)</Insignia>
            )}
            {!item.enPresupuesto && item.cantidadSugerida > 0 && (
              <Insignia tono="critico">Fuera de presupuesto</Insignia>
            )}
          </div>

          <div className={`dss-veredicto dss-veredicto--${veredicto.tono}`}>
            <div className="dss-veredicto__cabecera">
              <div>
                <p className="dss-veredicto__titulo">{veredicto.titulo}</p>
                <p className="dss-veredicto__sub">{veredicto.subtitulo}</p>
              </div>
              <div className="dss-veredicto__accion">
                {item.cantidadSugerida > 0 ? (
                  <>
                    <span className="dss-veredicto__accion-etq">Pedido sugerido</span>
                    <strong className="dss-veredicto__accion-val numeros">
                      {cantidad(item.cantidadSugerida, item.unidadMedida)}
                    </strong>
                    <span className="dss-veredicto__accion-meta numeros">
                      Costo est. {moneda(item.costoEstimado)}
                    </span>
                  </>
                ) : item.liquidacion ? (
                  <>
                    <span className="dss-veredicto__accion-etq">{item.liquidacion.etiqueta}</span>
                    <strong className="dss-veredicto__accion-val numeros">
                      {moneda(item.liquidacion.precioSugerido)}
                    </strong>
                    <span className="dss-veredicto__accion-meta numeros">
                      Antes {moneda(item.liquidacion.precioActual)} · Costo {moneda(item.liquidacion.precioCosto)}
                    </span>
                  </>
                ) : (
                  <>
                    <span className="dss-veredicto__accion-etq">Acción</span>
                    <strong className="dss-veredicto__accion-val">No comprar</strong>
                    <span className="dss-veredicto__accion-meta numeros">
                      {item.prioridad === 'insuficientes'
                        ? `${item.diasConVentas} / ${minDias} días con venta`
                        : 'Inventario cubierto'}
                    </span>
                  </>
                )}
              </div>
            </div>

            <ul className="dss-motivos">
              <li className="dss-motivo">
                <LuTrendingUp aria-hidden="true" />
                <span>
                  {item.prioridad === 'insuficientes' ? (
                    <>
                      Solo registró <strong>{item.diasConVentas} de {minDias} días</strong> necesarios con venta en los últimos {ventana} días
                      ({cantidad(item.unidadesVendidas, item.unidadMedida)} vendidos).
                    </>
                  ) : (
                    <>
                      Se vende a <strong>{item.demandaDiaria.toFixed(2)} {unidadCorta}/día</strong> ({item.diasConVentas} de {ventana} días)
                      → tus <strong>{cantidad(item.existencia, item.unidadMedida)}</strong> cubren{' '}
                      <strong>{item.diasCobertura !== null ? diasRedondeados(item.diasCobertura) : 'sin demanda'}</strong>.
                    </>
                  )}
                </span>
              </li>

              {item.prioridad !== 'insuficientes' && (
                <li className="dss-motivo">
                  <LuTruck aria-hidden="true" />
                  <span>
                    El proveedor tarda <strong>{item.diasEntregaEfectivos} {item.diasEntregaEfectivos === 1 ? 'día' : 'días'}</strong> en surtir
                    {item.margenEntrega !== null && (
                      item.margenEntrega < 0
                        ? <> → <strong className="dss-motivo--peligro">{textoFaltaDias(item.margenEntrega)}</strong> antes de que llegue el pedido.</>
                        : <> → tienes un margen de <strong>{margenRedondeado(item.margenEntrega)}</strong> antes de agotar stock.</>
                    )}
                  </span>
                </li>
              )}

              <li className="dss-motivo">
                <LuHourglass aria-hidden="true" />
                <span>
                  {item.prioridad === 'sobreabastecido' ? (
                    <>
                      Cobertura de <strong>{diasRedondeados(item.diasCobertura)}</strong> supera su vida útil de{' '}
                      <strong>{item.vidaUtilDias} {item.vidaUtilDias === 1 ? 'día' : 'días'}</strong> (exceso de{' '}
                      <strong>+{diasRedondeados(excesoMerma)}</strong>).
                    </>
                  ) : item.existencia < item.stockMinimo ? (
                    <>
                      Existencia por debajo del stock mínimo (<strong>{cantidad(item.stockMinimo, item.unidadMedida)}</strong>);
                      vida útil de <strong>{item.vidaUtilDias} días</strong>.
                    </>
                  ) : (
                    <>
                      Por encima del stock mínimo (<strong>{cantidad(item.stockMinimo, item.unidadMedida)}</strong>) y dentro de su vida útil de{' '}
                      <strong>{item.vidaUtilDias} días</strong>.
                    </>
                  )}
                </span>
              </li>

              {item.liquidacion && (
                <li className="dss-motivo">
                  <LuTag aria-hidden="true" />
                  <span>
                    Hay <strong>{cantidad(item.liquidacion.unidadesEnRiesgo, item.unidadMedida)}</strong> que no alcanzarían a salir en su vida útil.
                    Véndelo a <strong>{moneda(item.liquidacion.precioSugerido)}</strong>{' '}
                    ({item.liquidacion.descuentoPct > 0 ? `−${item.liquidacion.descuentoPct} %` : 'al costo'},{' '}
                    {item.liquidacion.gananciaUnitaria > 0
                      ? `aún deja +${moneda(item.liquidacion.gananciaUnitaria)} por ${unidadCorta}`
                      : 'exacto al costo, sin pérdida'})
                    {' '}para recuperar hasta <strong>{moneda(item.liquidacion.recuperacionEstimada)}</strong> si vendes todo ese excedente.
                  </span>
                </li>
              )}
            </ul>

            <p className="dss-veredicto__pie">
              <LuInfo aria-hidden="true" />
              Recomendación sujeta a revisión humana{parametros?.version ? ` · Modelo ${parametros.version}` : ''}.
            </p>
          </div>

          <dl className="datos-en-linea">
            <div><dt>Existencia</dt><dd>{cantidad(item.existencia, item.unidadMedida)}</dd></div>
            <div><dt>Stock mínimo</dt><dd>{cantidad(item.stockMinimo, item.unidadMedida)}</dd></div>
            <div><dt>Venta diaria</dt><dd>{item.demandaDiaria.toFixed(2)} {abreviaturaUnidad(item.unidadMedida)}/día</dd></div>
            <div><dt>Cobertura</dt><dd>{item.diasCobertura !== null ? diasRedondeados(item.diasCobertura, { capital: true }) : 'Sin ventas'}</dd></div>
            <div><dt>Rotación en {ventana} días</dt><dd>{item.existencia > 0 ? `${numero(item.rotacion, 2)} veces` : 'Sin stock'}</dd></div>
            <div>
              <dt>Brecha al mínimo</dt>
              <dd>
                {item.brechaMinimo < 0
                  ? `Faltan ${cantidad(-item.brechaMinimo, item.unidadMedida)}`
                  : `${cantidad(item.brechaMinimo, item.unidadMedida)} sobre el mínimo`}
              </dd>
            </div>
            <div><dt>Plazo de entrega</dt><dd>{item.diasEntregaEfectivos} {item.diasEntregaEfectivos === 1 ? 'día' : 'días'}</dd></div>
            <div><dt>Margen de entrega</dt><dd>{margenRedondeado(item.margenEntrega)}</dd></div>
            <div><dt>Riesgo de merma</dt><dd>{item.riesgoMerma ? 'Cobertura supera la vida útil' : item.datosSuficientes ? 'Sin excedente estimado' : 'Datos insuficientes'}</dd></div>
            <div><dt>Vida útil</dt><dd>{item.vidaUtilDias} días</dd></div>
            <div><dt>Ganancia</dt><dd>{porcentaje(item.margenPct, 1)}</dd></div>
          </dl>

          {item.desglose && parametros && (
            <div className="dss-desglose">
              <div className="dss-desglose__cabecera">
                <h3 className="subtitulo">Cómo se calculó el puntaje</h3>
                <span className="texto-3" style={{ fontSize: '0.75rem' }}>
                  Cada factor se califica del 0 al 100 según su importancia
                </span>
              </div>
              <ul className="dss-desglose__lista">
                {[
                  {
                    nombre: 'Qué tan rápido se acaba',
                    detalle: 'Compara los días que alcanza el stock contra el tiempo de entrega.',
                    peso: parametros.pesos.urgencia,
                    val: item.desglose.urgencia,
                  },
                  {
                    nombre: 'Qué tanto se vende',
                    detalle: 'Nivel de venta diaria comparado con el resto de los productos.',
                    peso: parametros.pesos.demanda,
                    val: item.desglose.demanda,
                  },
                  {
                    nombre: 'Ganancia que deja',
                    detalle: 'Porcentaje de utilidad entre lo que cuesta y el precio al público.',
                    peso: parametros.pesos.margen,
                    val: item.desglose.margen,
                  },
                  {
                    nombre: 'Qué tan debajo del mínimo está',
                    detalle: 'Qué tanto falta para llegar a la cantidad mínima recomendada.',
                    peso: parametros.pesos.brecha,
                    val: item.desglose.brecha,
                  },
                ].map((f) => (
                  <li key={f.nombre} className="dss-desglose__fila">
                    <div className="dss-desglose__texto">
                      <span className="dss-desglose__nombre">
                        {f.nombre} <span className="texto-3">(peso {Math.round(f.peso * 100)} %)</span>
                      </span>
                      <span className="dss-desglose__detalle">{f.detalle}</span>
                    </div>
                    <span className="ranking__pista" aria-hidden="true">
                      <span className="ranking__barra" style={{ width: `${Math.max(f.val, 2)}%` }} />
                    </span>
                    <strong className="numeros">{f.val} / 100</strong>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}
    </Modal>
  );
}

const KPI_META = {
  inversion: {
    icono: LuWallet,
    tono: 'oro',
    titulo: 'Desglose de inversión sugerida',
    subtitulo: 'Productos con pedido recomendado ordenados por mayor costo estimado.',
  },
  urgentes: {
    icono: LuTriangleAlert,
    tono: 'critico',
    titulo: 'Productos urgentes (Crítica y Alta)',
    subtitulo: 'Existencias que se agotan antes de que llegue el proveedor o por debajo del mínimo.',
  },
  cobertura: {
    icono: LuClock,
    tono: 'info',
    titulo: 'Radiografía de cobertura de inventario',
    subtitulo: 'Cuántos días aguanta el stock actual según la demanda diaria reciente.',
  },
  merma: {
    icono: LuHourglass,
    tono: 'aviso',
    titulo: 'Productos sobreabastecidos (Riesgo de merma)',
    subtitulo: 'Su cobertura supera los días de vida útil: conviene frenar compras y promover su salida.',
  },
  insuficientes: {
    icono: LuCircleAlert,
    tono: 'neutro',
    titulo: 'Productos con datos insuficientes',
    subtitulo: 'Tienen pocos días con venta reciente para proyectar una compra confiable.',
  },
};

function PanelKpiDesplegable({
  kpiActivo,
  recomendaciones,
  resumen,
  parametros,
  escenarios,
  puedeComprar,
  puedeProductos,
  alCerrar,
  alAbrirDetalle,
  alFiltrarTabla,
  alAbrirLiquidacion,
  alAplicarEscenario,
}) {
  const [busquedaKpi, setBusquedaKpi] = useState('');
  const [ordenCobertura, setOrdenCobertura] = useState('menor');

  useEffect(() => {
    setBusquedaKpi('');
  }, [kpiActivo]);

  const meta = kpiActivo ? KPI_META[kpiActivo] : null;
  const Icono = meta?.icono ?? LuInfo;

  const q = busquedaKpi.trim().toLowerCase();
  const coincide = (r) => !q
    || r.descripcion.toLowerCase().includes(q)
    || String(r.codigo) === q
    || (r.proveedorPrincipal ?? '').toLowerCase().includes(q);

  const listaInversion = useMemo(
    () => recomendaciones
      .filter((r) => r.cantidadSugerida > 0)
      .sort((a, b) => b.costoEstimado - a.costoEstimado),
    [recomendaciones],
  );

  const listaUrgentes = useMemo(
    () => recomendaciones
      .filter((r) => r.prioridad === 'critica' || r.prioridad === 'alta')
      .sort((a, b) => Number(b.esEmergencia) - Number(a.esEmergencia) || (a.margenEntrega ?? 999) - (b.margenEntrega ?? 999)),
    [recomendaciones],
  );

  const conCobertura = useMemo(
    () => recomendaciones.filter((r) => r.diasCobertura !== null),
    [recomendaciones],
  );

  const rangosCobertura = useMemo(() => {
    const total = Math.max(conCobertura.length, 1);
    const bloques = [
      { id: 'corta', etiqueta: 'Menos de 7 d', tono: 'critico', n: conCobertura.filter((r) => r.diasCobertura < 7).length },
      { id: 'media', etiqueta: '7 a 15 d', tono: 'ok', n: conCobertura.filter((r) => r.diasCobertura >= 7 && r.diasCobertura <= 15).length },
      { id: 'alta', etiqueta: '16 a 30 d', tono: 'aviso', n: conCobertura.filter((r) => r.diasCobertura > 15 && r.diasCobertura <= 30).length },
      { id: 'muy_alta', etiqueta: 'Más de 30 d', tono: 'info', n: conCobertura.filter((r) => r.diasCobertura > 30).length },
    ];
    return bloques.map((b) => ({ ...b, pct: Math.round((b.n / total) * 100) }));
  }, [conCobertura]);

  const listaCobertura = useMemo(
    () => [...conCobertura].sort((a, b) => (
      ordenCobertura === 'menor' ? a.diasCobertura - b.diasCobertura : b.diasCobertura - a.diasCobertura
    )),
    [conCobertura, ordenCobertura],
  );

  const listaMerma = useMemo(
    () => recomendaciones
      .filter((r) => r.prioridad === 'sobreabastecido' || r.riesgoMerma)
      .sort((a, b) => ((b.diasCobertura ?? 0) - b.vidaUtilDias) - ((a.diasCobertura ?? 0) - a.vidaUtilDias)),
    [recomendaciones],
  );

  const capitalEnMerma = useMemo(
    () => listaMerma.reduce((s, r) => s + Number(r.existencia || 0) * Number(r.precioC || 0), 0),
    [listaMerma],
  );

  const listaInsuficientes = useMemo(
    () => recomendaciones
      .filter((r) => r.prioridad === 'insuficientes')
      .sort((a, b) => a.diasConVentas - b.diasConVentas || a.descripcion.localeCompare(b.descripcion)),
    [recomendaciones],
  );

  const escDemandaAlta = escenarios?.find((e) => e.id === 'demanda_alta');
  const escRetraso = escenarios?.find((e) => e.id === 'retraso_proveedor');

  const itemsBase = kpiActivo === 'inversion'
    ? listaInversion
    : kpiActivo === 'urgentes'
      ? listaUrgentes
      : kpiActivo === 'cobertura'
        ? listaCobertura
        : kpiActivo === 'merma'
          ? listaMerma
          : listaInsuficientes;

  const itemsFiltrados = itemsBase.filter(coincide);

  const accionTabla = kpiActivo === 'merma'
    ? { etiqueta: 'Ver solo Merma en tabla', prioridad: 'sobreabastecido' }
    : kpiActivo === 'urgentes'
      ? { etiqueta: 'Filtrar Crítica en tabla', prioridad: 'critica' }
      : kpiActivo === 'insuficientes'
        ? { etiqueta: 'Ver Sin datos en tabla', prioridad: 'insuficientes' }
        : null;

  return (
    <div className={`dss-kpi-panel-wrap ${kpiActivo ? 'dss-kpi-panel-wrap--abierto' : ''}`} aria-hidden={!kpiActivo}>
      <div className="dss-kpi-panel-inner">
        {kpiActivo && meta && (
          <section key={kpiActivo} className={`dss-kpi-panel dss-kpi-panel--${meta.tono}`} aria-label={meta.titulo}>
            <header className="dss-kpi-panel__cabecera">
              <div className="dss-kpi-panel__titulo-bloque">
                <span className={`dss-kpi-panel__icono dss-kpi-panel__icono--${meta.tono}`} aria-hidden="true">
                  <Icono />
                </span>
                <div>
                  <h3 className="dss-kpi-panel__titulo">
                    {meta.titulo}
                    <span className="dss-kpi-panel__conteo numeros">{numero(itemsBase.length)}</span>
                  </h3>
                  <p className="dss-kpi-panel__sub">{meta.subtitulo}</p>
                </div>
              </div>

              <div className="dss-kpi-panel__acciones">
                {kpiActivo === 'merma' && listaMerma.length > 0 && (
                  <>
                    <span className="dss-kpi-chip dss-kpi-chip--aviso numeros">
                      Capital en riesgo a costo: <strong>{monedaRedonda(capitalEnMerma)}</strong>
                    </span>
                    <Boton variante="primario" talla="chico" icono={LuTag} onClick={alAbrirLiquidacion}>
                      Plan de liquidación
                    </Boton>
                  </>
                )}
                {kpiActivo === 'inversion' && resumen?.presupuesto !== null && listaInversion.length > 0 && (
                  <span className="dss-kpi-chip numeros">
                    Cubierto: <strong>{monedaRedonda(resumen.montoCubierto)}</strong> / {monedaRedonda(resumen.presupuesto)}
                  </span>
                )}
                {kpiActivo === 'inversion' && listaInversion.length > 0 && puedeComprar && (
                  <Link to="/compras/nueva" className="boton boton--primario boton--chico">
                    <LuPackagePlus className="boton__icono" aria-hidden="true" />
                    Registrar compra
                  </Link>
                )}
                {kpiActivo === 'insuficientes' && puedeProductos && (
                  <Link to="/productos" className="boton boton--secundario boton--chico">
                    Ir a Productos
                  </Link>
                )}
                {accionTabla && itemsBase.length > 0 && (
                  <Boton
                    variante="secundario"
                    talla="chico"
                    icono={LuFilter}
                    onClick={() => alFiltrarTabla(accionTabla.prioridad)}
                  >
                    {accionTabla.etiqueta}
                  </Boton>
                )}
                <button
                  type="button"
                  className="dss-kpi-panel__cerrar"
                  onClick={alCerrar}
                  aria-label="Cerrar panel de detalle"
                  title="Cerrar"
                >
                  <LuX aria-hidden="true" />
                </button>
              </div>
            </header>

            {/* Controles específicos por KPI */}
            {kpiActivo === 'cobertura' && conCobertura.length > 0 && (
              <div className="dss-kpi-cobertura-resumen">
                <div className="dss-kpi-rangos">
                  {rangosCobertura.map((r) => (
                    <div key={r.id} className="dss-kpi-rango">
                      <div className="dss-kpi-rango__fila">
                        <span>{r.etiqueta}</span>
                        <strong className="numeros">{r.n} <span className="texto-3">({r.pct} %)</span></strong>
                      </div>
                      <span className="dss-kpi-rango__pista">
                        <span className={`dss-kpi-rango__barra dss-kpi-rango__barra--${r.tono}`} style={{ width: `${Math.max(r.pct, r.n > 0 ? 5 : 0)}%` }} />
                      </span>
                    </div>
                  ))}
                </div>
                <div className="dss-kpi-toggle">
                  <button
                    type="button"
                    className={`dss-kpi-toggle__btn ${ordenCobertura === 'menor' ? 'dss-kpi-toggle__btn--activo' : ''}`}
                    onClick={() => setOrdenCobertura('menor')}
                  >
                    Menor cobertura primero
                  </button>
                  <button
                    type="button"
                    className={`dss-kpi-toggle__btn ${ordenCobertura === 'mayor' ? 'dss-kpi-toggle__btn--activo' : ''}`}
                    onClick={() => setOrdenCobertura('mayor')}
                  >
                    Mayor cobertura primero
                  </button>
                </div>
              </div>
            )}

            {itemsBase.length > 6 && (
              <div className="dss-kpi-panel__barra-filtro">
                <Buscador
                  valor={busquedaKpi}
                  alCambiar={setBusquedaKpi}
                  etiqueta="Buscar dentro del panel"
                  placeholder="Filtrar producto, código o proveedor…"
                />
                <span className="texto-3 numeros" style={{ fontSize: '0.75rem' }}>
                  Mostrando {numero(itemsFiltrados.length)} de {numero(itemsBase.length)}
                </span>
              </div>
            )}

            {/* Contenido de tarjetas o estado vacío específico */}
            {itemsFiltrados.length > 0 ? (
              <div className="dss-kpi-lista">
                {itemsFiltrados.map((r) => {
                  const excesoMerma = r.diasCobertura !== null ? Math.max(0, r.diasCobertura - r.vidaUtilDias) : 0;
                  const valorStock = Number(r.existencia || 0) * Number(r.precioC || 0);
                  const ratioMerma = r.vidaUtilDias > 0 && r.diasCobertura !== null
                    ? Math.min(100, Math.round((r.diasCobertura / Math.max(r.vidaUtilDias * 2, 1)) * 100))
                    : 0;
                  const faltanDias = Math.max(0, (parametros?.minDiasVentas ?? 5) - r.diasConVentas);

                  return (
                    <button
                      key={r.codigo}
                      type="button"
                      className={`dss-kpi-item dss-kpi-item--${meta.tono}`}
                      onClick={() => alAbrirDetalle(r)}
                    >
                      <div className="dss-kpi-item__top">
                        <div className="dss-kpi-item__identidad">
                          <span className="dss-kpi-item__nombre">{r.descripcion}</span>
                          <span className="dss-kpi-item__meta">#{r.codigo} · {r.proveedorPrincipal}</span>
                        </div>

                        {kpiActivo === 'inversion' && (
                          <Insignia tono={r.enPresupuesto ? 'ok' : 'critico'} icono={false}>
                            {r.enPresupuesto ? moneda(r.costoEstimado) : 'Fuera presup.'}
                          </Insignia>
                        )}
                        {kpiActivo === 'urgentes' && (
                          <Insignia tono="critico" icono={false}>
                            {r.esEmergencia ? 'Emergencia' : 'Alta'}
                          </Insignia>
                        )}
                        {kpiActivo === 'cobertura' && (
                          <Insignia tono={r.diasCobertura < 7 ? 'critico' : r.riesgoMerma ? 'aviso' : 'ok'} icono={false}>
                            {diasRedondeados(r.diasCobertura, { corto: true })}
                          </Insignia>
                        )}
                        {kpiActivo === 'merma' && (
                          <Insignia tono="aviso" icono={false}>
                            +{diasRedondeados(excesoMerma, { corto: true })} exceso
                          </Insignia>
                        )}
                        {kpiActivo === 'insuficientes' && (
                          <Insignia tono="neutro" icono={false}>
                            {r.diasConVentas} / {parametros?.minDiasVentas ?? 5} d
                          </Insignia>
                        )}
                      </div>

                      {/* Cuerpo específico por KPI */}
                      {kpiActivo === 'inversion' && (
                        <div className="dss-kpi-item__datos">
                          <div><span>Pedir</span><strong className="numeros">{cantidad(r.cantidadSugerida, r.unidadMedida)}</strong></div>
                          <div><span>Costo est.</span><strong className="numeros">{moneda(r.costoEstimado)}</strong></div>
                          <div><span>Margen</span><strong className="numeros">{porcentaje(r.margenPct, 0)}</strong></div>
                        </div>
                      )}

                      {kpiActivo === 'urgentes' && (
                        <div className="dss-kpi-item__datos">
                          <div><span>Stock / Mín</span><strong className="numeros">{cantidad(r.existencia, r.unidadMedida)} / {r.stockMinimo}</strong></div>
                          <div><span>Margen entrega</span><strong className="numeros" style={{ color: (r.margenEntrega ?? 0) < 0 ? 'var(--danger-text)' : 'var(--warning-text)' }}>{margenRedondeado(r.margenEntrega, { corto: true })}</strong></div>
                          <div><span>Sugerido</span><strong className="numeros">{cantidad(r.cantidadSugerida, r.unidadMedida)}</strong></div>
                        </div>
                      )}

                      {kpiActivo === 'cobertura' && (
                        <div className="dss-kpi-item__datos">
                          <div><span>Existencia</span><strong className="numeros">{cantidad(r.existencia, r.unidadMedida)}</strong></div>
                          <div><span>Demanda/día</span><strong className="numeros">{r.demandaDiaria.toFixed(2)} {abreviaturaUnidad(r.unidadMedida)}</strong></div>
                          <div><span>Vida útil</span><strong className="numeros">{r.vidaUtilDias} d</strong></div>
                        </div>
                      )}

                      {kpiActivo === 'merma' && (
                        <>
                          <div className="dss-kpi-item__datos">
                            <div><span>Existencia</span><strong className="numeros">{cantidad(r.existencia, r.unidadMedida)}</strong></div>
                            <div><span>Cobertura / Vida</span><strong className="numeros">{diasRedondeados(r.diasCobertura, { corto: true })} / {r.vidaUtilDias} d</strong></div>
                            <div>
                              <span>{r.liquidacion ? r.liquidacion.etiqueta : 'Valor a costo'}</span>
                              <strong className="numeros" style={r.liquidacion ? { color: 'var(--accent-bright)' } : undefined}>
                                {r.liquidacion ? moneda(r.liquidacion.precioSugerido) : moneda(valorStock)}
                              </strong>
                            </div>
                          </div>
                          <div className="dss-kpi-merma-barra" aria-hidden="true">
                            <span style={{ width: `${Math.max(ratioMerma, 18)}%` }} />
                          </div>
                          <p className="dss-kpi-item__consejo">
                            {r.liquidacion
                              ? `Bajar de ${moneda(r.liquidacion.precioActual)} a ${moneda(r.liquidacion.precioSugerido)} (costo ${moneda(r.liquidacion.precioCosto)}) · ${cantidad(r.liquidacion.unidadesEnRiesgo, r.unidadMedida)} en riesgo.`
                              : `Demanda ${r.demandaDiaria.toFixed(2)} ${abreviaturaUnidad(r.unidadMedida)}/día · No comprar, promover salida.`}
                          </p>
                        </>
                      )}

                      {kpiActivo === 'insuficientes' && (
                        <>
                          <div className="dss-kpi-item__datos">
                            <div><span>Existencia</span><strong className="numeros">{cantidad(r.existencia, r.unidadMedida)}</strong></div>
                            <div><span>Vendido (28 d)</span><strong className="numeros">{cantidad(r.unidadesVendidas, r.unidadMedida)}</strong></div>
                            <div><span>Vida útil</span><strong className="numeros">{r.vidaUtilDias} d</strong></div>
                          </div>
                          <p className="dss-kpi-item__consejo">
                            {r.diasConVentas === 0
                              ? 'Sin ventas registradas en la ventana reciente.'
                              : `Faltan ${faltanDias} día(s) con venta para proyectar compra confiable.`}
                          </p>
                        </>
                      )}
                    </button>
                  );
                })}
              </div>
            ) : (
              <div className="dss-kpi-vacio">
                <span className="dss-kpi-vacio__icono" aria-hidden="true">
                  {kpiActivo === 'urgentes' || kpiActivo === 'inversion' ? <LuCircleCheck /> : <LuInfo />}
                </span>
                <div>
                  <p className="dss-kpi-vacio__titulo">
                    {itemsBase.length > 0
                      ? 'Ningún producto coincide con esa búsqueda'
                      : kpiActivo === 'inversion'
                        ? 'No se requiere inversión de compra en este escenario'
                        : kpiActivo === 'urgentes'
                          ? 'Sin emergencias ni alertas altas de abasto'
                          : kpiActivo === 'merma'
                            ? 'Ningún producto está en riesgo de merma'
                            : 'Todos los productos cuentan con datos suficientes'}
                  </p>
                  <p className="dss-kpi-vacio__texto">
                    {itemsBase.length > 0
                      ? 'Prueba borrando el texto del filtro de arriba.'
                      : kpiActivo === 'inversion'
                        ? 'El inventario actual cubre la demanda proyectada sin necesidad de levantar pedidos hoy.'
                        : kpiActivo === 'urgentes'
                          ? 'Todo el inventario con historial suficiente aguanta por encima del tiempo de entrega.'
                          : kpiActivo === 'merma'
                            ? 'La cobertura actual está dentro de la vida útil de cada producto perecedero.'
                            : 'Ya puedes consultar las prioridades completas en la tabla inferior.'}
                  </p>
                </div>
                {itemsBase.length === 0 && kpiActivo === 'inversion' && escDemandaAlta && (
                  <Boton variante="secundario" talla="chico" icono={LuTrendingUp} onClick={() => alAplicarEscenario(escDemandaAlta)}>
                    Simular demanda +20 %
                  </Boton>
                )}
                {itemsBase.length === 0 && kpiActivo === 'urgentes' && escRetraso && (
                  <Boton variante="secundario" talla="chico" icono={LuClock} onClick={() => alAplicarEscenario(escRetraso)}>
                    Simular retraso +2 días
                  </Boton>
                )}
              </div>
            )}
          </section>
        )}
      </div>
    </div>
  );
}

function exportarFotoCsv(foto) {
  const esc = (v) => `"${String(v ?? '').replaceAll('"', '""')}"`;
  const filas = (foto.recomendaciones ?? []).filter((r) => r.cantidadSugerida > 0);
  const lista = filas.length ? filas : (foto.recomendaciones ?? []);
  const encabezados = ['Código', 'Producto', 'Acción', 'Cantidad sugerida', 'Unidad', 'Costo estimado', 'En presupuesto'];
  const cuerpo = lista.map((r) => [
    r.codigo,
    r.descripcion,
    PRIORIDAD_META[r.prioridad]?.etiqueta ?? r.prioridad,
    r.cantidadSugerida,
    r.unidadMedida,
    r.costoEstimado,
    r.enPresupuesto ? 'Sí' : 'Fuera de presupuesto',
  ]);
  const csv = [encabezados, ...cuerpo].map((fila) => fila.map(esc).join(',')).join('\r\n');
  const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `foto_decision_${foto.id}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function ModalFotoDss({ fotoId, resumenActual, alCerrar, alAplicarParametros }) {
  const { datos: foto, error, cargando } = useApi(fotoId ? `/dss/corridas/${fotoId}` : null);
  const [tab, setTab] = useState('pedido');

  useEffect(() => {
    setTab('pedido');
  }, [fotoId]);

  const recs = foto?.recomendaciones ?? [];
  const conPedido = useMemo(() => recs.filter((r) => r.cantidadSugerida > 0), [recs]);
  const urgentes = useMemo(() => recs.filter((r) => r.prioridad === 'critica' || r.prioridad === 'alta'), [recs]);
  const merma = useMemo(() => recs.filter((r) => r.prioridad === 'sobreabastecido'), [recs]);

  const visibles = tab === 'pedido'
    ? conPedido
    : tab === 'urgentes'
      ? urgentes
      : tab === 'merma'
        ? merma
        : recs;

  const diffMonto = foto && resumenActual ? foto.montoSugerido - resumenActual.montoSugerido : null;
  const urgFoto = foto ? foto.totalCritica + foto.totalAlta : 0;
  const diffUrg = foto && resumenActual ? urgFoto - resumenActual.urgentes : null;

  return (
    <Modal
      abierto={Boolean(fotoId)}
      alCerrar={alCerrar}
      titulo={foto ? `Foto #${foto.id} · ${foto.escenario}` : 'Cargando foto guardada…'}
      descripcion={foto ? `Guardada el ${fechaHora(foto.fechaHora)} por ${foto.ejecutadoPor} · Corte ${foto.fechaCorte ? fecha(foto.fechaCorte) : '—'}` : undefined}
      ancho="grande"
      pie={
        <>
          {foto && (
            <>
              <Boton variante="secundario" icono={LuDownload} onClick={() => exportarFotoCsv(foto)} className="modal__accion-izq">
                Exportar lista (CSV)
              </Boton>
              <Boton
                variante="secundario"
                icono={LuRotateCcw}
                onClick={() => {
                  alAplicarParametros(foto);
                  alCerrar();
                }}
              >
                Cargar en simulador
              </Boton>
            </>
          )}
          <Boton variante="primario" onClick={alCerrar}>Cerrar</Boton>
        </>
      }
    >
      <MensajeError error={error} />
      {cargando && <Cargando texto="Cargando detalle de la foto guardada…" />}
      {foto && !cargando && (
        <div className="dss-foto-modal">
          <div className="dss-foto-resumen">
            <div className="dss-foto-stat">
              <span className="dss-foto-stat__etq">Inversión en esta foto</span>
              <strong className="dss-foto-stat__val dss-foto-stat__val--oro numeros">{monedaRedonda(foto.montoSugerido)}</strong>
              {diffMonto !== null && (
                <span className="dss-foto-stat__diff numeros">
                  {Math.abs(diffMonto) < 1
                    ? 'Igual al escenario actual'
                    : `${diffMonto > 0 ? '+' : '−'}${monedaRedonda(Math.abs(diffMonto))} vs. hoy`}
                </span>
              )}
            </div>

            <div className="dss-foto-stat">
              <span className="dss-foto-stat__etq">Urgentes</span>
              <strong className="dss-foto-stat__val numeros">{numero(urgFoto)}</strong>
              {diffUrg !== null && (
                <span className="dss-foto-stat__diff numeros">
                  {diffUrg === 0
                    ? 'Igual que hoy'
                    : `${diffUrg > 0 ? `+${diffUrg}` : diffUrg} vs. hoy`}
                </span>
              )}
            </div>

            <div className="dss-foto-stat">
              <span className="dss-foto-stat__etq">Supuestos guardados</span>
              <strong className="dss-foto-stat__val numeros" style={{ fontSize: '1.05rem', fontFamily: 'var(--font-sans)' }}>
                Demanda {Math.round(foto.factorDemanda * 100)} % · +{foto.extraEntrega} d entrega
              </strong>
              <span className="dss-foto-stat__diff numeros">
                {foto.presupuesto !== null ? `Presupuesto: ${monedaRedonda(foto.presupuesto)}` : 'Sin tope de presupuesto'}
              </span>
              {foto.supuestos && (
                <span className="dss-foto-stat__diff numeros">
                  {CRITERIOS.map(({ clave, nombre }) => `${nombre} ${porcentaje(foto.supuestos.pesos[clave] * 100, 1)}`).join(' · ')}
                  {' · '}Cobertura objetivo {foto.supuestos.coberturaObjetivo} d
                </span>
              )}
            </div>
          </div>

          <div className="dss-foto-tabs" role="tablist" aria-label="Filtrar productos de esta foto">
            {[
              { id: 'pedido', etiqueta: `Con pedido (${conPedido.length})` },
              { id: 'urgentes', etiqueta: `Urgentes (${urgentes.length})` },
              { id: 'merma', etiqueta: `Riesgo merma (${merma.length})` },
              { id: 'todos', etiqueta: `Todos (${recs.length})` },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                role="tab"
                aria-selected={tab === t.id}
                className={`dss-kpi-toggle__btn ${tab === t.id ? 'dss-kpi-toggle__btn--activo' : ''}`}
                onClick={() => setTab(t.id)}
              >
                {t.etiqueta}
              </button>
            ))}
          </div>

          {visibles.length ? (
            <ul className="dss-foto-productos">
              {visibles.map((r) => (
                <li key={r.codigo} className="dss-foto-producto">
                  <div className="dss-foto-producto__izq">
                    <span className="dss-foto-producto__nombre">{r.descripcion}</span>
                    <span className="dss-foto-producto__meta">
                      #{r.codigo}
                      {r.puntaje !== null ? ` · puntaje ${numero(r.puntaje, 2)}/100` : ''}
                      {!r.enPresupuesto && r.cantidadSugerida > 0 ? ' · fuera de presupuesto' : ''}
                    </span>
                  </div>
                  <div className="dss-foto-producto__der">
                    <InsigniaAccion item={r} icono={false} />
                    {r.cantidadSugerida > 0 ? (
                      <span className="dss-foto-producto__pedido numeros">
                        <strong>{cantidad(r.cantidadSugerida, r.unidadMedida)}</strong>
                        <span>{moneda(r.costoEstimado)}</span>
                      </span>
                    ) : (
                      <span className="dss-foto-producto__pedido texto-3">No comprar</span>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <p className="texto-3" style={{ textAlign: 'center', padding: '20px 0', fontSize: '0.85rem' }}>
              No hay productos en esta categoría dentro de la foto #{foto.id}.
            </p>
          )}
        </div>
      )}
    </Modal>
  );
}

const NIVEL_LIQ_META = {
  remate: { etiqueta: 'Exceso alto', tono: 'critico' },
  rapida: { etiqueta: 'Riesgo medio', tono: 'aviso' },
  suave: { etiqueta: 'Exceso leve', tono: 'info' },
};

const CRITERIOS_DEFECTO = { urgencia: 40, demanda: 25, margen: 20, brecha: 15 };

const CRITERIOS = [
  { clave: 'urgencia', nombre: 'Urgencia', parametro: 'pesoUrgencia', desc: 'Existencia frente al plazo del proveedor' },
  { clave: 'demanda', nombre: 'Demanda', parametro: 'pesoDemanda', desc: 'Ritmo de venta diaria' },
  { clave: 'margen', nombre: 'Margen', parametro: 'pesoMargen', desc: 'Ganancia bruta por producto' },
  { clave: 'brecha', nombre: 'Brecha', parametro: 'pesoBrecha', desc: 'Faltante por debajo del mínimo' },
];

const PRESETS_CRITERIOS = [
  { id: 'base', etiqueta: 'Restaurar pesos base', pesos: null },
  { id: 'urgencia', etiqueta: 'Evitar desabasto', pesos: { urgencia: 65, demanda: 15, margen: 10, brecha: 10 } },
  { id: 'demanda', etiqueta: 'Más vendidos', pesos: { urgencia: 20, demanda: 55, margen: 15, brecha: 10 } },
  { id: 'margen', etiqueta: 'Mayor ganancia', pesos: { urgencia: 20, demanda: 20, margen: 50, brecha: 10 } },
];

const pesosAPuntos = (pesos) => Object.fromEntries(
  CRITERIOS.map(({ clave }) => [clave, pesos[clave] * 100]),
);

function ControlesCriterios({ pesos, pesosEfectivos, alCambiarPeso, alAplicarPreset }) {
  return (
    <div className="dss-criterios-box">
      <div className="dss-criterios-box__top">
        <div>
          <span className="dss-parametros__titulo" style={{ marginBottom: 2 }}>
            <LuSlidersHorizontal aria-hidden="true" />
            <span>Prueba de los 4 criterios de decisión</span>
          </span>
          <p className="texto-3" style={{ fontSize: '0.76rem' }}>
            Cambia los pesos para recalcular el orden dentro de cada prioridad. Pesos efectivos sobre 100 %.
          </p>
        </div>
        <div className="dss-criterios-presets">
          {PRESETS_CRITERIOS.map((p) => (
            <button
              key={p.id}
              type="button"
              className="dss-esc-pill"
              onClick={() => alAplicarPreset(p.pesos)}
            >
              {p.etiqueta}
            </button>
          ))}
        </div>
      </div>

      <div className="dss-criterios-grid">
        {CRITERIOS.map((c) => {
          const pctReal = porcentaje(pesosEfectivos[c.clave] * 100, 1);
          return (
            <label key={c.clave} className="dss-criterio-card">
              <div className="dss-criterio-card__cab">
                <span className="dss-criterio-card__nombre">{c.nombre}</span>
                <strong className="dss-criterio-card__pct numeros">{pctReal}</strong>
              </div>
              <input
                type="range"
                min="0"
                max="100"
                step="any"
                aria-label={`Peso de ${c.nombre.toLowerCase()}`}
                value={pesos[c.clave]}
                onChange={(e) => alCambiarPeso(c.clave, Number(e.target.value))}
              />
              <span className="dss-criterio-card__desc">{c.desc}</span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function PanelLiquidacionMerma({
  recomendaciones,
  preciosAplicados,
  alAbrirDetalle,
}) {
  const [nivelFiltro, setNivelFiltro] = useState('todos');
  const [buscarLiq, setBuscarLiq] = useState('');
  const [paginaLiq, setPaginaLiq] = useState(1);

  useEffect(() => {
    setPaginaLiq(1);
  }, [nivelFiltro, buscarLiq]);

  const enMerma = useMemo(
    () => recomendaciones
      .filter((r) => r.liquidacion)
      .sort((a, b) => b.liquidacion.ratioExceso - a.liquidacion.ratioExceso || b.liquidacion.capitalEnRiesgo - a.liquidacion.capitalEnRiesgo),
    [recomendaciones],
  );

  const conteos = useMemo(() => ({
    todos: enMerma.length,
    remate: enMerma.filter((r) => r.liquidacion.nivel === 'remate').length,
    rapida: enMerma.filter((r) => r.liquidacion.nivel === 'rapida').length,
    suave: enMerma.filter((r) => r.liquidacion.nivel === 'suave').length,
  }), [enMerma]);

  const recuperable = useMemo(
    () => enMerma.reduce((s, r) => s + (
      preciosAplicados[r.codigo] === r.precioV
        ? r.liquidacion.unidadesEnRiesgo * r.precioV
        : r.liquidacion.recuperacionEstimada
    ), 0),
    [enMerma, preciosAplicados],
  );

  const q = buscarLiq.trim().toLowerCase();
  const visibles = enMerma.filter((r) => (
    (nivelFiltro === 'todos' || r.liquidacion.nivel === nivelFiltro)
    && (!q || r.descripcion.toLowerCase().includes(q) || String(r.codigo) === q)
  ));

  const POR_PAGINA = 9;
  const paginados = useMemo(() => {
    const inicio = (paginaLiq - 1) * POR_PAGINA;
    return visibles.slice(inicio, inicio + POR_PAGINA);
  }, [visibles, paginaLiq]);

  if (!enMerma.length) {
    return (
      <Panel
        titulo="Ofertas por excedente"
      >
        <Vacio icono={LuCircleCheck} titulo="Sin excedentes detectados en este escenario">
          El cálculo compara cobertura de stock y vida útil estimada.
        </Vacio>
      </Panel>
    );
  }

  return (
    <Panel
      titulo="Ofertas por excedente"
      descripcion="Estimación según vida útil y ventas. Comprueba la fecha del lote antes de aplicar una oferta."
      acciones={
        <div className="dss-liq-resumen-chips">
          <span className="dss-liq-chip dss-liq-chip--peligro numeros">
            Revisar primero <strong>{numero(conteos.remate)}</strong>
          </span>
          <span className="dss-liq-chip dss-liq-chip--ok numeros">
            Recuperable estimado <strong>{moneda(recuperable)}</strong>
          </span>
        </div>
      }
    >
      <div className="dss-liq-controles">
        <Buscador
          valor={buscarLiq}
          alCambiar={setBuscarLiq}
          etiqueta="Buscar producto por liquidar"
          placeholder="Buscar producto o código…"
        />
        <div className="dss-foto-tabs" role="tablist" aria-label="Filtrar por urgencia de caducidad">
          {[
            { id: 'todos', etiqueta: `Todos (${conteos.todos})` },
            { id: 'remate', etiqueta: `Revisar primero (${conteos.remate})` },
            { id: 'rapida', etiqueta: `Riesgo medio (${conteos.rapida})` },
            { id: 'suave', etiqueta: `Exceso leve (${conteos.suave})` },
          ].map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={nivelFiltro === t.id}
              className={`dss-kpi-toggle__btn ${nivelFiltro === t.id ? 'dss-kpi-toggle__btn--activo' : ''}`}
              onClick={() => setNivelFiltro(t.id)}
            >
              {t.etiqueta}
            </button>
          ))}
        </div>
      </div>

      {paginados.length ? (
        <>
          <div className="dss-liq-grid dss-stagger">
            {paginados.map((r) => {
            const l = r.liquidacion;
            const metaNivel = NIVEL_LIQ_META[l.nivel] ?? NIVEL_LIQ_META.rapida;
            const unidadCorta = abreviaturaUnidad(r.unidadMedida, 1);
            const aplicado = preciosAplicados[r.codigo] === r.precioV;

            return (
              <article key={r.codigo} className={`dss-liq-card dss-liq-card--${l.nivel}`}>
                <div className="dss-liq-card__top">
                  <div className="dss-liq-card__identidad">
                    <h3 className="dss-liq-card__nombre">{r.descripcion}</h3>
                    <span className="dss-liq-card__meta">
                      Vida útil: <strong>{r.vidaUtilDias} d</strong> · Stock dura {diasRedondeados(r.diasCobertura, { corto: true })}
                    </span>
                  </div>
                  <Insignia tono={metaNivel.tono} icono={false}>
                    {metaNivel.etiqueta}
                  </Insignia>
                </div>

                <div className="dss-liq-precio-caja dss-liq-precio-caja--compacta">
                  <div className="dss-liq-precio-flujo">
                    <span className="texto-3">{aplicado ? 'Precio en caja' : 'Precio sugerido'}</span>
                    <strong className="dss-liq-precio-nuevo numeros">{moneda(aplicado ? r.precioV : l.precioSugerido)}</strong>
                    <span className="dss-liq-precio-unidad">/ {unidadCorta}</span>
                  </div>
                  <div className="dss-liq-recuperable-fila numeros">
                    <span>Recuperable ({cantidad(l.unidadesEnRiesgo, r.unidadMedida)})</span>
                    <strong>{moneda(aplicado ? l.unidadesEnRiesgo * r.precioV : l.recuperacionEstimada)}</strong>
                  </div>
                </div>

                <div className="dss-liq-acciones">
                  <Boton variante="secundario" talla="chico" icono={LuEye} aria-label={`Detalles de ${r.descripcion}`} onClick={() => alAbrirDetalle(r)}>
                    Detalles
                  </Boton>
                  {aplicado && (
                    <span className="dss-liq-aplicado"><LuCircleCheck aria-hidden="true" /> Precio aplicado</span>
                  )}
                </div>
              </article>
            );
          })}
          </div>
          {visibles.length > POR_PAGINA && (
            <div className="dss-liq-paginacion">
              <Paginacion pagina={paginaLiq} limite={POR_PAGINA} total={visibles.length} alCambiar={setPaginaLiq} />
            </div>
          )}
        </>
      ) : (
        <p className="texto-3" style={{ textAlign: 'center', padding: '18px 0', fontSize: '0.85rem' }}>
          Ningún producto en merma coincide con ese filtro.
        </p>
      )}
    </Panel>
  );
}

export default function Decisiones() {
  const { puede } = useSesion();
  const { avisar, confirmar } = useDialogos();

  // Parámetros del escenario activo y los 4 criterios de decisión
  const [escenarioActivo, setEscenarioActivo] = useState('base');
  const [factorDemanda, setFactorDemanda] = useState(1.0);
  const [extraEntrega, setExtraEntrega] = useState(0);
  const [coberturaObjetivo, setCoberturaObjetivo] = useState(null);
  const [presupuesto, setPresupuesto] = useState('');
  const [pesos, setPesos] = useState(null);
  const pesosSolicitud = useRetardo(pesos, 180);

  // Vista activa del espacio de trabajo y controles plegables
  const [seccionActiva, setSeccionActiva] = useState('comprar');
  const [mostrarAjustesRapidos, setMostrarAjustesRapidos] = useState(false);
  const [modoRapidoSalida, setModoRapidoSalida] = useState('sacar'); // 'sacar' | 'vendidos'

  // Filtros de tabla, KPI desplegado y foto seleccionada
  const [kpiActivo, setKpiActivo] = useState(null);
  const [fotoActivaId, setFotoActivaId] = useState(null);
  const [filtroPrioridad, setFiltroPrioridad] = useState('todos');
  const [busqueda, setBusqueda] = useState('');
  const [detalle, setDetalle] = useState(null);
  const [guardando, setGuardando] = useState(false);
  const [aplicandoCodigo, setAplicandoCodigo] = useState(null);
  const [preciosAplicados, setPreciosAplicados] = useState({});

  const alternarKpi = (id) => setKpiActivo((actual) => (actual === id ? null : id));

  const aplicarPrecioLiquidacion = async (r) => {
    const l = r.liquidacion;
    if (!l) return;
    const ok = await confirmar({
      titulo: `¿Cambiar precio de ${r.descripcion} a ${moneda(l.precioSugerido)}?`,
      mensaje: `Confirma la fecha y el estado del lote. El precio general de ${r.descripcion} en caja cambiará de ${moneda(l.precioActual)} a ${moneda(l.precioSugerido)}.`,
      accion: `Aplicar ${moneda(l.precioSugerido)}`,
      cancelar: 'Cancelar',
    });
    if (!ok) return;

    setAplicandoCodigo(r.codigo);
    try {
      const aplicado = await api.patch(`/productos/${r.codigo}/precio-oferta`, {
        precioActual: l.precioActual,
        precioVenta: l.precioSugerido,
      });
      setPreciosAplicados((prev) => ({ ...prev, [r.codigo]: aplicado.precioVenta }));
      setDetalle(null);
      recargar();
      avisar(`Precio de ${r.descripcion} actualizado a ${moneda(l.precioSugerido)} en caja y catálogo.`);
    } catch (err) {
      if (err.status === 409) {
        setDetalle(null);
        recargar();
      }
      avisar(err.message, 'error');
    } finally {
      setAplicandoCodigo(null);
    }
  };

  const aplicarParametrosDeFoto = (foto) => {
    setEscenarioActivo('personalizado');
    setFactorDemanda(foto.supuestos?.factorDemanda ?? foto.factorDemanda ?? 1);
    setExtraEntrega(foto.extraEntrega ?? 0);
    setCoberturaObjetivo(foto.supuestos?.coberturaObjetivo ?? null);
    setPesos(foto.supuestos?.pesos ? pesosAPuntos(foto.supuestos.pesos) : null);
    setPresupuesto(foto.presupuesto !== null && foto.presupuesto !== undefined ? String(foto.presupuesto) : '');
    setSeccionActiva('comprar');
    avisar(`Se cargaron los parámetros de la foto #${foto.id} (${foto.escenario}) en el simulador.`);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const paramsApi = useMemo(() => ({
    factorDemanda,
    extraEntrega,
    coberturaObjetivo,
    presupuesto: presupuesto.trim() === '' ? null : presupuesto.trim(),
    ...(pesosSolicitud && Object.fromEntries(CRITERIOS.map(({ clave, parametro }) => [parametro, pesosSolicitud[clave]]))),
  }), [factorDemanda, extraEntrega, coberturaObjetivo, presupuesto, pesosSolicitud]);

  const { datos, error, cargando, recargar } = useApi('/dss/analisis', paramsApi);
  useEffect(() => {
    window.addEventListener('focus', recargar);
    return () => window.removeEventListener('focus', recargar);
  }, [recargar]);

  const pesosBase = datos?.pesosBase ? pesosAPuntos(datos.pesosBase) : CRITERIOS_DEFECTO;
  const cambiarPeso = (clave, valor) => setPesos((prev) => ({ ...(prev ?? pesosBase), [clave]: valor }));

  const aplicarEscenario = (esc) => {
    setEscenarioActivo(esc.id);
    setFactorDemanda(esc.factorDemanda);
    setExtraEntrega(esc.extraEntrega);
  };

  const guardarFoto = async () => {
    setGuardando(true);
    try {
      const nombreBase = datos?.escenarios?.find((e) => e.id === escenarioActivo)?.nombre ?? 'Escenario personalizado';
      const r = await api.post('/dss/guardar-corrida', {
        escenario: nombreBase,
        ...paramsApi,
      });
      avisar(`Corrida DSS #${r.id} guardada para trazabilidad (${nombreBase})`);
      recargar();
    } catch (err) {
      avisar(err.message, 'error');
    } finally {
      setGuardando(false);
    }
  };

  const ev = datos?.evaluacion;
  const res = ev?.resumen;
  const recomendaciones = ev?.recomendaciones ?? [];
  const lotesParaRevisar = datos?.lotesParaRevisar ?? [];
  const totalEnOfertas = new Set([
    ...lotesParaRevisar.map((l) => l.codigo),
    ...recomendaciones.filter((r) => r.liquidacion).map((r) => r.codigo),
  ]).size;

  const topComprar = useMemo(
    () => recomendaciones.filter((r) => r.cantidadSugerida > 0).slice(0, 5),
    [recomendaciones],
  );

  const topPorSacar = useMemo(
    () => recomendaciones
      .filter((r) => r.liquidacion || r.prioridad === 'sobreabastecido')
      .sort((a, b) => (b.liquidacion?.capitalEnRiesgo ?? 0) - (a.liquidacion?.capitalEnRiesgo ?? 0))
      .slice(0, 5),
    [recomendaciones],
  );

  const topMasVendidos = useMemo(
    () => [...recomendaciones]
      .filter((r) => r.unidadesVendidas > 0)
      .sort((a, b) => b.unidadesVendidas - a.unidadesVendidas || a.codigo - b.codigo)
      .slice(0, 5),
    [recomendaciones],
  );

  const totalPorComprar = useMemo(
    () => recomendaciones.filter((r) => r.cantidadSugerida > 0).length,
    [recomendaciones],
  );

  const visibles = useMemo(() => {
    const q = busqueda.trim().toLowerCase();
    return recomendaciones.filter((r) => (
      (filtroPrioridad === 'todos' || r.prioridad === filtroPrioridad)
      && (!q || r.descripcion.toLowerCase().includes(q) || String(r.codigo) === q || (r.proveedorPrincipal ?? '').toLowerCase().includes(q))
    ));
  }, [recomendaciones, filtroPrioridad, busqueda]);

  return (
    <div className="pagina">
      <CabeceraPagina
        titulo="Decisiones de reabastecimiento"
        descripcion="¿Qué productos perecederos conviene comprar esta semana, en qué cantidad y con qué prioridad?"
        acciones={
          <>
            {puede('VER_ETL') && (
              <Link to="/etl" className="boton boton--secundario boton--normal">
                <LuRefreshCw className="boton__icono" aria-hidden="true" />
                Ver bitácora ETL
              </Link>
            )}
            <Boton variante="secundario" icono={LuPrinter} onClick={() => window.print()}>
              Imprimir
            </Boton>
            {puede('EJECUTAR_DSS') && datos?.etlListo && (
              <Boton
                variante="primario"
                icono={LuBookmarkCheck}
                cargando={guardando}
                disabled={guardando || cargando || pesosSolicitud !== pesos || Boolean(error)}
                onClick={guardarFoto}
              >
                {guardando ? 'Guardando…' : 'Guardar foto DSS'}
              </Boton>
            )}
          </>
        }
      />

      <div className="dss-aviso-honestidad" role="note">
        <LuInfo aria-hidden="true" />
        <span>
          <strong>Revisa las cantidades antes de registrar una compra.</strong>
          {datos?.fechaCorte && <> Fecha de corte de ventas: <strong>{fecha(datos.fechaCorte)}</strong>.</>}
          {' '}Las existencias y los precios vienen del inventario actual. La última carga ETL aporta la demanda, el plazo de entrega, el stock mínimo y la vida útil.
        </span>
      </div>

      <MensajeError error={error} alReintentar={recargar} />
      {cargando && !datos && <EsqueletoDashboard />}

      {datos && !datos.etlListo && (
        <Panel>
          <Vacio
            icono={LuCompass}
            titulo="Aún no hay datos limpios del ETL"
            accion={puede('VER_ETL') && <Link to="/etl" className="boton boton--primario boton--normal">Ir a ejecutar el ETL</Link>}
          >
            Ejecuta el proceso ETL primero para calcular indicadores y recomendaciones de reabastecimiento.
          </Vacio>
        </Panel>
      )}

      {datos && datos.etlListo && res && (
        <div className={`reportes ${cargando ? 'recargando' : ''}`}>
          {/* 5 KPIs principales interactivos + panel desplegable animado */}
          <div className="dss-kpis-bloque">
            <div className="cifras cifras--fila dss-kpis lujo-brillo" role="region" aria-label="Indicadores clave interactivos">
              {[
                {
                  id: 'inversion',
                  principal: true,
                  etiqueta: 'Inversión sugerida',
                  valor: <ContadorAnimado valor={res.montoSugerido} formato={monedaRedonda} />,
                  detalle: res.presupuesto !== null
                    ? `Cubierto: ${monedaRedonda(res.montoCubierto)} (${res.fueraPresupuesto} fuera de presupuesto)`
                    : 'Sin tope de presupuesto',
                },
                {
                  id: 'urgentes',
                  etiqueta: 'Urgentes (Crítica + Alta)',
                  valor: <ContadorAnimado valor={res.urgentes} formato={numero} />,
                  detalle: `${res.critica} en emergencia · ${res.alta} alta`,
                },
                {
                  id: 'cobertura',
                  etiqueta: 'Cobertura promedio',
                  valor: res.coberturaPromedio !== null ? diasRedondeados(res.coberturaPromedio, { capital: true }) : '—',
                  detalle: `Ventana ${ev.parametros.ventanaDias} días`,
                },
                {
                  id: 'merma',
                  etiqueta: 'Sobreabastecidos (Merma)',
                  valor: <ContadorAnimado valor={res.sobreabastecido} formato={numero} />,
                  detalle: 'Cobertura > vida útil',
                },
                {
                  id: 'insuficientes',
                  etiqueta: 'Datos insuficientes',
                  valor: <ContadorAnimado valor={res.insuficientes} formato={numero} />,
                  detalle: `Menos de ${ev.parametros.minDiasVentas} días con venta`,
                },
              ].map((k) => {
                const abierto = kpiActivo === k.id;
                return (
                  <button
                    key={k.id}
                    type="button"
                    aria-expanded={abierto}
                    className={`cifra dss-kpi-btn ${k.principal ? 'cifra--principal' : ''} ${abierto ? 'dss-kpi-btn--activo' : ''}`}
                    onClick={() => alternarKpi(k.id)}
                  >
                    <span className="dss-kpi-btn__cabecera">
                      <span className="cifra__etiqueta">{k.etiqueta}</span>
                      <LuChevronDown className="dss-kpi-btn__flecha" aria-hidden="true" />
                    </span>
                    <span className="cifra__valor">{k.valor}</span>
                    <span className="cifra__detalle">{k.detalle}</span>
                  </button>
                );
              })}
            </div>

            <PanelKpiDesplegable
              kpiActivo={kpiActivo}
              recomendaciones={recomendaciones}
              resumen={res}
              parametros={ev.parametros}
              escenarios={datos.escenarios}
              puedeComprar={puede('CREAR_COMPRAS')}
              puedeProductos={puede('VER_PRODUCTOS')}
              alCerrar={() => setKpiActivo(null)}
              alAbrirDetalle={(item) => setDetalle(item)}
              alFiltrarTabla={(prioridad) => {
                setFiltroPrioridad(prioridad);
                setSeccionActiva('comprar');
                setKpiActivo(null);
              }}
              alAbrirLiquidacion={() => {
                setSeccionActiva('liquidar');
                setKpiActivo(null);
              }}
              alAplicarEscenario={(esc) => aplicarEscenario(esc)}
            />
          </div>

          {res.fueraPresupuesto > 0 && (
            <div className="aviso-error" role="alert">
              <LuTriangleAlert aria-hidden="true" />
              <span>
                Con el presupuesto de <strong>{moneda(res.presupuesto)}</strong> quedan <strong>{res.fueraPresupuesto}</strong> producto(s) sin cubrir
                (se necesitan {moneda(res.montoSugerido)} en total). Revisa las prioridades más altas o aumenta el presupuesto.
              </span>
            </div>
          )}

          {/* Barra de navegación estructurada por pestañas para evitar scroll interminable */}
          <nav className="dss-tabs-barra" role="tablist" aria-label="Secciones de decisiones">
            {[
              {
                id: 'comprar',
                etiqueta: 'Qué comprar',
                icono: LuShoppingCart,
                conteo: totalPorComprar,
                tono: res.urgentes > 0 ? 'critico' : 'neutro',
              },
              {
                id: 'liquidar',
                etiqueta: 'Ofertas por caducidad',
                icono: LuTag,
                conteo: totalEnOfertas,
                tono: totalEnOfertas > 0 ? 'aviso' : 'neutro',
              },
              {
                id: 'escenarios',
                etiqueta: 'Simular escenarios',
                icono: LuSlidersHorizontal,
                conteo: datos.escenarios?.find((e) => e.id === escenarioActivo)?.nombre ?? 'Personalizado',
                tono: 'oro',
              },
              {
                id: 'historial',
                etiqueta: 'Fotos y fórmulas',
                icono: LuHistory,
                conteo: datos.corridasGuardadas.length,
                tono: 'neutro',
              },
            ].map((tab) => {
              const IconoTab = tab.icono;
              const activa = seccionActiva === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={activa}
                  className={`dss-tab-btn ${activa ? 'dss-tab-btn--activa' : ''}`}
                  onClick={() => setSeccionActiva(tab.id)}
                >
                  <IconoTab className="dss-tab-btn__icono" aria-hidden="true" />
                  <span>{tab.etiqueta}</span>
                  <span className={`dss-tab-btn__badge dss-tab-btn__badge--${tab.tono} numeros`}>
                    {tab.conteo}
                  </span>
                </button>
              );
            })}
          </nav>

          {/* VISTA 1: QUÉ COMPRAR (escenario rápido + tabla priorizada compacta) */}
          {seccionActiva === 'comprar' && (
            <div key="vista-comprar" className="dss-vista-etapa">
              <div className="dss-barra-escenario glass-card">
                <div className="dss-barra-escenario__fila">
                  <div className="dss-barra-escenario__pills" role="group" aria-label="Cambio rápido de escenario">
                    <span className="dss-barra-escenario__etq">Escenario:</span>
                    {datos.escenarios.map((esc) => (
                      <button
                        key={esc.id}
                        type="button"
                        className={`dss-esc-pill ${escenarioActivo === esc.id ? 'dss-esc-pill--activo' : ''}`}
                        onClick={() => aplicarEscenario(esc)}
                      >
                        {esc.nombre}
                      </button>
                    ))}
                  </div>
                  <button
                    type="button"
                    className={`dss-esc-ajustes-btn ${mostrarAjustesRapidos ? 'dss-esc-ajustes-btn--abierto' : ''}`}
                    aria-expanded={mostrarAjustesRapidos}
                    onClick={() => setMostrarAjustesRapidos((v) => !v)}
                  >
                    <LuSlidersHorizontal aria-hidden="true" />
                    <span>
                      {mostrarAjustesRapidos
                        ? 'Ocultar criterios y ajustes'
                        : pesos !== null
                          ? 'Criterios ajustados · Editar'
                          : 'Probar 4 criterios / presupuesto'}
                    </span>
                    <LuChevronDown className="dss-esc-ajustes-btn__flecha" aria-hidden="true" />
                  </button>
                </div>

                {/* Resumen siempre visible de los 4 criterios + los 5 indicadores */}
                <div className="dss-criterios-barra">
                  <div className="dss-criterios-barra__grupo">
                    <span className="dss-criterios-barra__etq">Pesos activos</span>
                    {CRITERIOS.map(({ clave, nombre }) => (
                      <span key={clave} className="dss-criterio-pill numeros">
                        {nombre} <strong>{porcentaje(ev.parametros.pesos[clave] * 100, 1)}</strong>
                      </span>
                    ))}
                  </div>
                  <div className="dss-criterios-barra__grupo">
                    <span className="dss-criterios-barra__etq">Indicadores</span>
                    <span className="dss-indicador-tag">Cobertura</span>
                    <span className="dss-indicador-tag">Rotación</span>
                    <span className="dss-indicador-tag">Brecha mín.</span>
                    <span className="dss-indicador-tag">Margen entrega</span>
                    <span className="dss-indicador-tag">Riesgo merma</span>
                  </div>
                </div>

                <div className={`dss-ajustes-colapso ${mostrarAjustesRapidos ? 'dss-ajustes-colapso--abierto' : ''}`}>
                  <div className="dss-ajustes-colapso__inner">
                    <ControlesCriterios
                      pesos={pesos ?? pesosBase}
                      pesosEfectivos={ev.parametros?.pesos}
                      alCambiarPeso={cambiarPeso}
                      alAplicarPreset={setPesos}
                    />
                    <div className="dss-parametros__grid" style={{ paddingTop: 14 }}>
                      <Campo etiqueta={`Demanda (${Math.round(factorDemanda * 100)} %)`}>
                        {(p) => (
                          <input
                            {...p}
                            type="range"
                            min="0.6"
                            max="1.6"
                            step="0.05"
                            value={factorDemanda}
                            onChange={(e) => {
                              setEscenarioActivo('personalizado');
                              setFactorDemanda(Number(e.target.value));
                            }}
                          />
                        )}
                      </Campo>

                      <Campo etiqueta="Retraso proveedor (+ días)">
                        {(p) => (
                          <input
                            {...p}
                            type="number"
                            min="0"
                            max="10"
                            className="entrada numeros"
                            value={extraEntrega}
                            onChange={(e) => {
                              setEscenarioActivo('personalizado');
                              setExtraEntrega(Math.max(0, Number(e.target.value) || 0));
                            }}
                          />
                        )}
                      </Campo>

                      <Campo etiqueta="Cobertura objetivo (días)">
                        {(p) => (
                          <input
                            {...p}
                            type="number"
                            min="2"
                            max="21"
                            className="entrada numeros"
                            value={coberturaObjetivo ?? ev.parametros.coberturaObjetivo}
                            onChange={(e) => setCoberturaObjetivo(Math.max(1, Number(e.target.value) || 7))}
                          />
                        )}
                      </Campo>

                      <Campo etiqueta="Presupuesto semanal ($ MXN)" opcional ayuda="Déjalo vacío para sin tope.">
                        {(p) => (
                          <input
                            {...p}
                            type="number"
                            min="0"
                            step="500"
                            className="entrada numeros"
                            placeholder="Ej. 15000"
                            value={presupuesto}
                            onChange={(e) => setPresupuesto(e.target.value)}
                          />
                        )}
                      </Campo>
                    </div>
                  </div>
                </div>
              </div>

              {/* Resultado rápido (Top 5): útil cuando hay 20+ productos */}
              <div className="dss-rapido-grid dss-stagger" aria-label="Resumen rápido de compra y salida">
                <section className="dss-rapido-card glass-card">
                  <header className="dss-rapido-card__cab">
                    <div>
                      <h3 className="dss-rapido-card__titulo">Qué necesito comprar</h3>
                      <p className="dss-rapido-card__sub">
                        {totalPorComprar > 0
                          ? `${topComprar.length} de ${totalPorComprar} por surtir, en orden de prioridad`
                          : 'Sin compras sugeridas en este escenario'}
                      </p>
                    </div>
                    {puede('CREAR_COMPRAS') && topComprar.length > 0 && (
                      <Link to="/compras/nueva" className="dss-foto-accion dss-foto-accion--oro">
                        Hacer pedido <LuArrowUpRight aria-hidden="true" />
                      </Link>
                    )}
                  </header>

                  {topComprar.length > 0 ? (
                    <ul className="dss-rapido-lista">
                      {topComprar.map((item, idx) => (
                        <li key={item.codigo}>
                          <button type="button" className="dss-rapido-fila" onClick={() => setDetalle(item)}>
                            <span className="dss-rapido-rank numeros">{idx + 1}</span>
                            <span className="dss-rapido-info">
                              <span className="dss-rapido-nombre">{item.descripcion}</span>
                              <span className="dss-rapido-meta">
                                {diasRedondeados(item.diasCobertura)} · Puntaje {numero(item.puntaje, 2)}
                                {!item.enPresupuesto && ' · Fuera de presupuesto'}
                              </span>
                            </span>
                            <InsigniaAccion item={item} icono={false} />
                            <span className="dss-rapido-dato numeros">
                              <strong>{cantidad(item.cantidadSugerida, item.unidadMedida)}</strong>
                              <small>{moneda(item.costoEstimado)}</small>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="dss-rapido-vacio">Sin compras urgentes necesarias por ahora.</p>
                  )}
                </section>

                <section className="dss-rapido-card glass-card">
                  <header className="dss-rapido-card__cab">
                    <div>
                      <h3 className="dss-rapido-card__titulo">
                        {modoRapidoSalida === 'sacar' ? 'Qué necesito sacar' : 'Productos más vendidos'}
                      </h3>
                      <p className="dss-rapido-card__sub">
                        {modoRapidoSalida === 'sacar'
                          ? 'Productos con exceso respecto a su vida útil para ofertar'
                          : `Hasta 5 productos por cantidad vendida en los últimos ${ev.parametros.ventanaDias} días del corte`}
                      </p>
                    </div>
                    <div className="dss-kpi-toggle" role="tablist" aria-label="Alternar vista de salida o más vendidos">
                      <button
                        type="button"
                        role="tab"
                        aria-selected={modoRapidoSalida === 'sacar'}
                        className={`dss-kpi-toggle__btn ${modoRapidoSalida === 'sacar' ? 'dss-kpi-toggle__btn--activo' : ''}`}
                        onClick={() => setModoRapidoSalida('sacar')}
                      >
                        Por sacar ({topPorSacar.length})
                      </button>
                      <button
                        type="button"
                        role="tab"
                        aria-selected={modoRapidoSalida === 'vendidos'}
                        className={`dss-kpi-toggle__btn ${modoRapidoSalida === 'vendidos' ? 'dss-kpi-toggle__btn--activo' : ''}`}
                        onClick={() => setModoRapidoSalida('vendidos')}
                      >
                        Más vendidos
                      </button>
                    </div>
                  </header>

                  {modoRapidoSalida === 'sacar' ? (
                    topPorSacar.length > 0 ? (
                      <>
                        <ul className="dss-rapido-lista">
                          {topPorSacar.map((item, idx) => (
                            <li key={item.codigo}>
                              <button type="button" className="dss-rapido-fila" onClick={() => setDetalle(item)}>
                                <span className="dss-rapido-rank dss-rapido-rank--aviso numeros">{idx + 1}</span>
                                <span className="dss-rapido-info">
                                  <span className="dss-rapido-nombre">{item.descripcion}</span>
                                  <span className="dss-rapido-meta">
                                    Vida útil {item.vidaUtilDias} d · Stock dura {diasRedondeados(item.diasCobertura, { corto: true })}
                                  </span>
                                </span>
                                <Insignia tono={NIVEL_LIQ_META[item.liquidacion?.nivel]?.tono ?? 'aviso'} icono={false}>
                                  {NIVEL_LIQ_META[item.liquidacion?.nivel]?.etiqueta ?? 'Riesgo merma'}
                                </Insignia>
                                <span className="dss-rapido-dato numeros">
                                  <strong style={{ color: 'var(--success-text)' }}>
                                    {item.liquidacion ? moneda(item.liquidacion.recuperacionEstimada) : '—'}
                                  </strong>
                                  <small>
                                    {item.liquidacion ? `a ${moneda(item.liquidacion.precioSugerido)}` : 'Promover salida'}
                                  </small>
                                </span>
                              </button>
                            </li>
                          ))}
                        </ul>
                        <div className="dss-rapido-pie">
                          <Boton variante="fantasma" talla="chico" icono={LuTag} onClick={() => setSeccionActiva('liquidar')}>
                            Ver ofertas por caducidad
                          </Boton>
                        </div>
                      </>
                    ) : (
                      <p className="dss-rapido-vacio">
                        Ningún producto necesita liquidarse ahora. Cambia a «Más vendidos» para ver los de mayor rotación.
                      </p>
                    )
                  ) : topMasVendidos.length > 0 ? (
                    <ul className="dss-rapido-lista">
                      {topMasVendidos.map((item, idx) => (
                        <li key={item.codigo}>
                          <button type="button" className="dss-rapido-fila" onClick={() => setDetalle(item)}>
                            <span className="dss-rapido-rank dss-rapido-rank--ok numeros">{idx + 1}</span>
                            <span className="dss-rapido-info">
                              <span className="dss-rapido-nombre">{item.descripcion}</span>
                              <span className="dss-rapido-meta">
                                Stock {cantidad(item.existencia, item.unidadMedida)} · Cubre {diasRedondeados(item.diasCobertura, { corto: true })}
                              </span>
                            </span>
                            <InsigniaAccion item={item} icono={false} />
                            <span className="dss-rapido-dato numeros">
                              <strong>{cantidad(item.unidadesVendidas, item.unidadMedida)}</strong>
                              <small>Vendidos</small>
                            </span>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="dss-rapido-vacio">Aún no hay ventas suficientes para ordenar los más vendidos.</p>
                  )}
                </section>
              </div>

              {/* Filtros de la tabla de priorización */}
              <div className="filtros filtros--columna">
                <div className="filtros__fila">
                  <Buscador valor={busqueda} alCambiar={setBusqueda} etiqueta="Buscar producto" placeholder="Producto, código o proveedor" className="filtros__buscador" />
                  <Segmentado
                    etiqueta="Prioridad"
                    valor={filtroPrioridad}
                    alCambiar={setFiltroPrioridad}
                    opciones={[
                      { valor: 'todos', etiqueta: 'Todos', conteo: res.total },
                      { valor: 'critica', etiqueta: 'Crítica', conteo: res.critica },
                      { valor: 'alta', etiqueta: 'Alta', conteo: res.alta },
                      { valor: 'media', etiqueta: 'Media', conteo: res.media },
                      { valor: 'baja', etiqueta: 'Bien surtido', conteo: res.baja },
                      { valor: 'sobreabastecido', etiqueta: 'Riesgo merma', conteo: res.sobreabastecido },
                      { valor: 'insuficientes', etiqueta: 'Sin datos', conteo: res.insuficientes },
                    ]}
                  />
                </div>
              </div>

              {/* Tabla de recomendaciones explicables */}
              <Panel
                titulo="Qué conviene comprar (ordenado por urgencia)"
                descripcion='Primero aparecen los productos que se acaban antes. Haz clic en cualquier fila o en "¿Por qué?" para ver la explicación completa.'
              >
                <Tabla
                  etiqueta="Recomendaciones de reabastecimiento"
                  clave="codigo"
                  cargando={cargando}
                  filas={visibles}
                  alAbrir={(r) => setDetalle(r)}
                  porPagina={12}
              columnas={[
                {
                  clave: 'descripcion', titulo: 'Producto', ordenable: true,
                  render: (r) => (
                    <span className="celda-doble">
                      <span style={{ fontWeight: 500 }}>{r.descripcion}</span>
                      <span className="celda-doble__detalle">
                        #{r.codigo} · {r.proveedorPrincipal}
                        {r.entregaImputada ? ' · entrega estimada' : ''}
                      </span>
                    </span>
                  ),
                },
                {
                  clave: 'prioridad', titulo: 'Acción',
                  render: (r) => <InsigniaAccion item={r} />,
                },
                {
                  clave: 'existencia', titulo: 'Tienes hoy', ordenable: true, alinear: 'der',
                  render: (r) => (
                    <span className="celda-doble" style={{ alignItems: 'flex-end' }}>
                      <span className="numeros" style={{ fontWeight: 500 }}>{cantidad(r.existencia, r.unidadMedida)}</span>
                      <span
                        className="celda-doble__detalle numeros"
                        style={
                          r.existencia <= 0
                            ? { color: 'var(--danger-text)' }
                            : r.existencia < r.stockMinimo
                              ? { color: 'var(--accent-bright)' }
                              : undefined
                        }
                      >
                        {r.existencia <= 0
                          ? 'Agotado'
                          : r.existencia < r.stockMinimo
                            ? `Bajo el mínimo (${r.stockMinimo})`
                            : `Mínimo: ${r.stockMinimo}`}
                      </span>
                    </span>
                  ),
                },
                {
                  clave: 'demandaDiaria', titulo: 'Se vende / día', ordenable: true, alinear: 'der',
                  render: (r) => (
                    <span className="celda-doble" style={{ alignItems: 'flex-end' }}>
                      <span className="numeros">
                        {r.demandaDiaria > 0
                          ? `${r.demandaDiaria.toFixed(2)} ${abreviaturaUnidad(r.unidadMedida)} / día`
                          : 'Sin ventas'}
                      </span>
                      <span className="celda-doble__detalle numeros">
                        {r.diasConVentas > 0
                          ? `${r.diasConVentas} de ${ev.parametros.ventanaDias} días`
                          : 'Sin movimiento reciente'}
                      </span>
                    </span>
                  ),
                },
                {
                  clave: 'diasCobertura', titulo: 'Alcanza para', ordenable: true, alinear: 'der',
                  render: (r) => (
                    <span className="celda-doble" style={{ alignItems: 'flex-end' }}>
                      <span className="numeros" style={{ fontWeight: 500 }}>
                        {r.diasCobertura !== null ? diasRedondeados(r.diasCobertura, { capital: true }) : 'Sin ventas'}
                      </span>
                      <span
                        className="celda-doble__detalle numeros"
                        style={
                          r.prioridad !== 'insuficientes' && r.margenEntrega !== null && r.margenEntrega < 0
                            ? { color: 'var(--danger-text)' }
                            : r.riesgoMerma
                              ? { color: 'var(--accent-bright)' }
                              : undefined
                        }
                      >
                        {r.prioridad === 'insuficientes'
                          ? `Vida útil: ${r.vidaUtilDias} d`
                          : r.margenEntrega !== null && r.margenEntrega < 0
                            ? `${textoFaltaDias(r.margenEntrega, { corto: true, capital: true })} antes del surtido`
                            : r.riesgoMerma
                              ? `Supera vida útil (${r.vidaUtilDias} d)`
                              : r.margenEntrega !== null
                                ? `Sobra ${margenRedondeado(r.margenEntrega, { corto: true })} · entrega ${r.diasEntregaEfectivos} d`
                                : `Vida útil: ${r.vidaUtilDias} d`}
                      </span>
                    </span>
                  ),
                },
                {
                  clave: 'puntaje', titulo: 'Puntaje', ordenable: true, alinear: 'der',
                  render: (r) => (r.puntaje !== null ? (
                    <span className="dss-urgencia-celda">
                      <span className="dss-urgencia-celda__valor numeros">
                        <strong>{Math.round(r.puntaje)}</strong>
                        <span className="texto-3"> / 100</span>
                      </span>
                      <span className="dss-urgencia-celda__pista" aria-hidden="true">
                        <span
                          className={`dss-urgencia-celda__barra ${
                            r.puntaje >= 70
                              ? 'dss-urgencia-celda__barra--alta'
                              : r.puntaje >= 40
                                ? 'dss-urgencia-celda__barra--media'
                                : 'dss-urgencia-celda__barra--baja'
                          }`}
                          style={{ width: `${r.puntaje}%` }}
                        />
                      </span>
                    </span>
                  ) : <span className="texto-3">—</span>),
                },
                {
                  clave: 'cantidadSugerida', titulo: 'Qué comprar', ordenable: true, alinear: 'der',
                  render: (r) => (r.cantidadSugerida > 0 ? (
                    <span className="celda-doble" style={{ alignItems: 'flex-end' }}>
                      <strong className="numeros" style={{ color: 'var(--accent-bright)' }}>
                        {cantidad(r.cantidadSugerida, r.unidadMedida)}
                      </strong>
                      <span className="celda-doble__detalle numeros">
                        ≈ {moneda(r.costoEstimado)}
                        {!r.enPresupuesto && <span style={{ color: 'var(--danger-text)', marginLeft: 6 }}>· Fuera presup.</span>}
                      </span>
                    </span>
                  ) : (
                    <span className="celda-doble" style={{ alignItems: 'flex-end' }}>
                      <span className="texto-2">
                        {r.prioridad === 'insuficientes' ? 'Sin sugerencia' : 'No comprar'}
                      </span>
                      <span className="celda-doble__detalle">
                        {r.prioridad === 'sobreabastecido'
                          ? 'Promover salida'
                          : r.prioridad === 'insuficientes'
                            ? 'Pocas ventas'
                            : r.limitadaPorVidaUtil ? 'Tope por vida útil' : 'Stock suficiente'}
                      </span>
                    </span>
                  )),
                },
                {
                  clave: 'porque', titulo: 'Detalle', alinear: 'der',
                  render: (r) => (
                    <Boton variante="fantasma" talla="chico" icono={LuCircleHelp} onClick={() => setDetalle(r)}>
                      ¿Por qué?
                    </Boton>
                  ),
                },
              ]}
              vacio={<Vacio icono={LuShieldAlert} titulo="No hay productos en esta categoría" />}
            />
          </Panel>
            </div>
          )}

          {/* VISTA 2: PLAN DE LIQUIDACIÓN POR MERMA */}
          {seccionActiva === 'liquidar' && (
            <div key="vista-liquidar" className="dss-vista-etapa">
              <OfertasCaducidad lotes={lotesParaRevisar}>
                <PanelLiquidacionMerma
                  recomendaciones={recomendaciones}
                  preciosAplicados={preciosAplicados}
                  alAbrirDetalle={(item) => setDetalle(item)}
                />
              </OfertasCaducidad>
            </div>
          )}

          {/* VISTA 3: SIMULADOR Y COMPARADOR DE ESCENARIOS */}
          {seccionActiva === 'escenarios' && (
            <div key="vista-escenarios" className="dss-vista-etapa">
              <Panel
                titulo="Comparador de escenarios"
                descripcion="Compara cómo cambian las prioridades y el presupuesto ante aumentos de venta o retrasos de proveedores."
                acciones={
                  <Boton variante="secundario" talla="chico" icono={LuShoppingCart} onClick={() => setSeccionActiva('comprar')}>
                    Ver tabla con este escenario
                  </Boton>
                }
              >
                <div className="dss-escenarios dss-stagger">
                  {datos.escenarios.map((esc) => {
                    const activo = escenarioActivo === esc.id;
                    return (
                      <button
                        key={esc.id}
                        type="button"
                        className={`dss-escenario ${activo ? 'dss-escenario--activo' : ''}`}
                        onClick={() => aplicarEscenario(esc)}
                      >
                        <div className="dss-escenario__cabecera">
                          <span className="dss-escenario__titulo">{esc.nombre}</span>
                          {esc.cambiosPrioridad.length > 0 && (
                            <Insignia tono="aviso" icono={false}>{esc.cambiosPrioridad.length} cambios</Insignia>
                          )}
                        </div>
                        <p className="dss-escenario__desc">{esc.descripcion}</p>
                        <div className="dss-escenario__metricas">
                          <div>
                            <span className="dss-escenario__etq">Urgentes</span>
                            <strong className="numeros">{esc.resumen.urgentes}</strong>
                          </div>
                          <div>
                            <span className="dss-escenario__etq">Pedido total</span>
                            <strong className="numeros">{monedaRedonda(esc.resumen.montoSugerido)}</strong>
                          </div>
                          {esc.resumen.presupuesto !== null && (
                            <div>
                              <span className="dss-escenario__etq">Sin cubrir</span>
                              <strong className="numeros" style={{ color: esc.resumen.fueraPresupuesto > 0 ? 'var(--danger-text)' : 'var(--success-text)' }}>
                                {esc.resumen.fueraPresupuesto}
                              </strong>
                            </div>
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>

                <div className="dss-parametros">
                  <div className="dss-parametros__titulo">
                    <LuSlidersHorizontal aria-hidden="true" />
                    <span>Simular supuestos personalizados</span>
                  </div>
                  <div className="dss-parametros__grid">
                    <Campo etiqueta={`Demanda (${Math.round(factorDemanda * 100)} %)`}>
                      {(p) => (
                        <input
                          {...p}
                          type="range"
                          min="0.6"
                          max="1.6"
                          step="0.05"
                          value={factorDemanda}
                          onChange={(e) => {
                            setEscenarioActivo('personalizado');
                            setFactorDemanda(Number(e.target.value));
                          }}
                        />
                      )}
                    </Campo>

                    <Campo etiqueta="Retraso proveedor (+ días)">
                      {(p) => (
                        <input
                          {...p}
                          type="number"
                          min="0"
                          max="10"
                          className="entrada numeros"
                          value={extraEntrega}
                          onChange={(e) => {
                            setEscenarioActivo('personalizado');
                            setExtraEntrega(Math.max(0, Number(e.target.value) || 0));
                          }}
                        />
                      )}
                    </Campo>

                    <Campo etiqueta="Cobertura objetivo (días)">
                      {(p) => (
                        <input
                          {...p}
                          type="number"
                          min="2"
                          max="21"
                          className="entrada numeros"
                          value={coberturaObjetivo ?? ev.parametros.coberturaObjetivo}
                          onChange={(e) => setCoberturaObjetivo(Math.max(1, Number(e.target.value) || 7))}
                        />
                      )}
                    </Campo>

                    <Campo etiqueta="Presupuesto semanal ($ MXN)" opcional ayuda="Déjalo vacío para sin tope.">
                      {(p) => (
                        <input
                          {...p}
                          type="number"
                          min="0"
                          step="500"
                          className="entrada numeros"
                          placeholder="Ej. 15000"
                          value={presupuesto}
                          onChange={(e) => setPresupuesto(e.target.value)}
                        />
                      )}
                    </Campo>
                  </div>

                  <div style={{ marginTop: 18 }}>
                    <ControlesCriterios
                      pesos={pesos ?? pesosBase}
                      pesosEfectivos={ev.parametros?.pesos}
                      alCambiarPeso={cambiarPeso}
                      alAplicarPreset={setPesos}
                    />
                  </div>
                </div>
              </Panel>
            </div>
          )}

          {/* VISTA 4: FOTOS GUARDADAS Y FÓRMULAS */}
          {seccionActiva === 'historial' && (
            <div key="vista-historial" className="dss-vista-etapa">
              <div className="reportes__rejilla reportes__rejilla--par">
                <Panel
                  titulo="Fotos de decisión guardadas"
                  descripcion="Haz clic en cualquier foto para ver qué productos recomendó, compararla contra hoy o volver a cargar sus parámetros."
                >
                  {datos.corridasGuardadas.length ? (
                    <ul className="dss-fotos-lista dss-stagger">
                      {datos.corridasGuardadas.map((c) => (
                        <li key={c.id} className="dss-foto-fila">
                          <button
                            type="button"
                            className="dss-foto-fila__main"
                            onClick={() => setFotoActivaId(c.id)}
                          >
                            <span className="dss-foto-fila__texto">
                              <span className="dss-foto-fila__titulo">
                                #{c.id} · {c.escenario}
                                {c.presupuesto !== null && (
                                  <span className="dss-foto-fila__tag numeros">Tope {monedaRedonda(c.presupuesto)}</span>
                                )}
                              </span>
                              <span className="dss-foto-fila__meta">
                                {fechaHora(c.fechaHora)} · {c.ejecutadoPor} · {c.totalCritica + c.totalAlta} urgentes · Demanda {Math.round(c.factorDemanda * 100)} %
                                {c.extraEntrega > 0 ? ` · +${c.extraEntrega} d entrega` : ''}
                              </span>
                            </span>
                            <span className="dss-foto-fila__monto numeros">{monedaRedonda(c.montoSugerido)}</span>
                          </button>

                          <div className="dss-foto-fila__acciones">
                            <button
                              type="button"
                              className="dss-foto-accion"
                              title="Ver productos de esta foto"
                              onClick={() => setFotoActivaId(c.id)}
                            >
                              <LuEye aria-hidden="true" /> Ver
                            </button>
                            <button
                              type="button"
                              className="dss-foto-accion dss-foto-accion--oro"
                              title="Volver a cargar estos supuestos en el simulador"
                              onClick={() => aplicarParametrosDeFoto(c)}
                            >
                              <LuRotateCcw aria-hidden="true" /> Aplicar
                            </button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <Vacio titulo="Aún no hay fotos guardadas">
                      Pulsa «Guardar foto DSS» arriba para registrar el escenario actual y poder consultarlo o compararlo después.
                    </Vacio>
                  )}
                </Panel>

                <Panel titulo="Fórmulas de indicadores" descripcion="Cómo se calcula cada métrica a partir del inventario y las ventas recientes">
                  <ul className="lista-movimientos">
                    {datos.definicionIndicadores.map((ind) => (
                      <li key={ind.id}>
                        <div className="lista-movimientos__fila">
                          <span>
                            <span className="lista-movimientos__titulo">{ind.nombre}</span>
                            <span className="lista-movimientos__detalle">
                              <span className="codigo-mono">{ind.formula}</span> · {ind.notas}
                            </span>
                          </span>
                        </div>
                      </li>
                    ))}
                  </ul>
                </Panel>
              </div>
            </div>
          )}
        </div>
      )}

      <ModalPorQue
        item={detalle}
        parametros={ev?.parametros}
        fechaCorte={datos?.fechaCorte}
        puedeComprar={puede('CREAR_COMPRAS')}
        alAplicarOferta={
          puede('EDITAR_PRODUCTOS') && detalle?.liquidacion?.descuentoPesos > 0
          && detalle.liquidacion.precioSugerido > 0 && preciosAplicados[detalle.codigo] !== detalle.precioV
            ? aplicarPrecioLiquidacion
            : null
        }
        aplicandoOferta={Boolean(detalle && aplicandoCodigo === detalle.codigo)}
        alCerrar={() => setDetalle(null)}
      />

      <ModalFotoDss
        fotoId={fotoActivaId}
        resumenActual={res}
        alCerrar={() => setFotoActivaId(null)}
        alAplicarParametros={aplicarParametrosDeFoto}
      />
    </div>
  );
}
