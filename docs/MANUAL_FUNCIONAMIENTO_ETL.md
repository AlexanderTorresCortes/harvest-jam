# Manual Simple del ETL · Harvest JAM

> **Para el equipo:** Este documento explica, en palabras sencillas, cómo funciona el ETL de Harvest JAM, qué tablas y archivos usa y cómo defender cada parte en la presentación final.

---

## 1. Glosario rápido (7 conceptos en una frase)

- **ETL:** Proceso de 3 pasos (**Extraer**, **Transformar** y **Cargar**) que toma los datos del sistema de caja, los limpia y los deja listos para analizar decisiones.
- **Extracción:** Leer los datos originales desde las tablas del POS (`fruteria.*`) sin modificarlos.
- **Transformación:** Limpiar, corregir y validar esos datos (quitar espacios, unificar unidades, detectar errores) y calcular indicadores.
- **Carga:** Guardar los datos ya limpios en tablas aparte para que el módulo de decisión los use.
- **Bitácora:** Historial donde queda anotado qué hizo el ETL, cuándo corrió y qué cambió en cada dato (antes → después).
- **Cuarentena:** Tabla aparte donde se guardan los datos inválidos o rotos para que no arruinen los cálculos.
- **Idempotencia:** Garantía de que, si corres el ETL dos veces seguidas con los mismos datos, obtienes exactamente el mismo resultado y sin duplicados.

---

## 2. La Regla de Oro

**El ETL solo LEE del POS (`fruteria.*`) y ESCRIBE en un esquema aparte (`etl.*`). Nunca modifica ni borra datos del punto de venta.**

> **Cómo explicarlo en la defensa:** *"Separamos las tablas de caja de las tablas de análisis para que cualquier limpieza, prueba o error del ETL jamás afecte las ventas ni el inventario real de la frutería."*

---

## 3. ¿Cómo funciona paso a paso?

```mermaid
flowchart LR
    A["1. Fuentes\nPOS (fruteria.*) +\n2 CSV en datos-externos/"] --> B["2. Extracción\n(Solo lectura)"]
    B --> C["3. Limpieza, Imputación\ny Validación\n(L1–L4, I1 y V1–V4)"]
    C -- "Dato inválido" --> D["Cuarentena\n(etl.rechazos)"]
    C -- "Dato válido" --> E["4. Carga limpia\n(etl.parametros_producto,\netl.venta_limpia y\netl.resumen_producto)"]
    C & E --> F["Bitácora\n(etl.corridas y\netl.cambios)"]
    F --> G["Pantalla /etl\n(Vista estilo Auditoría)"]
    E --> H["Módulo de Decisión /decisiones\n(Prioridad, escenarios y fotos DSS)"]
```

El ETL tiene solo **2 modos de ejecución**:

1. **Modo `completo` (el normal):** Lee los datos reales de `fruteria.*`, los limpia, valida, vacía las tablas limpias anteriores y vuelve a llenarlas desde cero dentro de una sola transacción.
   > **Cómo explicarlo en la defensa:** *"En lugar de lógica complicada para detectar cambios uno por uno, el ETL reconstruye las tablas limpias desde cero cada vez que corre. Así siempre reflejan la realidad exacta del POS y nunca duplican datos."*
2. **Modo `prueba` (para la demostración):** Procesa un pequeño paquete de **datos sucios e inválidos inventados a propósito** (por ejemplo, una cantidad negativa o una fecha del futuro) sin tocar las tablas reales ni ensuciar los indicadores. Solo guarda lo que pasó en la bitácora y en cuarentena para verlo en pantalla.
   > **Cómo explicarlo en la defensa:** *"El modo de prueba nos permite demostrar en vivo cómo el ETL limpia un dato sucio y rechaza un dato inválido sin alterar los datos reales del negocio."*

### Cómo seguir un registro del CSV a Decisiones

1. El ETL lee el catálogo, los proveedores y los renglones vendidos en `fruteria` junto con los CSV de `datos-externos/`. Para el stock mínimo, la vida útil y el plazo de entrega toma primero el dato capturado en el sistema, después el CSV validado y al final el valor de respaldo.
2. La transformación convierte `" 5000"` a `5000`, `"  manzana   ROJA "` a `"Manzana roja"` y `"12,5"` a `12.5`. Cuando falla la validación, cuarentena registra el dato original y el primer motivo que impidió cargarlo.
3. `etl.venta_limpia` recibe el detalle válido y `etl.resumen_producto` agrega las ventas y los indicadores por producto. La ventana de 28 días termina en la venta limpia más reciente. Decisiones toma ese resumen y vuelve a calcular los resultados al cambiar un escenario o un criterio.

### ¿Por qué es reproducible (idempotente)?

