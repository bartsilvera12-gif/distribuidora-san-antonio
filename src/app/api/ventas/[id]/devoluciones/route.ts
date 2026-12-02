import { NextRequest, NextResponse } from "next/server";
import { getUserAndEmpresa } from "@/lib/middleware/auth";
import { fetchDataSchemaForEmpresaId, createServiceRoleClientWithDbSchema } from "@/lib/supabase/empresa-data-schema";
import { successResponse, errorResponse } from "@/lib/api/response";
import { API_ERRORS } from "@/lib/api/errors";

const TRATAMIENTOS = ["reembolso", "saldo_a_favor", "cambio_mercaderia"] as const;

type Params = { params: Promise<{ id: string }> };

interface ItemRow {
  id: string;
  producto_id: string;
  producto_nombre: string;
  sku: string;
  cantidad: number | string;
  total_linea: number | string;
}

/**
 * GET /api/ventas/[id]/devoluciones
 * Devuelve la venta, sus líneas con cantidad devuelta / pendiente y el historial de devoluciones.
 */
export async function GET(request: NextRequest, { params }: Params) {
  try {
    const auth = await getUserAndEmpresa(request);
    if (!auth) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { id } = await params;
    const schema = await fetchDataSchemaForEmpresaId(auth.empresa_id);
    const sb = createServiceRoleClientWithDbSchema(schema);

    const vq = await sb
      .from("ventas")
      .select("id, numero_control, total, moneda, fecha, es_historico")
      .eq("id", id)
      .eq("empresa_id", auth.empresa_id)
      .maybeSingle();
    if (vq.error) throw new Error(vq.error.message);
    if (!vq.data) return NextResponse.json(errorResponse("Venta no encontrada."), { status: 404 });

    const iq = await sb
      .from("ventas_items")
      .select("id, producto_id, producto_nombre, sku, cantidad, total_linea")
      .eq("venta_id", id)
      .eq("empresa_id", auth.empresa_id);
    if (iq.error) throw new Error(iq.error.message);

    const dq = await sb
      .from("ventas_devoluciones")
      .select("id, numero, fecha, motivo, tratamiento_importe, monto_total, observaciones, usuario_nombre")
      .eq("venta_id", id)
      .eq("empresa_id", auth.empresa_id)
      .order("fecha", { ascending: false });
    if (dq.error) throw new Error(dq.error.message);

    const diq = await sb
      .from("ventas_devoluciones_items")
      .select("devolucion_id, venta_item_id, producto_nombre, sku, cantidad, reintegra_stock, monto")
      .eq("venta_id", id)
      .eq("empresa_id", auth.empresa_id);
    if (diq.error) throw new Error(diq.error.message);

    const devueltoPorItem = new Map<string, number>();
    for (const r of diq.data ?? []) {
      const k = String(r.venta_item_id);
      devueltoPorItem.set(k, (devueltoPorItem.get(k) ?? 0) + Number(r.cantidad));
    }

    const items = ((iq.data ?? []) as unknown as ItemRow[]).map((r) => {
      const vendida = Number(r.cantidad);
      const devuelta = devueltoPorItem.get(r.id) ?? 0;
      return {
        id: r.id,
        producto_nombre: r.producto_nombre,
        sku: r.sku,
        cantidad_vendida: vendida,
        cantidad_devuelta: devuelta,
        cantidad_pendiente: Math.max(0, vendida - devuelta),
        precio_unitario: vendida > 0 ? Number(r.total_linea) / vendida : 0,
      };
    });

    const historial = (dq.data ?? []).map((d) => ({
      ...d,
      items: (diq.data ?? []).filter((i) => i.devolucion_id === d.id),
    }));

    return NextResponse.json(successResponse({ venta: vq.data, items, devoluciones: historial }));
  } catch (err) {
    console.error("[/api/ventas/[id]/devoluciones GET]", err instanceof Error ? err.message : err);
    return NextResponse.json(errorResponse("No se pudieron cargar las devoluciones."), { status: 500 });
  }
}

/**
 * POST /api/ventas/[id]/devoluciones
 * body: { motivo, tratamiento_importe, observaciones?, items: [{ venta_item_id, cantidad, reintegra_stock }] }
 * No modifica la venta original: registra la devolución y, si corresponde, un movimiento de ENTRADA.
 */
