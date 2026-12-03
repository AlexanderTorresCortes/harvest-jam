# Harvest JAM 2.0

Sistema web de gestión para frutería (Node.js + Express + React + PostgreSQL) que integra punto de venta, compras e inventario, catálogos de productos, clientes, proveedores y empleados, reportes y auditoría con permisos por rol, **extendido con un motor ETL trazable y un módulo de Apoyo a Decisiones (DSS) para el reabastecimiento inteligente de productos perecederos**.

> **Asignatura:** Desarrollo de Software para la Toma de Decisiones  
> **Modalidad:** A. Integración en proyecto existente  
> **Decisión apoyada:** _¿Qué productos perecederos conviene reabastecer esta semana, en qué cantidad sugerida, con qué prioridad y bajo qué escenario de demanda o presupuesto?_

---

## Integrantes

1. Mendoza Duran Juan Francisco
2. Caballero García Nayeli Itzel
3. Martinez Miguel Jonathan Eliezer
4. Torres Cortés Alexander Jassiel
5. _[Completar nombre]_
6. _[Completar nombre]_

---

## Separación: sistema preexistente vs. módulo nuevo (ETL + DSS)

| Capa                     | Preexistente en Harvest JAM 2.0                                                   | Desarrollado para Toma de Decisiones                                                                                                                                                                                    |
| ------------------------ | --------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Base de datos**        | Esquema operativo `fruteria` (13 tablas, 18 funciones, 15 triggers y roles base). | Esquema analítico aislado `etl` en [`base-de-datos/07_dss.sql`](base-de-datos/07_dss.sql) (9 tablas, 6 índices y permisos `GRANT`/`REVOKE`).                                                                            |
| **Fuentes externas**     | No existían.                                                                      | 2 archivos CSV simulados en `datos-externos/` (`parametros_producto.csv` y `tiempos_entrega_proveedor.csv`) con anomalías controladas.                                                                                  |
| **Servidor (`server/`)** | Rutas CRUD, sesiones, reportes descriptivos y auditoría.                          | Motor ETL (`src/etl/`), motor DSS (`src/dss/`), DAO analítico (`src/dao/dss.js`), endpoints `/api/etl` y `/api/dss`, permisos `VER_ETL`/`EJECUTAR_ETL`/`VER_DSS`/`EJECUTAR_DSS` y pruebas unitarias (`server/test/`). |
| **Interfaz (`client/`)** | Punto de venta (`/vender`), ventas, compras, catálogos, reportes y auditoría.     | Pantallas **Bitácora ETL** (`/etl`) y **Decisiones** (`/decisiones`) con 5 indicadores, 4 escenarios, simulación de presupuesto, modal _«¿Por qué?»_ y guardado de fotos DSS.                                           |

---

## Requisitos previos

- **Node.js** `20.19` o superior (con `npm`)
- **PostgreSQL** `13` o superior en ejecución (probado con 16)

---

## Instalación y ejecución paso a paso

1. **Instalar dependencias** (servidor y cliente vía `npm workspaces`):

   ```bash
   npm install
   ```

2. **Configurar variables de entorno:** copia `.env.example` como `.env` en la raíz del proyecto y ajusta `PGADMIN_PASSWORD` (y puerto/host si aplica):

   ```bash
   cp .env.example .env
   ```

3. **Preparar la base de datos (`TBD`):**
   - **Instalación completa desde cero** (crea `TBD` y ejecuta de `01_tablas.sql` a `07_dss.sql` con datos de demostración):
     ```bash
     npm run db:setup
     ```
     _(Usa `npm run db:setup -- --reiniciar` para borrar y recrear el esquema `fruteria`, o `-- --sin-simulados` para omitir `06_datos_simulados.sql`.)_
   - **Si la base `TBD` ya existe** y solo deseas agregar el esquema `etl` sin borrar datos operativos:
     ```bash
     npm run dss:init
     ```