El ETL abre una transacción con `begin`, reemplaza las filas de análisis con `truncate` e `insert` y confirma con `commit`. Un fallo durante la carga activa `rollback` y conserva el último resultado confirmado. Con las mismas entradas se obtienen las mismas cifras y claves. Cada ejecución tiene su propia fecha y registro en bitácora.

> **Cómo explicarlo en la defensa:** *"Usamos una transacción que reemplaza las tablas limpias en bloque; por eso correr el ETL dos veces produce exactamente las mismas cifras y cero duplicados."*

---

## 4. Las 9 tablas del esquema `etl` (sin complicaciones)

En la **misma base de datos PostgreSQL** de Harvest JAM se agrega el esquema `etl` (`base-de-datos/07_dss.sql`) con **9 tablas** agrupadas en 3 bloques:

### Tablas de control y trazabilidad del ETL (3)
| Tabla | Qué guarda | Para qué sirve |
|---|---|---|
| **`etl.corridas`** | Una fila por cada ejecución (fecha, modo `completo`/`prueba`, quién lo corrió, estado, cuántos registros entraron, se limpiaron, se imputaron, se cargaron y se rechazaron, más `fecha_corte`) | Saber cuándo fue la última actualización y si salió bien |
| **`etl.cambios`** | Cada cambio hecho a un dato: `corrida_id`, `entidad`, `fuente`, `clave`, `campo`, `tipo` (`LIMPIADO`, `IMPUTADO`, `RECHAZADO`, `CARGADO`), `regla`, `valor_antes`, `valor_despues`, `motivo` y `jsonb` antes/después | Alimentar la pantalla `/etl` (estilo Auditoría) para ver el *antes → después* |
| **`etl.rechazos`** | Copia del dato inválido que no pasó validación (`corrida_id`, `entidad`, `fuente`, `clave`, `regla`, `motivo`, `dato_original` en JSON) | Cuarentena: ver qué datos malos se frenaron sin romper la corrida |

> **Cómo explicarlo en la defensa:** *"Estas tres tablas son la evidencia de nuestro ETL: `corridas` dice cuándo corrió, `cambios` muestra cada arreglo paso a paso y `rechazos` guarda en cuarentena lo que no pasó las reglas de calidad."*

### Tablas de resultado limpio (3)
| Tabla | Qué guarda | Qué contiene |
|---|---|---|
| **`etl.parametros_producto`** | Parámetros externos ya depurados por producto | `codigo`, `stock_minimo`, `vida_util_dias`, `dias_entrega`, `entrega_imputada`, `proveedor_principal`, `fuente` |
| **`etl.venta_limpia`** | Cada renglón de venta ya validado | `folio_v`, `codigo`, `fecha`, `producto`, `categoria`, `unidad_medida`, `cantidad`, `precio_unitario`, `costo_unitario`, `importe`, `margen` |
| **`etl.resumen_producto`** | Una fila por producto lista para decidir qué comprar | **Variables:** `codigo`, `descripcion`, `categoria`, `unidad_medida`, `existencia`, `precio_c`, `precio_v`, `stock_minimo`, `vida_util_dias`, `dias_entrega`, `entrega_imputada`, `proveedor_principal`.<br>**Indicadores:** `demanda_diaria`, `dias_cobertura`, `rotacion`, `brecha_minimo`, `margen_entrega`, `margen_pct`, `riesgo_merma`, `datos_suficientes` |

### Tablas de trazabilidad del DSS (3)
| Tabla | Qué guarda | Para qué sirve |
|---|---|---|
| **`etl.dss_parametros`** | Versión `v1` de umbrales y pesos (`40/25/20/15 %`) | Mantener los criterios del modelo versionados y auditables |
| **`etl.dss_corridas`** | Cabecera de cada "foto de decisión" guardada en `/decisiones` | Guardar escenario, pesos efectivos, cobertura objetivo, demanda, retraso, presupuesto y totales |
| **`etl.dss_recomendaciones`** | Detalle por producto de cada foto DSS | Guardar prioridad, puntaje, cantidad sugerida, costo, explicación y `desglose jsonb` |

> **Cómo explicarlo en la defensa:** *"No hicimos un modelo dimensional complejo con llaves artificiales; dejamos tablas limpias con los mismos códigos de producto del POS y tablas de trazabilidad para que cualquiera pueda leerlas y entender de dónde sale cada número."*

---

## 5. Reglas de limpieza, imputación y validación

### 4 reglas de limpieza (corrigen el dato y sí entra)

