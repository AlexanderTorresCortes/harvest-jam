import { useState } from 'react';
import { LuEye } from 'react-icons/lu';
import { cantidad, fecha, fechaCorta, moneda, plural } from '../formato.js';
import { Modal } from './dialogos.jsx';
import { Boton, Insignia, Paginacion, Panel, Segmentado, Vacio } from './ui.jsx';

export default function OfertasCaducidad({ lotes, children }) {
  const [vista, setVista] = useState('proximos');
  const [detalleId, setDetalleId] = useState(null);
  const [pagina, setPagina] = useState(1);
  const proximos = lotes.filter((lote) => lote.diasRestantes >= 0);
  const pasados = lotes.filter((lote) => lote.diasRestantes < 0);
  const recuperable = proximos.reduce((total, lote) => total + (lote.recuperable ?? 0), 0);
  const filas = (vista === 'proximos' ? proximos : pasados).map((lote) => ({
    ...lote,
    id: `${lote.folio}-${lote.codigo}`,
  }));
  const detalle = filas.find((lote) => lote.id === detalleId);
  const porPagina = 6;
  const paginaVisible = Math.min(pagina, Math.max(1, Math.ceil(filas.length / porPagina)));
  const primeraFila = (paginaVisible - 1) * porPagina;

  return (
    <>
      <Segmentado
        etiqueta="Tipos de alerta de caducidad"
        valor={vista}
        alCambiar={(valor) => {
          setVista(valor);
          setDetalleId(null);
          setPagina(1);
        }}
        opciones={[
          { valor: 'proximos', etiqueta: 'Por caducar', conteo: proximos.length },
          { valor: 'pasados', etiqueta: 'Fecha estimada superada', conteo: pasados.length },
          { valor: 'excedentes', etiqueta: 'Ofertas por excedente' },
        ]}
      />
      {vista === 'excedentes' ? children : (
        <Panel
          titulo={vista === 'proximos' ? 'Caducidad estimada en los próximos 3 días' : 'Fecha estimada superada'}
          descripcion="Fecha de entrada más vida útil. Verifica la frescura del lote antes de vender."
        >
          {vista === 'proximos' && (
            <div className="dss-liq-controles">
              <span className="dss-liq-chip dss-liq-chip--ok numeros">
                Recuperable a precio actual <strong>{moneda(recuperable)}</strong>
              </span>
            </div>
          )}
          {filas.length ? (
            <>
              <div className="dss-liq-grid" role="group" aria-label="Lotes con alerta de caducidad estimada">
                {filas.slice(primeraFila, primeraFila + porPagina).map((l) => (
                  <article key={l.id} className={`dss-liq-card dss-liq-card--${l.diasRestantes <= 0 ? 'remate' : 'rapida'}`}>
                    <div className="dss-liq-card__top">
                      <div className="dss-liq-card__identidad">
                        <h3 className="dss-liq-card__nombre">{l.descripcion}</h3>
                        <span className="dss-liq-card__meta">{cantidad(l.cantidadEstimada, l.unidadMedida)} en stock estimado</span>
                      </div>
                      <Insignia tono={l.diasRestantes <= 0 ? 'critico' : 'aviso'} icono={false}>
                        {l.diasRestantes === 0 ? 'Vence hoy' : fechaCorta(l.fechaEstimada)}
                      </Insignia>
                    </div>
                    <div className="dss-liq-recuperable-fila numeros">
                      {l.recuperable === null ? (
                        <span>{l.diasRestantes < 0 ? 'Verificar el lote' : 'Precio menor al costo de entrada'}</span>
                      ) : (
                        <><span>Recuperable</span><strong>{moneda(l.recuperable)}</strong></>
                      )}
                    </div>
                    <div className="dss-liq-acciones">
                      <Boton variante="secundario" talla="chico" icono={LuEye}
                        aria-label={`Detalles de ${l.descripcion}, compra ${l.folio}`} onClick={() => setDetalleId(l.id)}>
                        Detalles
                      </Boton>
                    </div>
                  </article>
                ))}
              </div>
              {filas.length > porPagina && (
                <div className="dss-liq-paginacion">
                  <Paginacion pagina={paginaVisible} limite={porPagina} total={filas.length} alCambiar={setPagina} />
                </div>
              )}
            </>
          ) : (
            <Vacio titulo="Sin lotes para esta fecha estimada" />
          )}
        </Panel>
      )}
      <Modal
        abierto={Boolean(detalle)}
        alCerrar={() => setDetalleId(null)}
        titulo={detalle ? `Detalles de ${detalle.descripcion}` : ''}
        descripcion={detalle ? `Compra #${detalle.folio}${detalle.lote === null ? '' : ` · Lote ${detalle.lote}`}` : undefined}
        pie={<Boton onClick={() => setDetalleId(null)}>Cerrar</Boton>}
      >
        {detalle && (
          <>
            <dl className="datos-en-linea">
              <div><dt>Fecha de entrada</dt><dd>{fecha(detalle.fechaCompra)}</dd></div>
              <div><dt>Vida útil</dt><dd>{plural(detalle.vidaUtilDias, 'día', 'días')}</dd></div>
              <div><dt>Caducidad estimada</dt><dd>{fecha(detalle.fechaEstimada)}</dd></div>
              <div><dt>Cantidad de entrada</dt><dd>{cantidad(detalle.cantidadRecibida, detalle.unidadMedida)}</dd></div>
              <div><dt>Cantidad restante estimada</dt><dd>{cantidad(detalle.cantidadEstimada, detalle.unidadMedida)}</dd></div>
              <div><dt>Costo unitario de entrada</dt><dd>{moneda(detalle.costo)}</dd></div>
              <div><dt>Precio unitario en caja</dt><dd>{moneda(detalle.precioVenta)}</dd></div>
            </dl>
            <p className="texto-2">
              {detalle.diasRestantes < 0
                ? 'La fecha estimada ya pasó. Revisa si corresponde retirar el lote.'
                : detalle.recuperable === null
                  ? 'El precio en caja está por debajo del costo de entrada.'
                  : `Puedes recuperar hasta ${moneda(detalle.recuperable)} si vendes la cantidad restante al precio en caja.`}
              {' '}La cantidad supone que salen primero las entradas más antiguas.
            </p>
          </>
        )}
      </Modal>
    </>
  );
}
