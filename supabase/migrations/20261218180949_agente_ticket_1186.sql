-- Cambios de estructura aplicados por el Agente IA (ticket #1186, distribuidora-san-antonio). Ya están en la base.

-- Guardar el historial de modificaciones de compras (usuario, fecha y datos anteriores)
create table if not exists sanantonio.compras_historial (id uuid primary key default gen_random_uuid(), empresa_id uuid not null, compra_id uuid not null references sanantonio.compras(id), numero_control text not null, usuario_id uuid, usuario_nombre text, motivo text, datos_anteriores jsonb not null, datos_nuevos jsonb not null, created_at timestamptz not null default now());
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".compras_historial to anon;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".compras_historial to authenticated;
grant DELETE, INSERT, SELECT, UPDATE on "sanantonio".compras_historial to authenticator;
grant INSERT, SELECT, UPDATE, DELETE on "sanantonio".compras_historial to service_role;
alter table "sanantonio".compras_historial enable row level security;
create policy compras_historial_delete_1 on "sanantonio".compras_historial for delete to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy compras_historial_insert_2 on "sanantonio".compras_historial for insert to public with check (sanantonio.puede_acceder_empresa(empresa_id));
create policy compras_historial_select_3 on "sanantonio".compras_historial for select to public using (sanantonio.puede_acceder_empresa(empresa_id));
create policy compras_historial_update_4 on "sanantonio".compras_historial for update to public using (sanantonio.puede_acceder_empresa(empresa_id)) with check (sanantonio.puede_acceder_empresa(empresa_id));