| Código | Nombre | Qué hace |
|---|---|---|
| **`L1`** | **Texto y código limpios** | Quita espacios sobrantes y ceros a la izquierda en códigos (`" 5000"`, `"05001"`) y unifica mayúsculas/minúsculas en nombres. |
| **`L2`** | **Categoría, decimal y fecha estándar** | Unifica categorías (`"FRUTAS "` → `"fruta"`, vacío → `"sin_clasificar"`), convierte coma decimal a punto (`"12,5"` → `12.5`) y fechas `DD/MM/YYYY` a ISO `YYYY-MM-DD`. |
| **`L3`** | **Unidad estándar** | Convierte abreviaturas a la unidad oficial (`"kg"` / `"kilo"` → `"kilogramo"`, `"pza"` → `"pieza"`, `"lt"` → `"litro"`). |
| **`L4`** | **Sin duplicados** | En CSV conserva el registro con fecha más reciente; en ventas descarta renglones repetidos con el mismo `(folio_v, codigo)`. |

### 1 regla de imputación y 1 de conciliación

| Código | Nombre | Qué hace |
|---|---|---|
| **`I1`** | **Entrega imputada** | Si falta `dias_entrega` en `tiempos_entrega_proveedor.csv`, asigna el estándar de `2 días`, marca `entrega_imputada = true` y muestra un aviso visible en `/decisiones` para revisión humana. |
| **`LD-01`** | **Resumen de carga** | Registra en `etl.cambios` cuántas ventas y productos quedaron cargados tras la transacción atómica. |

### 4 reglas de validación (frenan el dato malo → Cuarentena)

| Código | Nombre | Cuándo rechaza el registro |
|---|---|---|
| **`V1`** | **Producto válido** | Si el código está vacío, no es numérico o no existe en `fruteria.producto` (ej. `9999`). |
| **`V2`** | **Cantidad y stock válidos** | Si la cantidad vendida es `<= 0` (ej. `-4`), o si `stock_minimo` es negativo (`< 0`, ej. `-5`). |
| **`V3`** | **Precio y rangos válidos** | Si el precio de venta es `<= 0`, `vida_util_dias` está fuera de `1..60` días (ej. `0`) o `dias_entrega` fuera de `0..30` días (ej. `400`). |
| **`V4`** | **Fecha válida** | Si la fecha está vacía, mal escrita (`"fecha-mala"`) o está en el futuro (`2099-05-01`). |

> **Cómo explicarlo en la defensa:** *"Tenemos 4 reglas de limpieza (`l1–l4`) para formato y duplicados, 1 regla de imputación transparente (`i1`) para entregas vacías y 4 reglas de validación (`v1–v4`) para mandar datos imposibles a cuarentena."*

### 5.1 Guía rápida de contingencias: ¿qué pasa si hay un espacio, minúsculas o un problema?

En Bitácora ETL elige una corrida y filtra **Limpiados**, **Imputados** o **Rechazados**. El detalle muestra el dato original, el valor obtenido y el código de regla en minúsculas, como `l1` o `v4`. Los encabezados CSV se leen en minúsculas y los nombres se muestran con mayúscula inicial.

