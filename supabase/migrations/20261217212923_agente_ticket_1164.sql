-- Cambios de estructura aplicados por el Agente IA (ticket #1164, distribuidora-san-antonio). Ya están en la base.

-- Guardar N° y fecha de la factura del proveedor
alter table sanantonio.compras add column if not exists numero_factura text, add column if not exists fecha_factura date;
