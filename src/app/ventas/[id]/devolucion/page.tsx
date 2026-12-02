"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams } from "next/navigation";
import PageHeader from "@/components/ui/PageHeader";
import Button from "@/components/ui/Button";
import { fetchWithSupabaseSession } from "@/lib/api/fetch-with-supabase-session";

interface ItemInfo {
  id: string;
  producto_nombre: string;
  sku: string;
  cantidad_vendida: number;
  cantidad_devuelta: number;
  cantidad_pendiente: number;
  precio_unitario: number;
}

interface DevolucionItem {
  venta_item_id: string;
  producto_nombre: string;
  sku: string;
  cantidad: number | string;
  reintegra_stock: boolean;
  monto: number | string;
}

interface Devolucion {
  id: string;
  numero: string;
  fecha: string;
  motivo: string;
  tratamiento_importe: string;
  monto_total: number | string;
  observaciones: string | null;
  usuario_nombre: string | null;
  items: DevolucionItem[];
}

interface Datos {
  venta: { id: string; numero_control: string; total: number | string; fecha: string };
  items: ItemInfo[];
  devoluciones: Devolucion[];
}

const TRATAMIENTO_LABEL: Record<string, string> = {
  reembolso: "Reembolso",
  saldo_a_favor: "Saldo a favor",
  cambio_mercaderia: "Cambio de mercadería",
};

const gs = (n: number) => `Gs. ${Math.round(n).toLocaleString("es-PY")}`;
const inputClass =
  "border border-slate-200 rounded-lg px-3 py-2 text-sm bg-white focus:ring-2 focus:ring-[#0EA5E9] focus:outline-none";