| Situación o problema | Regla | Qué hace el ETL automáticamente | Ejemplo (`antes -> después`) |
|---|---|---|---|
| **Espacios al inicio, al final o dobles** | `l1` | `limpiarTexto()` usa `.trim().replace(/\s+/g, ' ')` y `normalizarCodigo()` recorta espacios antes de validar dígitos. | `"  cebolla   blanca " -> "Cebolla blanca"` · `" 5000 " -> 5000` |
| **Mayúsculas / minúsculas mezcladas** | `l1` / `l2` / `l3` | `normalizarCategoria()` y `normalizarUnidad()` convierten a minúsculas (`.toLowerCase()`) y buscan en el diccionario de alias; los nombres quedan en formato oración. | `"FRUTAS" -> "fruta"` · `"KG" -> "kilogramo"` · `"PZA" -> "pieza"` |
| **Números con coma decimal** | `l2` | `normalizarNumero()` sustituye `,` por `.` antes de convertir a número. | Escribe `"12,5"` entre comillas en un CSV separado por comas. |
| **Fechas en formato DD/MM/YYYY** | `l2` | `normalizarFecha()` detecta `dd/mm/yyyy` o `yyyy-mm-dd` y homologa a ISO. | `"01/11/2026" -> "2026-11-01"` |
| **Ceros a la izquierda en códigos** | `l1` | `normalizarCodigo()` convierte a entero positivo (`parseInt(..., 10)`). | `"05001" -> 5001` |
| **Campo vacío en `categoria` o `dias_entrega`** | `l2` / `i1` | Si falta categoría asigna `"sin_clasificar"`. Si falta `dias_entrega`, imputa `2 días` y marca `entrega_imputada = true`. | `dias_entrega: "" -> 2 días (imputado)` |
| **Archivo CSV ausente o vacío** | Respaldo | `leerCsvExterno()` devuelve `[]` sin lanzar error; el sistema usa los valores del catálogo `fruteria.*` o el estándar seguro (`10`, `7`, `2`). Si falta `tiempos_entrega_proveedor.csv`, todos los productos quedan con entrega imputada (ver 5.6). | Sin CSV -> `stock_minimo: 10`, `vida_util: 7`, `entrega: 2` |
| **Encabezado con espacios o mayúsculas** | Formato CSV | Recorta los espacios exteriores y pasa los nombres de columna a minúsculas. | `" CODIGO "` se reconoce como `codigo`. |
| **Separador incorrecto, columna faltante o comilla abierta** | Formato CSV | La corrida queda con `estado = 'error'` y guarda el motivo en `detalle_error`. Las tablas limpias conservan la carga anterior. Los mensajes exactos están en 5.6. | Exporta un CSV UTF-8 separado por comas, con un registro por renglón. Corrige el encabezado o el renglón indicado y ejecuta de nuevo. |
| **Fecha válida en formato pero posterior al día de operación** | `v4` | Compara la fecha con el día actual de PostgreSQL, en la misma zona horaria usada por Compras y Ventas. | Revisa fecha y año en el archivo de origen. |
| **Fila duplicada en CSV o venta** | `l4` | En CSV conserva el registro con `fecha_actualizacion` más reciente; en ventas descarta renglones repetidos con la misma llave `(folio_v, codigo)`. | Dos filas para `5023` -> conserva la más reciente |
| **Dato imposible (negativo, 0, futuro, código fantasma)** | `v1–v4` | Se detiene esa fila, se guarda el objeto original en `etl.rechazos` (cuarentena) y se registra `tipo = 'RECHAZADO'` en `etl.cambios`. | `cantidad: -4` o `codigo: 9999` -> cuarentena |
| **Fallo de BD o error a mitad de la carga** | Atomicidad | PostgreSQL revierte la transacción. El proceso registra `estado = 'error'` cuando dispone de conexión para actualizar la bitácora. | Comprueba la conexión, consulta `detalle_error` y vuelve a ejecutar la corrida. |

```sql
-- ejemplo en minúsculas de consulta de diagnóstico sobre la última corrida:
select id, modo, estado, filas_leidas, filas_limpiadas, filas_imputadas,
       filas_cargadas, filas_rechazadas, detalle_error
from etl.corridas
order by id desc
limit 5;

-- revisar qué registros entraron a cuarentena y por qué regla:
select entidad, fuente, clave, regla, motivo
from etl.rechazos
where corrida_id = (select max(id) from etl.corridas);
```

### 5.2 Qué acepta cada columna de los CSV

Los dos archivos viven en `datos-externos/`. El encabezado se lee sin importar mayúsculas ni espacios (`" CODIGO "` se reconoce como `codigo`), se aceptan columnas extra y se ignoran los renglones en blanco. Lo que no puede faltar son las columnas **obligatorias**.

**`parametros_producto.csv`**

```text
codigo,descripcion,categoria,unidad_medida,stock_minimo,vida_util_dias,fecha_actualizacion
```

Obligatorias: `codigo`, `stock_minimo`, `vida_util_dias` y `fecha_actualizacion`. Las columnas `descripcion`, `categoria` y `unidad_medida` son informativas: el ETL las limpia y anota el cambio en la bitácora, pero el nombre, la categoría y la unidad que se usan en Decisiones salen del catálogo (`fruteria.producto`).

| Columna | Para qué sirve | Se corrige sola | Se rechaza (cuarentena) |
|---|---|---|---|
| `codigo` | Liga la fila con un producto del catálogo. | `l1`: quita espacios y ceros a la izquierda. `" 5000"` → `5000`, `"05001"` → `5001`. | `v1`: vacío, con letras (`"50a0"`), `0`, negativo o un código que no existe (`9999`). |
| `descripcion` | Solo informativa. | `l1`: quita espacios dobles y deja mayúscula inicial. `"  manzana   ROJA "` → `"Manzana roja"`. También `"cebolla"` → `"Cebolla"` cuenta como corrección. | Nunca. |
| `categoria` | Solo informativa. | `l2`: minúsculas y singular. `"FRUTAS "` → `fruta`, `"Verduras"` → `verdura`, vacío → `sin_clasificar`. Una categoría desconocida (`"hortaliza"`) se queda igual. | Nunca. |
| `unidad_medida` | Solo informativa. | `l3`: `kg`, `kgs`, `kilo`, `kilos` → `kilogramo`; `pz`, `pza`, `pzas` → `pieza`; `l`, `lt`, `lts` → `litro`; `paq`, `paqs` → `paquete`. No importa si viene en mayúsculas (`"KG"`). Una unidad desconocida (`"charola"`) se queda igual. | Nunca. |
| `stock_minimo` | Piso de seguridad del producto. | `l2`: coma decimal a punto. `"12,5"` → `12.5`. Los espacios alrededor se ignoran. | `v2`: vacío, texto, negativo (`-5`) o con separador de miles (`"1,234.5"`). |
| `vida_util_dias` | Días que dura el producto antes de echarse a perder. | Acepta espacios alrededor. | `v3`: vacío, texto, decimal (`5.5`), `0` o más de `60`. |
| `fecha_actualizacion` | Decide qué fila gana si el código se repite. | `l2`: `dd/mm/aaaa` → `aaaa-mm-dd`. También acepta `aaaa-mm-dd` con hora (`2026-11-05 10:30`). | `v4`: vacía, día o mes de un dígito (`5/11/2026`), con diagonales al revés (`2026/11/05`), fecha que no existe (`31/02/2026`) o posterior a hoy. |

