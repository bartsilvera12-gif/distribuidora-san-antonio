-- Cambios de estructura aplicados por el Agente IA (ticket #894, distribuidora-san-antonio). Ya están en la base.

-- Permitir presentaciones (pack x6, x12) que descuentan stock de un producto base (lata) con factor de conversión; nulo = producto normal.
alter table sanantonio.productos add column if not exists producto_base_id uuid references sanantonio.productos(id), add column if not exists unidades_por_base numeric not null default 1;
