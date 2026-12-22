/**
 * PG directo para Compras. Mismo patron que productos-pg / proveedores-pg:
 * pool singleton + queries parametrizadas + identifier escape.
 *
 * insertCompra realiza la operacion en transaccion:
 *   1) inserta compra con numero_control generado por secuencia local
 *   2) inserta movimiento ENTRADA (origen=compra) con audit
 *   3) actualiza producto.precio_venta + costo_promedio + stock_actual
 */
import { getChatPostgresPool, quoteSchemaTable } from "@/lib/supabase/chat-pg-pool";
import { assertAllowedChatDataSchema } from "@/lib/supabase/chat-data-schema";
import { calcularCostoPromedioPonderado } from "@/lib/inventario/costo-promedio";

function pool() {
  const p = getChatPostgresPool();
  if (!p) throw new Error("Pool no disponible.");
  return p;
}

export interface CompraRow {
  id: string;
  empresa_id: string;
  proveedor_id: string;
  proveedor_nombre: string;
  producto_id: string;
  producto_nombre: string;
  cantidad: string | number;
  moneda: string;
  tipo_cambio: string | number;
  costo_unitario_original: string | number;
  costo_unitario: string | number;
  iva_tipo: string;
  subtotal: string | number;
  monto_iva: string | number;
  total: string | number;
  precio_venta: string | number;
  margen_venta: string | number | null;
  tipo_pago: string;
  plazo_dias: number | null;
  nro_timbrado: string;
  numero_factura: string | null;
  fecha_factura: string | null;
  numero_control: string;
  estado: string;
  fecha: string;
  created_at: string;
  updated_at: string;
  created_by: string | null;
  usuario_nombre: string | null;
  factura_bucket: string | null;
  factura_path: string | null;
  factura_nombre_original: string | null;
  factura_mime_type: string | null;
  items_count?: number;
}

const COLS = `
  id, empresa_id, proveedor_id, proveedor_nombre, producto_id, producto_nombre,
  cantidad, moneda, tipo_cambio, costo_unitario_original, costo_unitario,
  iva_tipo, subtotal, monto_iva, total, precio_venta, margen_venta,
  tipo_pago, plazo_dias, nro_timbrado, numero_factura, fecha_factura::text AS fecha_factura, numero_control, estado, fecha,
  created_at, updated_at, created_by, usuario_nombre,
  factura_bucket, factura_path, factura_nombre_original, factura_mime_type
`;

export interface InsertCompraInput {
  proveedor_id: string;
  proveedor_nombre: string;
  producto_id: string;
  producto_nombre: string;
  cantidad: number;
  moneda: string;
  tipo_cambio: number;
  costo_unitario_original: number;
  costo_unitario: number;
  iva_tipo: string;
  subtotal: number;
  monto_iva: number;
  total: number;
  precio_venta: number;
  margen_venta: number | null;
  tipo_pago: string;
  plazo_dias: number | null;
  nro_timbrado: string;
  numero_factura?: string | null;
  fecha_factura?: string | null;
  created_by: string | null;
  usuario_nombre: string | null;
  fecha?: string | null;
  es_historico?: boolean;
}

export async function listCompras(
  schemaRaw: string,
  empresaId: string
): Promise<CompraRow[]> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "compras");
  const tItems = quoteSchemaTable(schema, "compras_items");
  // items_count permite distinguir compras multiproducto (>1) de las legacy
  // mono-producto (0, se leen por los campos inline de `compras`).
  const colsPrefixed = COLS.replace(/\s+/g, " ").trim().split(",").map((c) => `c.${c.trim()}`).join(", ");
  const { rows } = await pool().query<CompraRow>(
    `SELECT ${colsPrefixed},
            (SELECT count(*) FROM ${tItems} ci WHERE ci.compra_id = c.id)::int AS items_count
       FROM ${t} c
      WHERE c.empresa_id = $1::uuid
      ORDER BY c.fecha DESC LIMIT 500`,
    [empresaId]
  );
  return rows;
}

// ── Detalle de una compra ────────────────────────────────────────────────────

export interface CompraItemRow {
  id: string;
  compra_id: string;
  producto_id: string;
  producto_nombre: string;
  sku: string;
  cantidad: string | number;
  costo_unitario: string | number;
  iva_tipo: string;
  subtotal: string | number;
  monto_iva: string | number;
  total_linea: string | number;
}

export interface MovimientoCompraRow {
  id: string;
  producto_id: string;
  producto_nombre: string;
  producto_sku: string | null;
  tipo: string;
  cantidad: string | number;
  costo_unitario: string | number;
  origen: string | null;
  referencia: string | null;
  fecha: string;
}