**`tiempos_entrega_proveedor.csv`**

```text
codigo,id_p,dias_entrega,fecha_actualizacion
```

Obligatorias: `codigo`, `dias_entrega` y `fecha_actualizacion`. La columna `id_p` es informativa y no se valida.

| Columna | Para qué sirve | Se corrige sola | Se rechaza (cuarentena) |
|---|---|---|---|
| `codigo` | Igual que en el otro archivo. | `l1` | `v1` |
| `id_p` | Solo informativa. | — | Nunca. |
| `dias_entrega` | Días que tarda el proveedor en surtir. | `i1`: si viene vacío se usan `2` días y el producto se marca con `entrega_imputada = true` (en Decisiones aparece «· entrega imputada»). | `v3`: texto, decimal (`2.5`), negativo o más de `30` (`400`). |
| `fecha_actualizacion` | Igual que en el otro archivo. | `l2` | `v4` |

**Códigos repetidos (`l4`).** Si un código aparece dos veces, se conserva la fila con `fecha_actualizacion` más reciente. Si las dos tienen la misma fecha, gana la que está más abajo en el archivo. Solo compiten las filas válidas: una fila rechazada no le gana a una buena.

**¿Y si el producto ya tiene datos en el catálogo?** El ETL toma primero el valor capturado en `fruteria.producto` (o en `producto_proveedor` para la entrega). El CSV solo cubre los productos que no lo tienen. Si tampoco hay una fila válida en el CSV, se usa el respaldo: stock mínimo `10`, vida útil `7` días y entrega `2` días.

### 5.3 En qué orden se revisa cada fila

| Fuente | Orden de revisión |
|---|---|
| `parametros_producto.csv` | `codigo` (`v1`/`l1`) → `descripcion` (`l1`) → `categoria` (`l2`) → `unidad_medida` (`l3`) → `stock_minimo` (`v2`/`l2`) → `vida_util_dias` (`v3`) → `fecha_actualizacion` (`v4`/`l2`) → duplicados (`l4`) |
| `tiempos_entrega_proveedor.csv` | `codigo` (`v1`/`l1`) → `fecha_actualizacion` (`v4`/`l2`) → `dias_entrega` (`i1`/`v3`) → duplicados (`l4`) |
| Ventas (`fruteria.detalle_venta`) | `codigo` (`v1`) → `cantidad > 0` (`v2`) → `precio_unitario > 0` (`v3`) → `fecha` (`v4`) → duplicado por `(folio_v, codigo)` (`l4`) |

En cuanto una regla `v` rechaza la fila, la revisión se detiene: se guarda **el primer motivo** y no se revisa lo demás. Por eso una fila con dos errores aparece una sola vez en cuarentena. Las correcciones `l` que se hicieron antes de ese punto sí quedan anotadas en la bitácora.

### 5.4 Recorrido de filas reales del repositorio

**Una fila con cinco correcciones** (renglón 2 de `parametros_producto.csv`):

```text
" 5000",  manzana   ROJA ,FRUTAS ,kg,"12,5",18,2026-11-01
```

| Campo | Antes | Después | Regla |
|---|---|---|---|
| `codigo` | `" 5000"` | `5000` | `l1` |
| `descripcion` | `"  manzana   ROJA "` | `"Manzana roja"` | `l1` |
| `categoria` | `"FRUTAS "` | `fruta` | `l2` |
| `unidad_medida` | `kg` | `kilogramo` | `l3` |
| `stock_minimo` | `"12,5"` | `12.5` | `l2` |

La fila entra limpia y suma **5** al contador «Limpiadas», no 1 (ver 5.5).

**Un código repetido** (renglones 24 y 25 de `parametros_producto.csv`):