4. **Ejecutar el proceso ETL** (si usaste `db:setup`):

   ```bash
   npm run etl
   ```

   _(Para probar limpieza y cuarentena con datos inválidos sin afectar las tablas limpias: `npm run etl:prueba`.)_

5. **Levantar la aplicación en modo desarrollo:**

   ```bash
   npm run dev
   ```

   - **Interfaz web:** http://localhost:5173
   - **API REST:** http://localhost:3001

6. **Ejecutar las pruebas unitarias automatizadas (ETL y DSS, sin BD):**

   ```bash
   npm test
   ```

7. **Modo producción (opcional):**
   ```bash
   npm run build
   npm start
   ```
   Express sirve tanto `/api/*` como la interfaz compilada (`client/dist`) en http://localhost:3001.

## Probar las vistas de la frutería

- En **Decisiones → Qué comprar**, abre **Probar 4 criterios / presupuesto**. Cambia entre **Más vendidos** y **Mayor ganancia** para ver cómo se reordenan productos de la misma prioridad. La vista inicial muestra hasta cinco compras sugeridas y permite alternar entre **Por sacar** y **Más vendidos**.
- Después de registrar una compra, vuelve a **Decisiones** para ver el stock actual y el pedido recalculado. Si la compra cubre la necesidad, el producto sale de la lista de pedidos. Una compra parcial puede dejar una cantidad pendiente. Los cambios en la demanda histórica o en los parámetros del modelo se incorporan con **Ejecutar ETL**.
- **Ofertas por caducidad → Por caducar** muestra lotes cuya fecha estimada cae entre hoy y los próximos tres días. **Detalles** muestra la fecha de entrada, la vida útil, la cantidad restante estimada y el dinero recuperable al precio actual. **Fecha estimada superada** reúne lotes que deben verificarse. **Ofertas por excedente** conserva las rebajas sugeridas por exceso de stock.
- **Reportes** muestra ventas y ganancia bruta estimada de hoy, hasta cinco productos por importe vendido y el stock bajo por color. Para un rol con permiso de compras, **Pedir** abre el formulario con ese producto seleccionado.
- **Bitácora ETL → Probar datos inválidos** muestra los rechazos y las correcciones del lote de prueba. El [manual ETL](docs/MANUAL_FUNCIONAMIENTO_ETL.md) incluye ejemplos de CSV y pasos de recuperación ante errores de archivo o conexión.

---

## Usuarios de prueba (datos ficticios)

La contraseña de todas las cuentas de demostración locales es **`12345`**:

| Usuario             | Rol PostgreSQL   | Acceso al módulo ETL / DSS                                                            |
| ------------------- | ---------------- | ------------------------------------------------------------------------------------- |
| `francisco_mendoza` | `administrador`  | Acceso total (`/etl`, ejecutar ETL y modo prueba, `/decisiones` y guardar fotos DSS). |
| `robert_de_niro`    | `gerente`        | Lectura de `/etl`, acceso completo a `/decisiones` y guardar fotos DSS.               |
| `ricardo_valencia`  | `comprador`      | Acceso a `/decisiones` y guardar fotos DSS (sin acceso a `/etl`).                     |
| `laura_perez`       | `contador`       | Solo lectura en `/etl` y `/decisiones`.                                               |
| `manuel_gomez`      | `cajero`         | **Sin acceso** a `/etl` ni a `/decisiones` (útil para comprobar el bloqueo por rol).  |
| `juan_gonzales`     | `admin_clientes` | **Sin acceso** a `/etl` ni a `/decisiones`.                                           |

> **Transparencia de datos:** Los registros del punto de venta (`05_datos.sql`, `06_datos_simulados.sql`) son ficticios de demostración y los archivos de `datos-externos/` son datos simulados identificados así en la interfaz. El módulo DSS apoya al decisor con evidencia pero **nunca registra compras automáticamente**.