/** Cabecera de una compra por id (con items_count para distinguir multiproducto). */
export async function getCompraById(
  schemaRaw: string,
  empresaId: string,
  compraId: string
): Promise<CompraRow | null> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "compras");
  const tItems = quoteSchemaTable(schema, "compras_items");
  const colsPrefixed = COLS.replace(/\s+/g, " ").trim().split(",").map((c) => `c.${c.trim()}`).join(", ");
  const { rows } = await pool().query<CompraRow>(
    `SELECT ${colsPrefixed},
            (SELECT count(*) FROM ${tItems} ci WHERE ci.compra_id = c.id)::int AS items_count
       FROM ${t} c
      WHERE c.id = $1::uuid AND c.empresa_id = $2::uuid
      LIMIT 1`,
    [compraId, empresaId]
  );
  return rows[0] ?? null;
}

/** Líneas (compras_items) de una compra multiproducto. Vacío en compras legacy. */
export async function listCompraItems(
  schemaRaw: string,
  empresaId: string,
  compraId: string
): Promise<CompraItemRow[]> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "compras_items");
  const { rows } = await pool().query<CompraItemRow>(
    `SELECT id, compra_id, producto_id, producto_nombre, sku, cantidad,
            costo_unitario, iva_tipo, subtotal, monto_iva, total_linea
       FROM ${t}
      WHERE compra_id = $1::uuid AND empresa_id = $2::uuid
      ORDER BY created_at ASC`,
    [compraId, empresaId]
  );
  return rows;
}

/**
 * Movimientos de inventario generados por una compra. Se relacionan por
 * origen='compra' + referencia=numero_control (no hay FK directa).
 */
export async function listMovimientosDeCompra(
  schemaRaw: string,
  empresaId: string,
  numeroControl: string
): Promise<MovimientoCompraRow[]> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "movimientos_inventario");
  const { rows } = await pool().query<MovimientoCompraRow>(
    `SELECT id, producto_id, producto_nombre, producto_sku, tipo, cantidad,
            costo_unitario, origen, referencia, fecha
       FROM ${t}
      WHERE empresa_id = $1::uuid AND origen = 'compra' AND referencia = $2
      ORDER BY fecha ASC`,
    [empresaId, numeroControl]
  );
  return rows;
}

// ── Resumen / mini-dashboard de compras ──────────────────────────────────────

export interface ResumenComprasBounds {
  dayStart: string;
  dayEnd: string;
  rangeStart: string;
  rangeEnd: string;
}

export interface ResumenCompras {
  hoy: { cantidad: number; total: number };
  rango: { cantidad: number; total: number };
  compraMasAlta: { numero_control: string; proveedor_nombre: string; total: number } | null;
  proveedorPrincipal: { proveedor_id: string; proveedor_nombre: string; total: number } | null;
}

/** Agregados SQL para el mini-dashboard de compras (server-side). El "rango"
 *  es configurable (default mes actual); "hoy" siempre es el día actual. */
export async function getResumenCompras(
  schemaRaw: string,
  empresaId: string,
  bounds: ResumenComprasBounds
): Promise<ResumenCompras> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "compras");
  const p = pool();
  const { dayStart, dayEnd, rangeStart, rangeEnd } = bounds;

  const totalsQ = (start: string, end: string) =>
    p.query<{ cantidad: number; total: number }>(
      `SELECT count(*)::int AS cantidad, COALESCE(SUM(total), 0)::float8 AS total
         FROM ${t}
        WHERE empresa_id = $1::uuid AND fecha >= $2::timestamptz AND fecha <= $3::timestamptz`,
      [empresaId, start, end]
    );

  const masAltaQ = p.query<{ numero_control: string; proveedor_nombre: string; total: number }>(
    `SELECT numero_control, proveedor_nombre, total::float8 AS total
       FROM ${t}
      WHERE empresa_id = $1::uuid AND fecha >= $2::timestamptz AND fecha <= $3::timestamptz
      ORDER BY total DESC LIMIT 1`,
    [empresaId, rangeStart, rangeEnd]
  );

  const provQ = p.query<{ proveedor_id: string; proveedor_nombre: string; total: number }>(
    `SELECT proveedor_id, proveedor_nombre, SUM(total)::float8 AS total
       FROM ${t}
      WHERE empresa_id = $1::uuid AND fecha >= $2::timestamptz AND fecha <= $3::timestamptz
      GROUP BY proveedor_id, proveedor_nombre
      ORDER BY total DESC LIMIT 1`,
    [empresaId, rangeStart, rangeEnd]
  );

  const [hoy, rango, masAlta, prov] = await Promise.all([
    totalsQ(dayStart, dayEnd),
    totalsQ(rangeStart, rangeEnd),
    masAltaQ,
    provQ,
  ]);

  return {
    hoy: { cantidad: hoy.rows[0]?.cantidad ?? 0, total: hoy.rows[0]?.total ?? 0 },
    rango: { cantidad: rango.rows[0]?.cantidad ?? 0, total: rango.rows[0]?.total ?? 0 },
    compraMasAlta: masAlta.rows[0] ?? null,
    proveedorPrincipal: prov.rows[0] ?? null,
  };
}