```text
5023,cebolla,verdura,kilogramo,15,21,2026-10-20
5023,  cebolla  ,VERDURAS,kg,"18,0",21,2026-11-05
```

Las dos filas son válidas. La segunda se limpia (`l1`, `l2`, `l3` y `"18,0"` → `18`) y, como es más reciente, `l4` la conserva: la bitácora muestra `Duplicado (2026-10-20, min 15)` → `Conservado (2026-11-05, min 18)`.

**Un dato faltante** (renglón 19 de `tiempos_entrega_proveedor.csv`):

```text
5017,2004,,2026-11-05
```

`dias_entrega` viene vacío, así que `i1` imputa `2` días. En Decisiones, al buscar `5017`, debajo de *Ejote* aparece «· entrega imputada».

**Filas que van a cuarentena** (están a propósito en los CSV):

| Archivo | Fila problemática | Regla | Motivo que se guarda |
|---|---|---|---|
| `parametros_producto.csv` | código `9999` | `v1` | El código 9999 no existe en el catálogo de productos |
| `parametros_producto.csv` | `5005` con stock mínimo `-5` | `v2` | Stock mínimo inválido ("-5"); debe ser un número mayor o igual a 0 |
| `parametros_producto.csv` | `5027` con vida útil `0` | `v3` | Vida útil fuera de rango ("0"); debe estar entre 1 y 60 días |
| `tiempos_entrega_proveedor.csv` | `5014` con `400` días | `v3` | Tiempo de entrega fuera de rango ("400"); debe estar entre 0 y 30 días |
| `tiempos_entrega_proveedor.csv` | `5008` con fecha `fecha-mala` | `v4` | Formato de fecha no reconocido ("fecha-mala") |

Esos productos (`5005`, `5027`, `5014` y `5008`) tienen además otra fila válida en el mismo archivo, así que siguen recibiendo sus parámetros.

### 5.5 Cómo leer los números de una corrida

Son las cifras que aparecen arriba en Bitácora ETL y en la terminal al correr `npm run etl`:

| Cifra | Qué cuenta |
|---|---|
| **Leídas** | Filas de los dos CSV más renglones de venta leídos de `fruteria`. |
| **Limpiadas / Imputadas** | Número de **correcciones**, no de filas. Una fila puede sumar varias (el ejemplo de `5000` suma 5). Por eso, en modo prueba, «Limpiadas» puede ser mayor que «Leídas». |
| **Cargadas** | Renglones de venta limpios más un renglón por producto en `etl.resumen_producto`. En modo prueba se llama «Válidas en prueba» y no se guarda en las tablas limpias. |
| **Rechazadas (Cuarentena)** | Filas guardadas en `etl.rechazos`. |

### 5.6 Si algo sale mal: qué ves, por qué pasa y qué hacer

Estos mensajes se comprobaron provocando cada problema. En la terminal salen tal cual; en la pantalla, al pulsar **Ejecutar ETL**, el aviso dice «Ocurrió un error inesperado en el servidor.» y el motivo real aparece en el recuadro rojo debajo de las cifras de la última corrida. En todos los errores de archivo, las tablas limpias se quedan con la carga anterior y Decisiones sigue funcionando con esos datos.

| Lo que ves | Por qué pasa | Qué hacer |
|---|---|---|
| `parametros_producto.csv: Faltan columnas requeridas: codigo, stock_minimo, vida_util_dias, fecha_actualizacion.` (todas las columnas) | El archivo se guardó con `;` como separador. Excel lo hace cuando la configuración regional usa coma decimal. | Volver a guardarlo separado por comas (por ejemplo, abriéndolo en un editor de texto y reemplazando `;` por `,`) y ejecutar de nuevo. |
| `Faltan columnas requeridas: vida_util_dias.` (una o dos columnas) | Falta esa columna o se le cambió el nombre. | Dejar el encabezado como en 5.2. |
| `Comillas sin cerrar en el renglón 2.` | Un valor abre comillas y no las cierra, por ejemplo `"12,5`. | Cerrar las comillas en ese renglón. |
| `El número de columnas no coincide con el encabezado en el renglón 2.` | Falta o sobra una coma en ese renglón. Ojo: un decimal con coma **sin comillas** (`12,5`) parte el valor en dos columnas. | Escribir `"12,5"` entre comillas o usar punto (`12.5`). |
| `Hay encabezados vacíos o duplicados.` | Dos columnas con el mismo nombre, o una coma de más al final del encabezado. | Corregir el encabezado. |
| No sale ningún error, pero todos los productos dicen «entrega imputada» en Decisiones. | Falta `tiempos_entrega_proveedor.csv` o está vacío. El ETL no lo trata como error y usa `2` días para todos. El contador «Imputadas» se queda en `0` porque no hubo filas que imputar. | Restaurar el archivo y volver a ejecutar el ETL. |
| No sale ningún error, pero los productos sin dato en el catálogo quedan con stock mínimo `10` y vida útil `7`. | Falta `parametros_producto.csv`, está vacío o todas las filas de ese producto se rechazaron. Este respaldo no se anota en la bitácora. | Buscar el código en el filtro **Rechazados** y corregir el CSV. |
| Un producto usa un stock mínimo distinto al del CSV. | El valor capturado en el catálogo manda sobre el CSV (ver 5.2). | Revisarlo en **Productos**. |
| `password authentication failed for user "postgres"` | La contraseña de `PGADMIN_PASSWORD` en `.env` no es la de PostgreSQL. Afecta a `npm run etl`, `npm run dss:init` y `npm run db:setup`. | Corregir `.env`. |
| `connect ECONNREFUSED 127.0.0.1:5432` | PostgreSQL está apagado o usa otro puerto. | Encender el servicio o revisar `PGHOST` y `PGPORT` en `.env`. |
| Decisiones muestra «Aún no hay datos limpios del ETL». | Nunca se ha corrido una carga completa, o la base se volvió a crear. | Bitácora ETL → **Ejecutar ETL**, o `npm run etl`. |
| Una fecha de hoy se rechaza como «Fecha futura». | La fecha se compara con el día de PostgreSQL, no con el de la computadora. | Revisar la fecha y la zona horaria del servidor de PostgreSQL. |

