"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";
import MontoInput from "@/components/ui/MontoInput";
import PageHeader from "@/components/ui/PageHeader";
import { getCompraDetalle, updateCompra } from "@/lib/compras/storage";
import { getProveedores } from "@/lib/proveedores/storage";
import { getProductos } from "@/lib/inventario/storage";
import type { TipoIva, TipoPago, CompraItem, Compra } from "@/lib/compras/types";
import type { Proveedor } from "@/lib/proveedores/types";
import type { Producto } from "@/lib/inventario/types";

function formatGs(valor: number) {
  return `Gs. ${Math.round(valor).toLocaleString("es-PY")}`;
}
function ivaRate(t: TipoIva) {
  return t === "5" ? 0.05 : t === "10" ? 0.1 : 0;
}

const inputClass =
  "w-full border border-slate-200 rounded-lg px-3 py-2 outline-none focus:ring-2 focus:ring-[#0EA5E9] focus:outline-none bg-white text-sm";
const labelClass = "block text-sm font-medium text-slate-700 mb-2";

interface Linea {
  producto_id: string;
  cantidad: string;
  costo_input: string; // en la moneda de la compra
  iva_tipo: TipoIva;
}

function ymd(iso: string): string {
  try {
    return new Date(iso).toLocaleDateString("en-CA", { timeZone: "America/Asuncion" });
  } catch {
    return "";
  }
}