export default function DevolucionVentaPage() {
  const params = useParams<{ id: string }>();
  const ventaId = params.id;
  const [datos, setDatos] = useState<Datos | null>(null);
  const [cargando, setCargando] = useState(true);
  const [cantidades, setCantidades] = useState<Record<string, string>>({});
  const [reintegra, setReintegra] = useState<Record<string, boolean>>({});
  const [motivo, setMotivo] = useState("");
  const [tratamiento, setTratamiento] = useState("reembolso");
  const [observaciones, setObservaciones] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [guardando, setGuardando] = useState(false);

  const cargar = useCallback(async () => {
    try {
      const res = await fetchWithSupabaseSession(`/api/ventas/${ventaId}/devoluciones`, { cache: "no-store" });
      const json = (await res.json()) as { success?: boolean; data?: Datos; error?: string };
      if (!res.ok || !json.success || !json.data) {
        setError(json.error ?? "No se pudo cargar la venta.");
      } else {
        setDatos(json.data);
      }
    } catch {
      setError("Error de red.");
    } finally {
      setCargando(false);
    }
  }, [ventaId]);

  useEffect(() => {
    void cargar();
  }, [cargar]);

  const lineas = (datos?.items ?? []).filter((i) => Number(cantidades[i.id]) > 0);
  const montoEstimado = lineas.reduce((s, i) => s + Number(cantidades[i.id]) * i.precio_unitario, 0);

  async function guardar() {
    setError(null);
    setOk(null);
    if (lineas.length === 0) return setError("Indicá la cantidad a devolver de al menos un producto.");
    for (const i of lineas) {
      if (Number(cantidades[i.id]) > i.cantidad_pendiente) {
        return setError(`"${i.producto_nombre}": solo quedan ${i.cantidad_pendiente} pendientes de devolución.`);
      }
    }
    if (!motivo.trim()) return setError("Indicá el motivo de la devolución.");
    setGuardando(true);
    try {
      const res = await fetchWithSupabaseSession(`/api/ventas/${ventaId}/devoluciones`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          motivo,
          tratamiento_importe: tratamiento,
          observaciones,
          items: lineas.map((i) => ({
            venta_item_id: i.id,
            cantidad: Number(cantidades[i.id]),
            reintegra_stock: reintegra[i.id] === true,
          })),
        }),
      });
      const json = (await res.json()) as {
        success?: boolean;
        data?: { devolucion?: { numero: string } };
        error?: string;
      };
      if (!res.ok || !json.success) {
        setError(json.error ?? "No se pudo registrar la devolución.");
      } else {
        setOk(`Devolución ${json.data?.devolucion?.numero ?? ""} registrada.`);
        setCantidades({});
        setReintegra({});
        setMotivo("");
        setObservaciones("");
        await cargar();
      }
    } catch {
      setError("Error de red.");
    } finally {
      setGuardando(false);
    }
  }

  return (
    <div className="space-y-8">
      <PageHeader
        eyebrow="San Antonio · Operaciones"
        title={datos ? `Devolución de ${datos.venta.numero_control}` : "Devolución de venta"}
        description="Registrá devoluciones totales o parciales de la venta original"
        actions={
          <Button href="/ventas" size="sm" variant="secondary">
            Volver a ventas
          </Button>
        }
      />

      {cargando && <p className="text-sm text-gray-400">Cargando…</p>}
      {error && <p className="text-sm text-red-600">{error}</p>}
      {ok && <p className="text-sm text-green-700 font-medium">{ok}</p>}

      {datos && (
        <>
          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-4">
            <h2 className="text-base font-semibold text-slate-800">Productos de la venta</h2>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[800px] text-left text-sm">
                <thead>
                  <tr className="bg-slate-50 text-slate-600 font-semibold">
                    <th className="py-2 px-2">Producto</th>
                    <th className="py-2 px-2 text-right">Vendido</th>
                    <th className="py-2 px-2 text-right">Ya devuelto</th>
                    <th className="py-2 px-2 text-right">Pendiente</th>
                    <th className="py-2 px-2">Cantidad a devolver</th>
                    <th className="py-2 px-2">Reventa</th>
                  </tr>
                </thead>
                <tbody>
                  {datos.items.map((i) => (
                    <tr key={i.id} className="border-b border-slate-100">
                      <td className="py-2 px-2">
                        <div className="font-medium text-gray-800">{i.producto_nombre}</div>
                        <div className="font-mono text-xs text-gray-400">{i.sku}</div>
                      </td>
                      <td className="py-2 px-2 text-right tabular-nums">{i.cantidad_vendida}</td>
                      <td className="py-2 px-2 text-right tabular-nums">{i.cantidad_devuelta}</td>
                      <td className="py-2 px-2 text-right tabular-nums">{i.cantidad_pendiente}</td>
                      <td className="py-2 px-2">
                        <input
                          type="number"
                          min={0}
                          max={i.cantidad_pendiente}
                          step="any"
                          disabled={i.cantidad_pendiente <= 0}
                          aria-label={`Cantidad a devolver de ${i.producto_nombre}`}
                          value={cantidades[i.id] ?? ""}
                          onChange={(e) => setCantidades((c) => ({ ...c, [i.id]: e.target.value }))}
                          className={`${inputClass} w-28`}
                        />
                      </td>
                      <td className="py-2 px-2">
                        <label className="flex items-center gap-2 text-xs text-gray-600">
                          <input
                            type="checkbox"
                            checked={reintegra[i.id] === true}
                            onChange={(e) => setReintegra((r) => ({ ...r, [i.id]: e.target.checked }))}
                          />
                          Reintegrar al stock
                        </label>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                Motivo de la devolución
                <input
                  type="text"
                  value={motivo}
                  onChange={(e) => setMotivo(e.target.value)}
                  placeholder="Ej.: producto dañado, error en el pedido…"
                  className={inputClass}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600">
                Tratamiento del importe
                <select value={tratamiento} onChange={(e) => setTratamiento(e.target.value)} className={inputClass}>
                  <option value="reembolso">Reembolso</option>
                  <option value="saldo_a_favor">Saldo a favor</option>
                  <option value="cambio_mercaderia">Cambio de mercadería</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm text-slate-600 sm:col-span-2">
                Observaciones (opcional)
                <input
                  type="text"
                  value={observaciones}
                  onChange={(e) => setObservaciones(e.target.value)}
                  className={inputClass}
                />
              </label>
            </div>

            <p className="text-xs text-slate-500">
              La venta original y sus comprobantes no se modifican. Si la venta tiene factura, la nota de crédito se emite
              desde Notas de crédito.
            </p>
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-700">
                Importe a devolver: <strong>{gs(montoEstimado)}</strong>
              </span>
              <Button onClick={() => void guardar()} disabled={guardando}>
                Registrar devolución
              </Button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl shadow-sm p-6 space-y-3">
            <h2 className="text-base font-semibold text-slate-800">Historial de devoluciones</h2>
            {datos.devoluciones.length === 0 ? (
              <p className="text-sm text-gray-400">Esta venta no tiene devoluciones.</p>
            ) : (
              datos.devoluciones.map((d) => (
                <div key={d.id} className="border border-slate-100 rounded-lg p-3 text-sm">
                  <div className="flex flex-wrap justify-between gap-2">
                    <span className="font-mono text-xs text-gray-500">
                      {d.numero} · {new Date(d.fecha).toLocaleString("es-PY")}
                    </span>
                    <span className="font-semibold">{gs(Number(d.monto_total))}</span>
                  </div>
                  <div className="text-gray-700">
                    Motivo: {d.motivo} · {TRATAMIENTO_LABEL[d.tratamiento_importe] ?? d.tratamiento_importe}
                  </div>
                  <ul className="text-xs text-gray-500 mt-1">
                    {d.items.map((i, idx) => (
                      <li key={idx}>
                        {Number(i.cantidad)} × {i.producto_nombre} {i.reintegra_stock ? "(reingresó al stock)" : "(no reingresó al stock)"}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </>
      )}
    </div>
  );
}