```sql
-- ver qué le pasó a un producto en la última corrida completa:
select fuente, campo, tipo, regla, valor_antes, valor_despues, motivo
from etl.cambios
where corrida_id = (
        select max(id) from etl.corridas
        where modo = 'completo' and estado <> 'error'
      )
  and clave = '5023'
order by id;

-- ver de dónde salieron los parámetros que usa decisiones:
select codigo, stock_minimo, vida_util_dias, dias_entrega, entrega_imputada, fuente
from etl.parametros_producto
order by codigo;

-- ver las corridas que fallaron y por qué:
select id, iniciado_en, modo, detalle_error
from etl.corridas
where estado = 'error'
order by id desc;
```

---

## 6. Dos ejemplos concretos (Antes → Después)

### Ejemplo 1 · Dato sucio que SÍ se limpia
- **Entrada (Antes):**
  ```json
  { "codigo": 5104, "descripcion": "  cebolla   BLANCA ", "categoria": "VERDURAS", "unidad_medida": "kg", "existencia": 5, "precio_c": 18, "precio_v": 30 }
  ```
- **Qué hace el ETL:** Aplica `L1` (texto), `L2` (categoría) y `L3` (unidad). Luego pasa `V1`–`V4` sin problema.
- **Resultado (Después):**
  ```json
  { "codigo": 5104, "descripcion": "Cebolla blanca", "categoria": "verdura", "unidad_medida": "kilogramo", "existencia": 5, "precio_c": 18, "precio_v": 30 }
  ```
- **Qué queda en `/etl`:** 3 filas con etiqueta **`Limpiado`** mostrando exactamente `"  cebolla   BLANCA " → "Cebolla blanca"`, `"VERDURAS" → "verdura"` y `"kg" → "kilogramo"`.

### Ejemplo 2 · Dato inválido que SE RECHAZA (Cuarentena)
- **Entrada (Antes):**
  ```json
  { "folio_v": 99002, "fecha": "2026-11-10T11:00:00", "codigo": 5023, "cantidad": "-4", "precio_unitario": "23" }
  ```
- **Qué hace el ETL** La regla `V2` detecta la cantidad negativa y rechaza la fila. El folio `99004` del lote de prueba ilustra el rechazo `V4` por fecha futura.
- **Resultado (Después):**
  - **NO entra** a `etl.venta_limpia` (no altera ningún indicador).
  - Se guarda el JSON original en `etl.rechazos`.
  - Aparece en `/etl` como **Rechazado** con el motivo de cantidad inválida.

---

## 7. Dónde vive cada pieza en el proyecto

Se usa exactamente la misma tecnología actual (PostgreSQL + Express + React), solo agregando archivos nuevos bien ordenados:

```text
harvest-jam/
├── base-de-datos/
│   └── 07_dss.sql                 # Crea el esquema etl (9 tablas, 6 índices y permisos)
├── datos-externos/
│   ├── parametros_producto.csv    # Stock mínimo y vida útil (simulado con anomalías)
│   └── tiempos_entrega_proveedor.csv # Plazos de entrega (simulado con huecos y errores)
├── server/src/
│   ├── etl/
│   │   ├── ejecutar.js            # Orquesta los pasos: extraer → limpiar → validar → cargar
│   │   ├── reglas.js              # Lector CSV + reglas puras L1–L4, I1 y V1–V4
│   │   ├── datosPrueba.js         # Los casos sucios/inválidos para "Probar datos inválidos"
│   │   └── cli.js                 # Ejecución por consola (npm run etl / npm run etl:prueba)
│   ├── dao/
│   │   └── dss.js                 # Consultas SQL parametrizadas del esquema etl
│   └── rutas/
│       └── etl.js                 # Endpoints: GET /api/etl/corridas, GET /api/etl/cambios, POST /api/etl/ejecutar
├── server/test/
│   └── etl.test.js                # Pruebas unitarias automatizadas de reglas ETL
└── client/src/paginas/
    └── BitacoraEtl.jsx            # Pantalla /etl con diseño igual al de Auditoría
```

> **Cómo explicarlo en la defensa:** *"El código del ETL está separado en tres archivos pequeños en el servidor (`reglas.js`, `ejecutar.js` y `datosPrueba.js`), conectados a una sola pantalla `/etl` para que cualquier integrante del equipo pueda leerlo y explicarlo."*

### Permisos (misma lógica de roles que ya tiene Harvest JAM)
- **`administrador`**: ve `/etl` y puede ejecutar el ETL y el modo de prueba.
- **`gerente` y `contador`**: ven `/etl` en solo lectura.
- **`comprador`, `cajero` y `admin_clientes`**: no ven `/etl` (el `comprador` sí verá la pantalla de decisiones).

---

## 8. La pantalla `/etl` (vista estilo Auditoría)

Reutiliza el mismo diseño y componentes de [Auditoria.jsx](../client/src/paginas/Auditoria.jsx):

1. **Arriba:** título **Bitácora ETL**, botón **Ejecutar ETL** (modo `completo`) y botón **Probar datos inválidos** (modo `prueba`).
2. **Resumen de la última corrida:** modo de la corrida, **Leídas**, **Limpiadas / Imputadas**, **Cargadas** (o **Válidas en prueba**) y **Rechazadas (Cuarentena)**. Su significado está en 5.5. Si la corrida falló, debajo aparece un recuadro rojo con el motivo.
3. **Filtros.** Selector de corrida, filtro por tipo y buscador por código, folio o regla (`l1`, `v2`).
4. **Tabla paginada:** columnas `Cuándo`, `Corrida`, `Entidad / Clave`, `Resultado`, `Regla`, `Antes → Después` y `Motivo`. Al hacer clic en una fila se abre un modal con el dato original y el dato final.

> **Cómo explicarlo en la defensa:** *"Construimos la pantalla `/etl` con el mismo formato que Auditoría para demostrar en vivo cada transformación, ver el antes y después de un dato sucio y mostrar exactamente cómo se apartó el dato inválido."*

---

## 9. Cómo se conecta este ETL con el Módulo de Decisión y Reportes

El ETL deja en **`etl.resumen_producto`** una foto de las variables limpias y los indicadores a la hora de la carga. **Decisiones** toma de esa foto la demanda y los parámetros de reabastecimiento. Al consultar la pantalla, lee la existencia y los precios actuales de **`fruteria.producto`** y vuelve a calcular cobertura, margen y pedido. Una compra suficiente quita el pedido sugerido. Una entrada parcial reduce el pedido mientras persista la necesidad. Ejecutar ETL actualiza el historial de demanda y los parámetros, incluido el respaldo CSV.

- **Qué comprar** muestra hasta cinco pedidos y permite ordenar dentro de cada prioridad con cuatro criterios (`urgencia`, `demanda`, `margen` y `brecha`). En la tabla completa, la acción **Monitorear inventario** indica una alerta de stock con cobertura suficiente para el periodo previsto.
- **Ofertas por caducidad** estima el vencimiento al sumar la vida útil a la fecha de entrada. Para calcular el remanente usa el stock actual y supone que salen primero las entradas más antiguas. Revisa el lote físicamente antes de vender. El recuperable a precio actual incluye los lotes con vencimiento estimado entre hoy y tres días cuyo precio cubre su costo. Los lotes con fecha estimada superada tienen un filtro propio.
- **Reportes** usa Compras, Ventas y el catálogo operativo para mostrar el total de ventas del día, la ganancia bruta estimada, los cinco productos con mayor importe y el stock bajo por color. Sus cifras se actualizan al entrar en la pantalla.

La prueba de integración de reabastecimiento usa la base ficticia `harvest_jam_demo` en `127.0.0.1:55433`. Con `PGUSER` y `PGPASSWORD` de un usuario administrador de la demo, define `HARVEST_TEST_DSS=1` y ejecuta `npm test`. La prueba registra compras dentro de una transacción y revierte los cambios al terminar.