/** Genera proximo COMP-XXXXXX leyendo el maximo existente. */
async function nextNumeroControl(
  client: import("pg").PoolClient,
  schema: string,
  empresaId: string
): Promise<string> {
  const t = quoteSchemaTable(schema, "compras");
  const { rows } = await client.query<{ maxn: number | null }>(
    `SELECT COALESCE(MAX(
       CASE WHEN numero_control ~ '^COMP-[0-9]+$'
            THEN (substring(numero_control from 6))::int
            ELSE 0 END
     ), 0) AS maxn
     FROM ${t} WHERE empresa_id = $1::uuid`,
    [empresaId]
  );
  const next = Number(rows[0]?.maxn ?? 0) + 1;
  return `COMP-${String(next).padStart(6, "0")}`;
}

export interface CompraResult {
  compra: CompraRow;
  movimiento_id: string | null;
  movimiento_warning: string | null;
}

/** Una línea de detalle para insertar en compras_items. */
export interface CompraItemInput {
  producto_id: string;
  producto_nombre: string;
  sku: string;
  cantidad: number;
  costo_unitario: number;            // PYG
  costo_unitario_original: number;   // moneda elegida
  iva_tipo: string;                  // 'exenta' | '5' | '10'
  subtotal: number;
  monto_iva: number;
  total_linea: number;
}

/** Cabecera de compra + N líneas (multiproducto). */
export interface InsertCompraMultiInput {
  proveedor_id: string;
  proveedor_nombre: string;
  moneda: string;
  tipo_cambio: number;
  tipo_pago: string;
  plazo_dias: number | null;
  nro_timbrado: string;
  numero_factura?: string | null;
  fecha_factura?: string | null;
  created_by: string | null;
  usuario_nombre: string | null;
  /** Fecha de la compra (ISO). Si se omite, la BD usa now(). */
  fecha?: string | null;
  /** Operación histórica (anterior al corte): NO impacta stock/costo en vivo. */
  es_historico?: boolean;
  items: CompraItemInput[];
}

/**
 * Crea una compra multiproducto en una transacción:
 *  1) cabecera en `compras`: snapshot del PRIMER ítem en los campos inline
 *     NOT NULL; totales (subtotal/monto_iva/total) = SUMA de las líneas;
 *     precio_venta = snapshot del precio actual del primer producto (campo
 *     NOT NULL, informativo — NO se reescribe al producto).
 *  2) cada línea → `compras_items`.
 *  3) por línea → movimiento ENTRADA + stock += cantidad + costo_promedio = costo_unitario.
 *
 * Decisión Fase 3: compras NO toca el precio de venta del producto
 * (se gestiona en Inventario). Solo stock y costo_promedio por línea.
 */
