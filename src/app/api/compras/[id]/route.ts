import { NextRequest, NextResponse } from "next/server";
import { getTenantSupabaseFromAuth } from "@/lib/supabase/tenant-api";
import { fetchDataSchemaForEmpresaId } from "@/lib/supabase/empresa-data-schema";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";
import {
  getCompraById,
  listCompraItems,
  listMovimientosDeCompra,
  listHistorialCompra,
  updateCompraConImpacto,
} from "@/lib/compras/server/compras-pg";
import type { CompraItemInput } from "@/lib/compras/server/compras-pg";
import { getCargaHistoricaConfig } from "@/lib/carga-historica/server";
import { validarFechaOperacion } from "@/lib/fechas/carga-historica";

/**
 * GET /api/compras/[id] — detalle de una compra: cabecera + líneas
 * (compras_items) + movimientos de inventario relacionados (origen='compra',
 * referencia=numero_control). La factura se obtiene aparte vía
 * GET /api/compras/[id]/factura (URL firmada on-demand).
 */
export async function GET(
  request: NextRequest,
  ctxParams: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctxParams.params;
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });

    const schema = await fetchDataSchemaForEmpresaId(ctx.auth.empresa_id);
    const compra = await getCompraById(schema, ctx.auth.empresa_id, id);
    if (!compra) return NextResponse.json(errorResponse(API_ERRORS.NOT_FOUND), { status: 404 });

    const [items, movimientos, historial] = await Promise.all([
      listCompraItems(schema, ctx.auth.empresa_id, id),
      listMovimientosDeCompra(schema, ctx.auth.empresa_id, compra.numero_control),
      listHistorialCompra(schema, ctx.auth.empresa_id, id).catch(() => []),
    ]);

    return NextResponse.json(successResponse({ compra, items, movimientos, historial }));
  } catch (err) {
    console.error("[/api/compras/[id] GET]", err instanceof Error ? err.message : err);
    return NextResponse.json(errorResponse("No se pudo cargar la compra."), { status: 500 });
  }
}

const IVA_OK = ["exenta", "5", "10"];
function ivaRate(t: string): number {
  return t === "5" ? 0.05 : t === "10" ? 0.1 : 0;
}

/**
 * PUT /api/compras/[id] — edita una compra registrada (cabecera + líneas) y
 * ajusta stock/costo promedio por las diferencias. Ver updateCompraConImpacto.
 */
export async function PUT(
  request: NextRequest,
  ctxParams: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await ctxParams.params;
    const ctx = await getTenantSupabaseFromAuth(request);
    if (!ctx) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const empresaId = ctx.auth.empresa_id;
    const schema = await fetchDataSchemaForEmpresaId(empresaId);
    const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
    const has = (k: string) => body[k] != null && String(body[k]).trim() !== "";

    if (!has("proveedor_id")) return NextResponse.json(errorResponse("Falta el proveedor."), { status: 400 });
    if (!has("nro_timbrado")) return NextResponse.json(errorResponse("Falta el N° de timbrado."), { status: 400 });
    if (!Array.isArray(body.items) || body.items.length === 0)
      return NextResponse.json(errorResponse("Agregá al menos una línea de producto."), { status: 400 });

    const items: CompraItemInput[] = [];
    for (const x of body.items as unknown[]) {
      const r = (x ?? {}) as Record<string, unknown>;
      const producto_id = String(r.producto_id ?? "").trim();
      const cantidad = Number(r.cantidad) || 0;
      const costo = Number(r.costo_unitario) || 0;
      if (!producto_id) return NextResponse.json(errorResponse("Cada línea debe tener un producto."), { status: 400 });
      if (cantidad <= 0) return NextResponse.json(errorResponse("La cantidad de cada línea debe ser mayor a 0."), { status: 400 });
      if (costo <= 0) return NextResponse.json(errorResponse("El costo unitario de cada línea debe ser mayor a 0."), { status: 400 });
      const iva_tipo = IVA_OK.includes(String(r.iva_tipo)) ? String(r.iva_tipo) : "10";
      const subtotal = cantidad * costo;
      const monto_iva = subtotal * ivaRate(iva_tipo);
      items.push({
        producto_id,
        producto_nombre: String(r.producto_nombre ?? ""),
        sku: String(r.sku ?? ""),
        cantidad,
        costo_unitario: costo,
        costo_unitario_original: costo,
        iva_tipo,
        subtotal,
        monto_iva,
        total_linea: subtotal + monto_iva,
      });
    }

    const actual = await getCompraById(schema, empresaId, id);
    if (!actual) return NextResponse.json(errorResponse(API_ERRORS.NOT_FOUND), { status: 404 });

    // Fecha: solo se valida si cambió (la actual ya existe en el sistema).
    let fecha: string | null = null;
    let esHistoricoNuevo: boolean | null = null;
    if (has("fecha")) {
      const nueva = String(body.fecha).slice(0, 10);
      const actualYmd = new Date(actual.fecha).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
      if (nueva !== actualYmd) {
        const cfg = await getCargaHistoricaConfig(schema, empresaId);
        const v = validarFechaOperacion({
          fecha: nueva,
          fechaCorte: cfg.fechaCorte ?? "",
          cargaHistoricaHabilitada: cfg.habilitada,
        });
        if (!v.ok) return NextResponse.json(errorResponse(v.error ?? "Fecha inválida."), { status: 400 });
        fecha = `${v.fechaNorm}T12:00:00-04:00`;
        esHistoricoNuevo = v.esHistorico;
      }
    }

    try {
      const out = await updateCompraConImpacto(schema, empresaId, id, {
        proveedor_id: String(body.proveedor_id),
        nro_timbrado: String(body.nro_timbrado).trim().toUpperCase(),
        numero_factura: has("numero_factura") ? String(body.numero_factura).trim() : null,
        fecha_factura: has("fecha_factura") && /^\d{4}-\d{2}-\d{2}$/.test(String(body.fecha_factura).trim())
          ? String(body.fecha_factura).trim() : null,
        tipo_pago: body.tipo_pago === "credito" ? "credito" : "contado",
        plazo_dias: has("plazo_dias") ? parseInt(String(body.plazo_dias), 10) || null : null,
        fecha,
        es_historico_nuevo: esHistoricoNuevo,
        motivo: has("motivo") ? String(body.motivo).trim() : null,
        usuario_id: ctx.auth.usuarioCatalogId ?? null,
        usuario_nombre: ctx.auth.usuarioNombre ?? ctx.auth.user?.email ?? null,
        items,
      });
      return NextResponse.json(successResponse({ compra: out.compra, warning: out.warning }));
    } catch (e) {
      const code = (e as { code?: string })?.code;
      if (code === "VALIDACION") {
        return NextResponse.json(errorResponse((e as Error).message), { status: 400 });
      }
      console.error("[/api/compras/[id] PUT]", e instanceof Error ? e.message : e);
      return NextResponse.json(errorResponse("No se pudo guardar la edición de la compra."), { status: 500 });
    }
  } catch (err) {
    console.error("[/api/compras/[id] PUT] outer", err instanceof Error ? err.message : err);
    return NextResponse.json(errorResponse("No se pudo guardar la edición de la compra."), { status: 500 });
  }
}
