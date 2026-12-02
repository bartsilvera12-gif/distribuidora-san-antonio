-- Cambios de estructura aplicados por el Agente IA (ticket #895, distribuidora-san-antonio). Ya están en la base.

-- Permitir origen devolucion_venta en movimientos de inventario
alter table sanantonio.movimientos_inventario drop constraint if exists movimientos_inventario_origen_check, add constraint movimientos_inventario_origen_check check (origen in ('compra','venta','ajuste_manual','inventario_inicial','devolucion_venta'));

-- Cabecera de devoluciones de ventas
create table if not exists sanantonio.ventas_devoluciones (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, venta_id uuid not null, cliente_id uuid, numero text not null, fecha timestamptz not null default now(), motivo text not null, tratamiento_importe text not null check (tratamiento_importe in ('reembolso','saldo_a_favor','cambio_mercaderia')), monto_total numeric not null default 0, observaciones text, created_by uuid, usuario_nombre text, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones to anon;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones to authenticated;
grant DELETE, INSERT, SELECT, UPDATE on "sanantonio".ventas_devoluciones to authenticator;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones to service_role;
alter table "sanantonio".ventas_devoluciones enable row level security;
create policy ventas_devoluciones_delete_1 on "sanantonio".ventas_devoluciones for delete to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_insert_2 on "sanantonio".ventas_devoluciones for insert to public with check (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_select_3 on "sanantonio".ventas_devoluciones for select to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_update_4 on "sanantonio".ventas_devoluciones for update to public using (sanantonio.puede_acceder_empresa(empresa_id)) with check (sanantonio.puede_acceder_empresa(empresa_id));

-- Ítems devueltos por devolución
create table if not exists sanantonio.ventas_devoluciones_items (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, devolucion_id uuid not null references sanantonio.ventas_devoluciones(id), venta_id uuid not null, venta_item_id uuid not null, producto_id uuid not null, producto_nombre text not null, sku text not null, cantidad numeric not null check (cantidad > 0), reintegra_stock boolean not null default false, precio_unitario numeric not null default 0, monto numeric not null default 0, created_at timestamptz not null default now(), updated_at timestamptz not null default now());
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones_items to anon;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones_items to authenticated;
grant DELETE, INSERT, SELECT, UPDATE on "sanantonio".ventas_devoluciones_items to authenticator;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".ventas_devoluciones_items to service_role;
alter table "sanantonio".ventas_devoluciones_items enable row level security;
create policy ventas_devoluciones_items_delete_1 on "sanantonio".ventas_devoluciones_items for delete to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_items_insert_2 on "sanantonio".ventas_devoluciones_items for insert to public with check (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_items_select_3 on "sanantonio".ventas_devoluciones_items for select to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy ventas_devoluciones_items_update_4 on "sanantonio".ventas_devoluciones_items for update to public using (sanantonio.puede_acceder_empresa(empresa_id)) with check (sanantonio.puede_acceder_empresa(empresa_id));