export async function insertCompraMultiConImpacto(
  schemaRaw: string,
  empresaId: string,
  d: InsertCompraMultiInput
): Promise<CompraResult> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tC = quoteSchemaTable(schema, "compras");
  const tCI = quoteSchemaTable(schema, "compras_items");
  const tM = quoteSchemaTable(schema, "movimientos_inventario");
  const tP = quoteSchemaTable(schema, "productos");

  const items = d.items;
  if (!items.length) throw new Error("La compra debe tener al menos una línea.");

  // Totales agregados = suma de las líneas
  const subtotal = items.reduce((s, it) => s + it.subtotal, 0);
  const montoIva = items.reduce((s, it) => s + it.monto_iva, 0);
  const total = items.reduce((s, it) => s + it.total_linea, 0);
  const first = items[0];

  const client = await pool().connect();
  let movimientoId: string | null = null;
  let movimientoWarning: string | null = null;
  try {
    await client.query("BEGIN");

    const numero = await nextNumeroControl(client, schema, empresaId);

    // precio_venta de cabecera = snapshot del precio actual del primer producto
    // (NOT NULL, solo informativo; NO se reescribe al producto).
    const pvQ = await client.query<{ precio_venta: string | number }>(
      `SELECT precio_venta FROM ${tP} WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [first.producto_id, empresaId]
    );
    const precioVentaSnapshot = Number(pvQ.rows[0]?.precio_venta ?? 0) || 0;

    const esHistorico = d.es_historico === true;
    const fechaParam = d.fecha && String(d.fecha).trim() ? String(d.fecha) : null;

    const { rows: compraRows } = await client.query<CompraRow>(
      `INSERT INTO ${tC} (
         empresa_id, proveedor_id, proveedor_nombre, producto_id, producto_nombre,
         cantidad, moneda, tipo_cambio, costo_unitario_original, costo_unitario,
         iva_tipo, subtotal, monto_iva, total, precio_venta, margen_venta,
         tipo_pago, plazo_dias, nro_timbrado, numero_control, estado, fecha,
         created_by, usuario_nombre, es_historico, numero_factura, fecha_factura
       ) VALUES (
         $1::uuid, $2::uuid, $3, $4::uuid, $5,
         $6::numeric, $7, $8::numeric, $9::numeric, $10::numeric,
         $11, $12::numeric, $13::numeric, $14::numeric, $15::numeric, $16::numeric,
         $17, $18::integer, $19, $20, 'registrada', COALESCE($23::timestamptz, now()),
         $21::uuid, $22, $24::boolean, $25, $26::date
       )
       RETURNING ${COLS}`,
      [
        empresaId,
        d.proveedor_id,
        d.proveedor_nombre,
        first.producto_id,
        first.producto_nombre,
        first.cantidad,
        d.moneda,
        d.tipo_cambio,
        first.costo_unitario_original,
        first.costo_unitario,
        first.iva_tipo,
        subtotal,
        montoIva,
        total,
        precioVentaSnapshot,
        null, // margen_venta: no aplica (compras no gestiona precio de venta)
        d.tipo_pago,
        d.plazo_dias,
        d.nro_timbrado,
        numero,
        d.created_by,
        d.usuario_nombre,
        fechaParam,
        esHistorico,
        d.numero_factura && d.numero_factura.trim() ? d.numero_factura.trim() : null,
        d.fecha_factura && d.fecha_factura.trim() ? d.fecha_factura.trim() : null,
      ]
    );
    const compra = compraRows[0];
    const compraId = compra.id;

    // 1) Insertar TODAS las líneas en compras_items
    for (const it of items) {
      await client.query(
        `INSERT INTO ${tCI} (
           empresa_id, compra_id, producto_id, producto_nombre, sku,
           cantidad, costo_unitario, iva_tipo, subtotal, monto_iva, total_linea
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, $4, $5,
           $6::numeric, $7::numeric, $8, $9::numeric, $10::numeric, $11::numeric
         )`,
        [
          empresaId, compraId, it.producto_id, it.producto_nombre, it.sku,
          it.cantidad, it.costo_unitario, it.iva_tipo, it.subtotal, it.monto_iva, it.total_linea,
        ]
      );
    }

    // 2) Por cada línea: movimiento ENTRADA + stock + costo_promedio (NO precio_venta)
    for (const it of items) {
      // Presentaciones: si el producto comprado es un pack con producto base, el stock
      // y el costo se registran en el producto base (cantidad x unidades_por_base).
      const { rows: presRows } = await client.query<{
        producto_base_id: string | null;
        unidades_por_base: string | number | null;
        base_nombre: string | null;
        base_sku: string | null;
      }>(
        `SELECT p.producto_base_id, p.unidades_por_base, b.nombre AS base_nombre, b.sku AS base_sku
           FROM ${tP} p LEFT JOIN ${tP} b ON b.id = p.producto_base_id
          WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid`,
        [it.producto_id, empresaId]
      );
      const factor = Number(presRows[0]?.unidades_por_base ?? 1);
      const baseId = presRows[0]?.producto_base_id ?? null;
      const esPresentacion = !!baseId && factor > 0;
      const stockProductoId = esPresentacion ? (baseId as string) : it.producto_id;
      const cantStock = esPresentacion ? it.cantidad * factor : it.cantidad;
      const costoStock = esPresentacion ? it.costo_unitario / factor : it.costo_unitario;
      const movNombre = esPresentacion ? (presRows[0]?.base_nombre ?? it.producto_nombre) : it.producto_nombre;
      const movSku = esPresentacion ? (presRows[0]?.base_sku ?? it.sku) : it.sku;
      try {
        const { rows: movRows } = await client.query<{ id: string }>(
          `INSERT INTO ${tM} (
             empresa_id, producto_id, producto_nombre, producto_sku,
             tipo, cantidad, costo_unitario, origen, referencia, fecha,
             created_by, usuario_nombre, es_historico
           )
           SELECT $1::uuid, $2::uuid, $3, COALESCE(NULLIF($4, ''), p.sku, ''),
                  'ENTRADA', $5::numeric, $6::numeric, 'compra', $7,
                  COALESCE($10::timestamptz, now()),
                  $8::uuid, $9, $11::boolean
           FROM ${tP} p WHERE p.id = $2::uuid
           RETURNING id`,
          [
            empresaId, stockProductoId, movNombre, movSku,
            cantStock, costoStock, numero, d.created_by, d.usuario_nombre,
            fechaParam, esHistorico,
          ]
        );
        if (movRows[0]?.id) movimientoId = movRows[0].id;
      } catch (movErr) {
        const msg = movErr instanceof Error ? movErr.message : String(movErr);
        console.error("[compras-pg] movimiento ENTRADA fallo", {
          schema, empresaId, numero, producto_id: it.producto_id, message: msg,
          code: (movErr as { code?: string })?.code,
          detail: (movErr as { detail?: string })?.detail,
        });
        movimientoWarning =
          "La compra se guardó pero uno o más movimientos de entrada en inventario no se registraron.";
      }

      // Operación histórica (anterior al corte): NO impacta stock/costo en vivo
      // (eso ya está representado por el saldo inicial a la fecha de corte).
      if (esHistorico) continue;

      // Costo Promedio Ponderado móvil: se lee el estado actual del producto
      // (bloqueado en la transacción) y se recalcula el promedio ponderado por
      // las unidades existentes + las que ingresan. Reemplaza el "pisado" previo.
      const { rows: prodRows } = await client.query<{ stock_actual: string | number; costo_promedio: string | number }>(
        `SELECT stock_actual, costo_promedio
           FROM ${tP}
          WHERE id = $1::uuid AND empresa_id = $2::uuid
          FOR UPDATE`,
        [stockProductoId, empresaId]
      );
      const prevStock = Number(prodRows[0]?.stock_actual ?? 0);
      const prevCosto = Number(prodRows[0]?.costo_promedio ?? 0);
      const { nuevoStock, nuevoCosto } = calcularCostoPromedioPonderado(
        prevStock, prevCosto, cantStock, costoStock
      );

      await client.query(
        `UPDATE ${tP}
            SET stock_actual = $1::numeric,
                costo_promedio = $2::numeric,
                updated_at = now()
          WHERE id = $3::uuid AND empresa_id = $4::uuid`,
        [nuevoStock, nuevoCosto, stockProductoId, empresaId]
      );
    }

    await client.query("COMMIT");
    return { compra, movimiento_id: movimientoId, movimiento_warning: movimientoWarning };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

// ── Edición de una compra ya registrada ──────────────────────────────────────

export interface UpdateCompraInput {
  proveedor_id: string;
  nro_timbrado: string;
  numero_factura: string | null;
  fecha_factura: string | null;
  tipo_pago: string;
  plazo_dias: number | null;
  /** Nueva fecha de la compra (ISO) o null para mantener la actual. */
  fecha: string | null;
  /** Si se cambia la fecha: si la nueva fecha cae como histórica. */
  es_historico_nuevo: boolean | null;
  motivo: string | null;
  usuario_id: string | null;
  usuario_nombre: string | null;
  items: CompraItemInput[];
}

export interface UpdateCompraResult {
  compra: CompraRow;
  warning: string | null;
}

function errValidacion(msg: string): Error {
  return Object.assign(new Error(msg), { code: "VALIDACION" });
}

export interface CompraHistorialRow {
  id: string;
  usuario_nombre: string | null;
  motivo: string | null;
  datos_anteriores: unknown;
  datos_nuevos: unknown;
  created_at: string;
}

export async function listHistorialCompra(
  schemaRaw: string,
  empresaId: string,
  compraId: string
): Promise<CompraHistorialRow[]> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const t = quoteSchemaTable(schema, "compras_historial");
  const { rows } = await pool().query<CompraHistorialRow>(
    `SELECT id, usuario_nombre, motivo, datos_anteriores, datos_nuevos, created_at
       FROM ${t}
      WHERE compra_id = $1::uuid AND empresa_id = $2::uuid
      ORDER BY created_at DESC`,
    [compraId, empresaId]
  );
  return rows;
}

/**
 * Edita una compra registrada en UNA transacción, sin recrear la cabecera:
 *  - revierte el efecto de las líneas originales en stock/costo promedio y aplica
 *    el de las nuevas (diferencias), sobre el producto base si es un pack;
 *  - actualiza los movimientos ENTRADA existentes (no duplica);
 *  - rechaza cambios que dejarían stock negativo (mercadería ya vendida);
 *  - guarda en compras_historial los datos anteriores y nuevos.
 * Las compras históricas (es_historico) no tocan stock/costo.
 */
export async function updateCompraConImpacto(
  schemaRaw: string,
  empresaId: string,
  compraId: string,
  d: UpdateCompraInput
): Promise<UpdateCompraResult> {
  const schema = assertAllowedChatDataSchema(schemaRaw);
  const tC = quoteSchemaTable(schema, "compras");
  const tCI = quoteSchemaTable(schema, "compras_items");
  const tM = quoteSchemaTable(schema, "movimientos_inventario");
  const tP = quoteSchemaTable(schema, "productos");
  const tPr = quoteSchemaTable(schema, "proveedores");
  const tH = quoteSchemaTable(schema, "compras_historial");

  if (!d.items.length) throw errValidacion("La compra debe tener al menos una línea.");

  const client = await pool().connect();
  try {
    await client.query("BEGIN");

    const { rows: cr } = await client.query<CompraRow & { es_historico: boolean }>(
      `SELECT ${COLS}, es_historico FROM ${tC}
        WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`,
      [compraId, empresaId]
    );
    const actual = cr[0];
    if (!actual) throw errValidacion("No se encontró la compra.");
    if (actual.estado && actual.estado !== "registrada") {
      throw errValidacion(`La compra está en estado "${actual.estado}" y no se puede editar.`);
    }
    const esHistorico = actual.es_historico === true;
    const esHistoricoFinal = d.es_historico_nuevo !== null ? d.es_historico_nuevo : esHistorico;

    const { rows: provRows } = await client.query<{ nombre: string }>(
      `SELECT nombre FROM ${tPr} WHERE id = $1::uuid AND empresa_id = $2::uuid`,
      [d.proveedor_id, empresaId]
    );
    if (!provRows[0]) throw errValidacion("Proveedor inválido.");
    const proveedorNombre = provRows[0].nombre;

    // Líneas originales (o la línea inline si es una compra legacy)
    const { rows: oldRows } = await client.query<CompraItemRow>(
      `SELECT id, compra_id, producto_id, producto_nombre, sku, cantidad, costo_unitario,
              iva_tipo, subtotal, monto_iva, total_linea
         FROM ${tCI} WHERE compra_id = $1::uuid AND empresa_id = $2::uuid ORDER BY created_at ASC`,
      [compraId, empresaId]
    );
    const oldItems: CompraItemInput[] = oldRows.length > 0
      ? oldRows.map((r) => ({
          producto_id: r.producto_id, producto_nombre: r.producto_nombre, sku: r.sku ?? "",
          cantidad: Number(r.cantidad), costo_unitario: Number(r.costo_unitario),
          costo_unitario_original: Number(r.costo_unitario),
          iva_tipo: r.iva_tipo, subtotal: Number(r.subtotal),
          monto_iva: Number(r.monto_iva), total_linea: Number(r.total_linea),
        }))
      : [{
          producto_id: actual.producto_id, producto_nombre: actual.producto_nombre, sku: "",
          cantidad: Number(actual.cantidad), costo_unitario: Number(actual.costo_unitario),
          costo_unitario_original: Number(actual.costo_unitario_original),
          iva_tipo: actual.iva_tipo, subtotal: Number(actual.subtotal),
          monto_iva: Number(actual.monto_iva), total_linea: Number(actual.total),
        }];

    // Presentaciones: producto de stock + cantidad/costo equivalentes en unidades base
    type Stk = { id: string; nombre: string; sku: string; qty: number; valor: number };
    async function agrupar(items: CompraItemInput[]): Promise<Map<string, Stk>> {
      const m = new Map<string, Stk>();
      for (const it of items) {
        const { rows } = await client.query<{
          producto_base_id: string | null; unidades_por_base: string | number | null;
          base_nombre: string | null; base_sku: string | null;
        }>(
          `SELECT p.producto_base_id, p.unidades_por_base, b.nombre AS base_nombre, b.sku AS base_sku
             FROM ${tP} p LEFT JOIN ${tP} b ON b.id = p.producto_base_id
            WHERE p.id = $1::uuid AND p.empresa_id = $2::uuid`,
          [it.producto_id, empresaId]
        );
        if (!rows[0]) throw errValidacion(`Producto inválido: ${it.producto_nombre}.`);
        const factor = Number(rows[0].unidades_por_base ?? 1);
        const baseId = rows[0].producto_base_id;
        const esPres = !!baseId && factor > 0;
        const id = esPres ? (baseId as string) : it.producto_id;
        const qty = esPres ? it.cantidad * factor : it.cantidad;
        const costo = esPres ? it.costo_unitario / factor : it.costo_unitario;
        const prev = m.get(id);
        if (prev) { prev.qty += qty; prev.valor += qty * costo; }
        else {
          m.set(id, {
            id,
            nombre: esPres ? (rows[0].base_nombre ?? it.producto_nombre) : it.producto_nombre,
            sku: esPres ? (rows[0].base_sku ?? it.sku) : it.sku,
            qty, valor: qty * costo,
          });
        }
      }
      return m;
    }
    const oldAgg = await agrupar(oldItems);
    const newAgg = await agrupar(d.items);

    // Fecha final de la compra
    const fechaParam = d.fecha && d.fecha.trim() ? d.fecha : null;

    // Impacto en stock/costo (solo compras no históricas)
    let warning: string | null = null;
    // Una compra histórica no aportó stock; una actual sí. Si cambia de período se revierte
    // lo que aportaba (solo si era actual) y se aplica lo nuevo (solo si queda actual).
    // Si el stock resultante quedara negativo, se rechaza.
    if (!esHistorico || !esHistoricoFinal) {
      const ids = Array.from(new Set([...oldAgg.keys(), ...newAgg.keys()])).sort();
      for (const pid of ids) {
        const { rows: pr } = await client.query<{ nombre: string; stock_actual: string | number; costo_promedio: string | number }>(
          `SELECT nombre, stock_actual, costo_promedio FROM ${tP}
            WHERE id = $1::uuid AND empresa_id = $2::uuid FOR UPDATE`,
          [pid, empresaId]
        );
        if (!pr[0]) continue;
        const stock = Number(pr[0].stock_actual);
        const costo = Number(pr[0].costo_promedio);
        const o = esHistorico ? undefined : oldAgg.get(pid);
        const n = esHistoricoFinal ? undefined : newAgg.get(pid);
        const oldQ = o?.qty ?? 0;
        const oldV = o?.valor ?? 0;
        const newQ = n?.qty ?? 0;
        const newV = n?.valor ?? 0;
        if (Math.abs(oldQ - newQ) < 1e-9 && Math.abs(oldV - newV) < 1e-6) continue;

        const stockFinal = stock - oldQ + newQ;
        if (stockFinal < 0) {
          throw errValidacion(
            `No se puede aplicar el cambio en "${pr[0].nombre}": parte de la mercadería de esta compra ya se vendió ` +
            `(stock actual ${stock}, la compra aportaba ${oldQ} y quedaría ${newQ}). Stock resultante: ${stockFinal}.`
          );
        }

        // Revertir el aporte original al costo promedio
        const stockR = stock - oldQ;
        let costoR = costo;
        if (oldQ > 0 && stockR > 0 && stock > 0) {
          costoR = Math.max(0, (stock * costo - oldV) / stockR);
        }
        const { nuevoStock, nuevoCosto } = calcularCostoPromedioPonderado(
          stockR, costoR, newQ, newQ > 0 ? newV / newQ : 0
        );
        await client.query(
          `UPDATE ${tP} SET stock_actual = $1::numeric, costo_promedio = $2::numeric, updated_at = now()
            WHERE id = $3::uuid AND empresa_id = $4::uuid`,
          [nuevoStock, nuevoCosto, pid, empresaId]
        );

        const { rows: vend } = await client.query<{ n: number }>(
          `SELECT count(*)::int AS n FROM ${tM}
            WHERE empresa_id = $1::uuid AND producto_id = $2::uuid AND tipo <> 'ENTRADA'
              AND fecha >= $3::timestamptz`,
          [empresaId, pid, actual.fecha]
        );
        if ((vend[0]?.n ?? 0) > 0) {
          warning =
            "Algunos productos ya tuvieron ventas/salidas posteriores a esta compra: el costo promedio se recalculó sobre el stock actual.";
        }
      }
    }

    // Cabecera (misma fila, no se recrea)
    const first = d.items[0];
    const subtotal = d.items.reduce((s, it) => s + it.subtotal, 0);
    const montoIva = d.items.reduce((s, it) => s + it.monto_iva, 0);
    const total = d.items.reduce((s, it) => s + it.total_linea, 0);
    const tc = Number(actual.tipo_cambio) || 1;
    const { rows: upd } = await client.query<CompraRow>(
      `UPDATE ${tC} SET
          proveedor_id = $3::uuid, proveedor_nombre = $4, producto_id = $5::uuid, producto_nombre = $6,
          cantidad = $7::numeric, costo_unitario = $8::numeric, costo_unitario_original = $9::numeric,
          iva_tipo = $10, subtotal = $11::numeric, monto_iva = $12::numeric, total = $13::numeric,
          tipo_pago = $14, plazo_dias = $15::integer, nro_timbrado = $16,
          numero_factura = $17, fecha_factura = $18::date,
          fecha = COALESCE($19::timestamptz, fecha), es_historico = $20::boolean, updated_at = now()
        WHERE id = $1::uuid AND empresa_id = $2::uuid
        RETURNING ${COLS}`,
      [
        compraId, empresaId, d.proveedor_id, proveedorNombre, first.producto_id, first.producto_nombre,
        first.cantidad, first.costo_unitario, first.costo_unitario / tc,
        first.iva_tipo, subtotal, montoIva, total,
        d.tipo_pago, d.plazo_dias, d.nro_timbrado,
        d.numero_factura, d.fecha_factura, fechaParam, esHistoricoFinal,
      ]
    );
    const compra = upd[0];

    // Líneas: se reemplaza el detalle (la cabecera y su factura adjunta se conservan)
    await client.query(`DELETE FROM ${tCI} WHERE compra_id = $1::uuid AND empresa_id = $2::uuid`, [compraId, empresaId]);
    for (const it of d.items) {
      await client.query(
        `INSERT INTO ${tCI} (empresa_id, compra_id, producto_id, producto_nombre, sku,
                             cantidad, costo_unitario, iva_tipo, subtotal, monto_iva, total_linea)
         VALUES ($1::uuid, $2::uuid, $3::uuid, $4, $5, $6::numeric, $7::numeric, $8, $9::numeric, $10::numeric, $11::numeric)`,
        [empresaId, compraId, it.producto_id, it.producto_nombre, it.sku,
         it.cantidad, it.costo_unitario, it.iva_tipo, it.subtotal, it.monto_iva, it.total_linea]
      );
    }

    // Movimientos ENTRADA: se actualizan los existentes (no se duplican)
    const { rows: movs } = await client.query<{ id: string; producto_id: string }>(
      `SELECT id, producto_id FROM ${tM}
        WHERE empresa_id = $1::uuid AND origen = 'compra' AND referencia = $2
        ORDER BY created_at ASC FOR UPDATE`,
      [empresaId, actual.numero_control]
    );
    const usados = new Set<string>();
    for (const m of movs) {
      const n = newAgg.get(m.producto_id);
      if (!n || usados.has(m.producto_id)) {
        await client.query(`DELETE FROM ${tM} WHERE id = $1::uuid`, [m.id]);
        continue;
      }
      usados.add(m.producto_id);
      await client.query(
        `UPDATE ${tM} SET cantidad = $2::numeric, costo_unitario = $3::numeric, fecha = $4::timestamptz,
                es_historico = $5::boolean, updated_at = now() WHERE id = $1::uuid`,
        [m.id, n.qty, n.qty > 0 ? n.valor / n.qty : 0, compra.fecha, esHistoricoFinal]
      );
    }
    for (const [pid, n] of newAgg) {
      if (usados.has(pid)) continue;
      await client.query(
        `INSERT INTO ${tM} (empresa_id, producto_id, producto_nombre, producto_sku, tipo, cantidad,
                            costo_unitario, origen, referencia, fecha, created_by, usuario_nombre, es_historico)
         SELECT $1::uuid, $2::uuid, $3, COALESCE(NULLIF($4, ''), p.sku, ''), 'ENTRADA', $5::numeric, $6::numeric,
                'compra', $7, $8::timestamptz, $9::uuid, $10, $11::boolean
           FROM ${tP} p WHERE p.id = $2::uuid`,
        [empresaId, pid, n.nombre, n.sku, n.qty, n.qty > 0 ? n.valor / n.qty : 0,
         actual.numero_control, compra.fecha, d.usuario_id, d.usuario_nombre, esHistoricoFinal]
      );
    }

    // Historial: datos anteriores y nuevos
    const snap = (c: CompraRow, items: CompraItemInput[]) => ({
      proveedor_id: c.proveedor_id, proveedor_nombre: c.proveedor_nombre,
      nro_timbrado: c.nro_timbrado, numero_factura: c.numero_factura, fecha_factura: c.fecha_factura,
      fecha: c.fecha, tipo_pago: c.tipo_pago, plazo_dias: c.plazo_dias,
      subtotal: Number(c.subtotal), monto_iva: Number(c.monto_iva), total: Number(c.total),
      items: items.map((i) => ({
        producto_id: i.producto_id, producto_nombre: i.producto_nombre, cantidad: i.cantidad,
        costo_unitario: i.costo_unitario, iva_tipo: i.iva_tipo, total_linea: i.total_linea,
      })),
    });
    await client.query(
      `INSERT INTO ${tH} (empresa_id, compra_id, numero_control, usuario_id, usuario_nombre, motivo,
                          datos_anteriores, datos_nuevos)
       VALUES ($1::uuid, $2::uuid, $3, $4::uuid, $5, $6, $7::jsonb, $8::jsonb)`,
      [empresaId, compraId, actual.numero_control, d.usuario_id, d.usuario_nombre, d.motivo,
       JSON.stringify(snap(actual, oldItems)), JSON.stringify(snap(compra, d.items))]
    );

    await client.query("COMMIT");
    return { compra, warning };
  } catch (err) {
    await client.query("ROLLBACK").catch(() => null);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Compat: compra mono-producto. Delega en la multiproducto con una sola línea.
 * Mantiene la firma original. Nota: ya NO reescribe precio_venta del producto
 * (decisión Fase 3 — el precio se gestiona en Inventario).
 */
export async function insertCompraConImpacto(
  schemaRaw: string,
  empresaId: string,
  d: InsertCompraInput
): Promise<CompraResult> {
  return insertCompraMultiConImpacto(schemaRaw, empresaId, {
    proveedor_id: d.proveedor_id,
    proveedor_nombre: d.proveedor_nombre,
    moneda: d.moneda,
    tipo_cambio: d.tipo_cambio,
    tipo_pago: d.tipo_pago,
    plazo_dias: d.plazo_dias,
    nro_timbrado: d.nro_timbrado,
    numero_factura: d.numero_factura ?? null,
    fecha_factura: d.fecha_factura ?? null,
    created_by: d.created_by,
    usuario_nombre: d.usuario_nombre,
    fecha: d.fecha ?? null,
    es_historico: d.es_historico ?? false,
    items: [{
      producto_id: d.producto_id,
      producto_nombre: d.producto_nombre,
      sku: "",
      cantidad: d.cantidad,
      costo_unitario: d.costo_unitario,
      costo_unitario_original: d.costo_unitario_original,
      iva_tipo: d.iva_tipo,
      subtotal: d.subtotal,
      monto_iva: d.monto_iva,
      total_linea: d.total,
    }],
  });
}