export default function EditarCompraPage() {
  const params = useParams();
  const router = useRouter();
  const id = (params?.id as string) ?? "";

  const [compra, setCompra] = useState<Compra | null>(null);
  const [proveedores, setProveedores] = useState<Proveedor[]>([]);
  const [productos, setProductos] = useState<Producto[]>([]);
  const [cargando, setCargando] = useState(true);
  const [noEncontrada, setNoEncontrada] = useState(false);
  const [header, setHeader] = useState({
    proveedor_id: "", nro_timbrado: "", numero_factura: "", fecha_factura: "", fecha: "",
    tipo_pago: "contado" as TipoPago, plazo_dias: "", motivo: "",
  });
  const [lineas, setLineas] = useState<Linea[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  useEffect(() => {
    if (!id) return;
    let cancel = false;
    (async () => {
      const [d, provs, prods] = await Promise.all([getCompraDetalle(id), getProveedores(), getProductos()]);
      if (cancel) return;
      setProveedores(provs);
      setProductos(prods);
      if (!d) { setNoEncontrada(true); setCargando(false); return; }
      const c = d.compra;
      const tc = c.moneda === "USD" && c.tipo_cambio > 0 ? c.tipo_cambio : 1;
      setCompra(c);
      setHeader({
        proveedor_id: String(c.proveedor_id),
        nro_timbrado: c.nro_timbrado ?? "",
        numero_factura: c.numero_factura ?? "",
        fecha_factura: c.fecha_factura ?? "",
        fecha: ymd(c.fecha),
        tipo_pago: c.tipo_pago,
        plazo_dias: c.plazo_dias != null ? String(c.plazo_dias) : "",
        motivo: "",
      });
      const base = d.items.length > 0
        ? d.items.map((i) => ({ producto_id: i.producto_id, cantidad: i.cantidad, costo: i.costo_unitario, iva: i.iva_tipo }))
        : [{ producto_id: c.producto_id, cantidad: c.cantidad, costo: c.costo_unitario, iva: c.iva_tipo }];
      setLineas(base.map((b) => ({
        producto_id: b.producto_id,
        cantidad: String(b.cantidad),
        costo_input: String(Math.round((b.costo / tc) * 100) / 100),
        iva_tipo: (b.iva === "5" || b.iva === "10" ? b.iva : "exenta") as TipoIva,
      })));
      setCargando(false);
    })();
    return () => { cancel = true; };
  }, [id]);

  const tc = compra && compra.moneda === "USD" ? compra.tipo_cambio : 1;

  function calc(l: Linea) {
    const cant = parseFloat(String(l.cantidad).replace(",", ".")) || 0;
    const costo = (parseFloat(l.costo_input) || 0) * tc;
    const subtotal = cant * costo;
    const iva = subtotal * ivaRate(l.iva_tipo);
    return { cant, costo, subtotal, iva, total: subtotal + iva };
  }
  const calculos = lineas.map(calc);
  const totalSub = calculos.reduce((s, c) => s + c.subtotal, 0);
  const totalIva = calculos.reduce((s, c) => s + c.iva, 0);
  const totalGen = calculos.reduce((s, c) => s + c.total, 0);

  function setLinea(idx: number, patch: Partial<Linea>) {
    setLineas((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  async function guardar(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    if (!header.proveedor_id) return setError("Seleccioná un proveedor.");
    if (!header.nro_timbrado.trim()) return setError("Ingresá el N° de timbrado.");
    if (lineas.length === 0) return setError("La compra debe tener al menos una línea.");
    const items: CompraItem[] = [];
    for (let i = 0; i < lineas.length; i++) {
      const l = lineas[i];
      const c = calculos[i];
      const p = productos.find((x) => x.id === l.producto_id);
      if (!p) return setError(`Seleccioná el producto de la línea ${i + 1}.`);
      if (c.cant <= 0) return setError(`La cantidad de la línea ${i + 1} debe ser mayor a 0.`);
      if (c.costo <= 0) return setError(`El costo de la línea ${i + 1} debe ser mayor a 0.`);
      items.push({
        producto_id: p.id, producto_nombre: p.nombre, sku: p.sku,
        cantidad: c.cant, costo_unitario: c.costo,
        costo_unitario_original: parseFloat(l.costo_input) || 0,
        iva_tipo: l.iva_tipo, subtotal: c.subtotal, monto_iva: c.iva, total_linea: c.total,
      });
    }
    const ok = window.confirm(
      `¿Guardar los cambios de la compra ${compra?.numero_control}?\n\nSe actualizarán el stock y el costo promedio según las diferencias, y quedará registrado en el historial de modificaciones.\nNuevo total: ${formatGs(totalGen)}`
    );
    if (!ok) return;
    setGuardando(true);
    try {
      const res = await updateCompra(id, {
        proveedor_id: header.proveedor_id,
        nro_timbrado: header.nro_timbrado.trim().toUpperCase(),
        numero_factura: header.numero_factura.trim() || undefined,
        fecha_factura: header.fecha_factura || undefined,
        fecha: header.fecha || undefined,
        tipo_pago: header.tipo_pago,
        plazo_dias: header.tipo_pago === "credito" && header.plazo_dias ? parseInt(header.plazo_dias) : undefined,
        motivo: header.motivo.trim() || undefined,
        items,
      });
      if (!res.success) { setError(res.error); return; }
      if (res.warning) alert(res.warning);
      router.push(`/compras/${id}`);
    } finally {
      setGuardando(false);
    }
  }

  if (cargando) {
    return (
      <div className="space-y-8">
        <PageHeader eyebrow="San Antonio · Adquisiciones" title="Editar compra" backHref={`/compras/${id}`} backLabel="Detalle" />
        <p className="text-slate-500 animate-pulse">Cargando…</p>
      </div>
    );
  }
  if (noEncontrada || !compra) {
    return (
      <div className="space-y-8">
        <PageHeader eyebrow="San Antonio · Adquisiciones" title="Editar compra" backHref="/compras" backLabel="Compras" />
        <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 text-slate-500">No se encontró la compra solicitada.</div>
      </div>
    );
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="San Antonio · Adquisiciones"
        title={`Editar compra ${compra.numero_control}`}
        description="Corregí los datos y guardá. El stock y el costo se ajustan solo por la diferencia."
        backHref={`/compras/${id}`}
        backLabel="Detalle"
      />
      <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 max-w-4xl">
        <form className="space-y-8" onSubmit={guardar}>
          <section className="space-y-4">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-widest">Comprobante y proveedor</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="sm:col-span-2">
                <label className={labelClass}>Proveedor</label>
                <select value={header.proveedor_id} onChange={(e) => setHeader((p) => ({ ...p, proveedor_id: e.target.value }))} className={inputClass}>
                  <option value="">Seleccionar proveedor...</option>
                  {proveedores.map((p) => (
                    <option key={p.id} value={String(p.id)}>{p.nombre} — RUC {p.ruc}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className={labelClass}>N° de timbrado</label>
                <input type="text" value={header.nro_timbrado} onChange={(e) => setHeader((p) => ({ ...p, nro_timbrado: e.target.value }))} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>N° de factura</label>
                <input type="text" value={header.numero_factura} onChange={(e) => setHeader((p) => ({ ...p, numero_factura: e.target.value }))} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Fecha de factura</label>
                <input type="date" value={header.fecha_factura} onChange={(e) => setHeader((p) => ({ ...p, fecha_factura: e.target.value }))} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Fecha de la compra</label>
                <input type="date" value={header.fecha} onChange={(e) => setHeader((p) => ({ ...p, fecha: e.target.value }))} className={inputClass} />
              </div>
              <div>
                <label className={labelClass}>Tipo de pago</label>
                <select value={header.tipo_pago} onChange={(e) => setHeader((p) => ({ ...p, tipo_pago: e.target.value as TipoPago }))} className={inputClass}>
                  <option value="contado">Contado</option>
                  <option value="credito">Crédito</option>
                </select>
              </div>
              {header.tipo_pago === "credito" && (
                <div>
                  <label className={labelClass}>Plazo (días)</label>
                  <input type="number" min={1} value={header.plazo_dias} onChange={(e) => setHeader((p) => ({ ...p, plazo_dias: e.target.value }))} className={inputClass} />
                </div>
              )}
            </div>
          </section>

          <section className="space-y-3">
            <h3 className="text-xs font-semibold text-gray-400 uppercase tracking-widest">
              Productos de la compra ({compra.moneda === "USD" ? `USD, TC ${tc.toLocaleString("es-PY")}` : "Guaraníes"})
            </h3>
            <div className="space-y-3">
              {lineas.map((l, idx) => (
                <div key={idx} className="grid grid-cols-1 md:grid-cols-12 gap-3 items-end rounded-xl border border-slate-200 p-3">
                  <div className="md:col-span-4">
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Producto</label>
                    <select value={l.producto_id} onChange={(e) => setLinea(idx, { producto_id: e.target.value })} className={inputClass}>
                      <option value="">Seleccionar producto...</option>
                      {productos.map((p) => (
                        <option key={p.id} value={p.id}>{p.nombre} — {p.sku}</option>
                      ))}
                    </select>
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Cantidad</label>
                    <input type="text" inputMode="decimal" placeholder="Ej: 20,5" value={l.cantidad} onChange={(e) => { const v = e.target.value; if (/^\d*[.,]?\d*$/.test(v)) setLinea(idx, { cantidad: v }); }} className={inputClass} />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">Costo unitario</label>
                    <MontoInput value={l.costo_input} onChange={(n) => setLinea(idx, { costo_input: String(n) })}
                      className={inputClass} decimals={compra.moneda === "USD"} />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-xs font-medium text-slate-600 mb-1.5">IVA</label>
                    <select value={l.iva_tipo} onChange={(e) => setLinea(idx, { iva_tipo: e.target.value as TipoIva })} className={inputClass}>
                      <option value="exenta">Exenta</option>
                      <option value="5">5%</option>
                      <option value="10">10%</option>
                    </select>
                  </div>
                  <div className="md:col-span-2 flex items-center justify-between gap-2">
                    <span className="text-sm font-semibold tabular-nums text-slate-800">{formatGs(calculos[idx].total)}</span>
                    <button type="button" onClick={() => setLineas((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-xs text-red-600 hover:text-red-800 border border-slate-200 rounded px-2 py-1 hover:bg-red-50">
                      Quitar
                    </button>
                  </div>
                </div>
              ))}
            </div>
            <button type="button"
              onClick={() => setLineas((prev) => [...prev, { producto_id: "", cantidad: "", costo_input: "", iva_tipo: "10" }])}
              className="text-sm text-sky-700 hover:text-sky-900 border border-sky-200 hover:bg-sky-50 px-4 py-2 rounded-lg">
              Agregar producto
            </button>

            <div className="flex justify-end">
              <div className="w-full sm:w-72 space-y-1.5">
                <div className="flex justify-between text-sm text-gray-600"><span>Subtotal</span><span className="tabular-nums font-medium">{formatGs(totalSub)}</span></div>
                <div className="flex justify-between text-sm text-gray-600"><span>IVA</span><span className="tabular-nums font-medium">{totalIva > 0 ? formatGs(totalIva) : "—"}</span></div>
                <div className="flex justify-between text-base font-bold text-gray-900 pt-2 border-t border-gray-200"><span>TOTAL</span><span className="tabular-nums">{formatGs(totalGen)}</span></div>
              </div>
            </div>
          </section>

          <section className="space-y-3">
            <div>
              <label className={labelClass}>Motivo de la corrección (opcional)</label>
              <input type="text" value={header.motivo} onChange={(e) => setHeader((p) => ({ ...p, motivo: e.target.value }))}
                placeholder="Ej: cantidad mal cargada" className={inputClass} />
            </div>
            <p className="text-xs text-slate-500">
              La factura adjunta se conserva. Si parte de la mercadería ya se vendió y el cambio dejaría el stock en negativo, el sistema no permite guardar.
            </p>
          </section>

          {error && (
            <div className="bg-red-50 border border-red-200 rounded-lg p-3"><p className="text-sm text-red-700">{error}</p></div>
          )}

          <div className="flex gap-4 pt-2">
            <button type="submit" disabled={guardando}
              className="bg-[#0EA5E9] hover:bg-[#0284C7] text-white px-5 py-3 rounded-lg text-sm font-medium transition-colors shadow-sm disabled:opacity-40 disabled:cursor-not-allowed active:scale-95">
              {guardando ? "Guardando..." : "Guardar cambios"}
            </button>
            <button type="button" onClick={() => router.push(`/compras/${id}`)}
              className="border border-slate-200 px-5 py-3 rounded-lg text-sm hover:bg-slate-50 transition-colors">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