export async function POST(request: NextRequest, { params }: Params) {
  try {
    const auth = await getUserAndEmpresa(request);
    if (!auth) return NextResponse.json(errorResponse(API_ERRORS.UNAUTHORIZED), { status: 401 });
    const { id } = await params;

    let body: Record<string, unknown>;
    try {
      body = (await request.json()) as Record<string, unknown>;
    } catch {
      return NextResponse.json(errorResponse("JSON inválido."), { status: 400 });
    }

    const motivo = typeof body.motivo === "string" ? body.motivo.trim() : "";
    if (!motivo) return NextResponse.json(errorResponse("Indicá el motivo de la devolución."), { status: 400 });
    const tratamiento = body.tratamiento_importe as (typeof TRATAMIENTOS)[number];
    if (!TRATAMIENTOS.includes(tratamiento)) {
      return NextResponse.json(errorResponse("Indicá el tratamiento del importe."), { status: 400 });
    }
    const observaciones =
      typeof body.observaciones === "string" && body.observaciones.trim() ? body.observaciones.trim().slice(0, 2000) : null;

    const rawItems = Array.isArray(body.items) ? (body.items as Array<Record<string, unknown>>) : [];
    const pedidos = rawItems
      .map((r) => ({
        venta_item_id: String(r.venta_item_id ?? ""),
        cantidad: Number(r.cantidad),
        reintegra_stock: r.reintegra_stock === true,
      }))
      .filter((r) => r.venta_item_id && r.cantidad > 0);
    if (pedidos.length === 0) {
      return NextResponse.json(errorResponse("Indicá al menos una cantidad a devolver."), { status: 400 });
    }
    if (new Set(pedidos.map((p) => p.venta_item_id)).size !== pedidos.length) {
      return NextResponse.json(errorResponse("Hay líneas repetidas en la devolución."), { status: 400 });
    }

    const schema = await fetchDataSchemaForEmpresaId(auth.empresa_id);
    const sb = createServiceRoleClientWithDbSchema(schema);
    const empresaId = auth.empresa_id;

    const vq = await sb
      .from("ventas")
      .select("id, cliente_id, numero_control, es_historico")
      .eq("id", id)
      .eq("empresa_id", empresaId)
      .maybeSingle();
    if (vq.error) throw new Error(vq.error.message);
    if (!vq.data) return NextResponse.json(errorResponse("Venta no encontrada."), { status: 404 });
    const venta = vq.data as { id: string; cliente_id: string | null; numero_control: string; es_historico: boolean };

    const iq = await sb
      .from("ventas_items")
      .select("id, producto_id, producto_nombre, sku, cantidad, total_linea")
      .eq("venta_id", id)
      .eq("empresa_id", empresaId);
    if (iq.error) throw new Error(iq.error.message);
    const itemsVenta = new Map(((iq.data ?? []) as unknown as ItemRow[]).map((r) => [r.id, r]));

    const prevQ = await sb
      .from("ventas_devoluciones_items")
      .select("venta_item_id, cantidad")
      .eq("venta_id", id)
      .eq("empresa_id", empresaId);
    if (prevQ.error) throw new Error(prevQ.error.message);
    const yaDevuelto = new Map<string, number>();
    for (const r of prevQ.data ?? []) {
      const k = String(r.venta_item_id);
      yaDevuelto.set(k, (yaDevuelto.get(k) ?? 0) + Number(r.cantidad));
    }

    // Validación de cantidades
    for (const p of pedidos) {
      const it = itemsVenta.get(p.venta_item_id);
      if (!it) return NextResponse.json(errorResponse("Una línea no pertenece a esta venta."), { status: 400 });
      const pendiente = Number(it.cantidad) - (yaDevuelto.get(p.venta_item_id) ?? 0);
      if (p.cantidad > pendiente + 1e-9) {
        return NextResponse.json(
          errorResponse(
            `No se puede devolver ${p.cantidad} de "${it.producto_nombre}": solo quedan ${pendiente} pendientes de devolución.`
          ),
          { status: 400 }
        );
      }
    }

    // Productos (para stock y presentaciones)
    const prodIds = [...new Set(pedidos.map((p) => itemsVenta.get(p.venta_item_id)!.producto_id))];
    const pq = await sb
      .from("productos")
      .select("id, stock_actual, costo_promedio, nombre, sku, controla_stock, producto_base_id, unidades_por_base")
      .eq("empresa_id", empresaId)
      .in("id", prodIds);
    if (pq.error) throw new Error(pq.error.message);
    const prods = new Map((pq.data ?? []).map((r) => [String(r.id), r]));

    // Número de devolución DEV-000001
    const maxQ = await sb
      .from("ventas_devoluciones")
      .select("numero")
      .eq("empresa_id", empresaId)
      .like("numero", "DEV-%")
      .order("numero", { ascending: false })
      .limit(1);
    if (maxQ.error) throw new Error(maxQ.error.message);
    const last = (maxQ.data?.[0] as { numero?: string } | undefined)?.numero?.match(/^DEV-(\d+)$/);
    const numero = `DEV-${String((last ? parseInt(last[1], 10) : 0) + 1).padStart(6, "0")}`;

    const lineas = pedidos.map((p) => {
      const it = itemsVenta.get(p.venta_item_id)!;
      const unit = Number(it.cantidad) > 0 ? Number(it.total_linea) / Number(it.cantidad) : 0;
      return { p, it, unit, monto: Math.round(unit * p.cantidad) };
    });
    const montoTotal = lineas.reduce((s, l) => s + l.monto, 0);
    const ahora = new Date().toISOString();

    const ins = await sb
      .from("ventas_devoluciones")
      .insert({
        empresa_id: empresaId,
        venta_id: id,
        cliente_id: venta.cliente_id,
        numero,
        fecha: ahora,
        motivo,
        tratamiento_importe: tratamiento,
        monto_total: montoTotal,
        observaciones,
        created_by: auth.usuarioCatalogId ?? null,
        usuario_nombre: auth.usuarioNombre ?? auth.user?.email ?? null,
      })
      .select("id")
      .single();
    if (ins.error) throw new Error(ins.error.message);
    const devId = String((ins.data as { id: string }).id);

    const rollback = async () => {
      try {
        await sb.from("ventas_devoluciones_items").delete().eq("devolucion_id", devId).eq("empresa_id", empresaId);
        await sb.from("ventas_devoluciones").delete().eq("id", devId).eq("empresa_id", empresaId);
      } catch {}
    };

    const stockAplicado: Array<{ id: string; stockPrevio: number }> = [];
    try {
      const itemsIns = await sb.from("ventas_devoluciones_items").insert(
        lineas.map((l) => ({
          empresa_id: empresaId,
          devolucion_id: devId,
          venta_id: id,
          venta_item_id: l.it.id,
          producto_id: l.it.producto_id,
          producto_nombre: l.it.producto_nombre,
          sku: l.it.sku,
          cantidad: l.p.cantidad,
          reintegra_stock: l.p.reintegra_stock,
          precio_unitario: l.unit,
          monto: l.monto,
        }))
      );
      if (itemsIns.error) throw new Error(itemsIns.error.message);

      // Reintegro de stock solo de lo que está en condiciones de reventa.
      // Ventas históricas no descontaron stock en vivo, así que tampoco lo reintegran.
      if (!venta.es_historico) {
        for (const l of lineas) {
          if (!l.p.reintegra_stock) continue;
          const prod = prods.get(l.it.producto_id);
          if (!prod || prod.controla_stock === false) continue;
          const factor = Number(prod.unidades_por_base ?? 1);
          let destId = String(prod.id);
          let mult = 1;
          if (prod.producto_base_id && factor > 0) {
            destId = String(prod.producto_base_id);
            mult = factor;
          }
          const cantBase = l.p.cantidad * mult;
          const dq = await sb
            .from("productos")
            .select("id, stock_actual, costo_promedio, nombre, sku")
            .eq("id", destId)
            .eq("empresa_id", empresaId)
            .single();
          if (dq.error) throw new Error(dq.error.message);
          const d = dq.data as { id: string; stock_actual: number | string; costo_promedio: number | string; nombre: string; sku: string };
          const previo = Number(d.stock_actual);
          const upd = await sb
            .from("productos")
            .update({ stock_actual: previo + cantBase })
            .eq("id", destId)
            .eq("empresa_id", empresaId);
          if (upd.error) throw new Error(upd.error.message);
          stockAplicado.push({ id: destId, stockPrevio: previo });

          const mov = await sb.from("movimientos_inventario").insert({
            empresa_id: empresaId,
            producto_id: destId,
            producto_nombre: d.nombre,
            producto_sku: d.sku,
            tipo: "ENTRADA",
            cantidad: cantBase,
            costo_unitario: Number(d.costo_promedio),
            origen: "devolucion_venta",
            referencia: `${numero} (${venta.numero_control})`,
            fecha: ahora,
            venta_id: id,
            created_by: auth.usuarioCatalogId ?? null,
            usuario_nombre: auth.usuarioNombre ?? auth.user?.email ?? null,
            es_historico: false,
          });
          if (mov.error) throw new Error(mov.error.message);
        }
      }
    } catch (e) {
      for (const s of stockAplicado.reverse()) {
        try {
          await sb.from("productos").update({ stock_actual: s.stockPrevio }).eq("id", s.id).eq("empresa_id", empresaId);
        } catch {}
      }
      try {
        await sb.from("movimientos_inventario").delete().eq("venta_id", id).eq("origen", "devolucion_venta").eq("referencia", `${numero} (${venta.numero_control})`).eq("empresa_id", empresaId);
      } catch {}
      await rollback();
      throw e;
    }

    return NextResponse.json(successResponse({ devolucion: { id: devId, numero, monto_total: montoTotal } }));
  } catch (err) {
    console.error("[/api/ventas/[id]/devoluciones POST]", err instanceof Error ? err.message : err);
    return NextResponse.json(errorResponse("No se pudo registrar la devolución."), { status: 500 });
  }
}
