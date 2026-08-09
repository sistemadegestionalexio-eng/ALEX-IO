-- Migración 36: "Valor Estimado" del CRM Pro Pipeline mostraba
-- literalmente `leads.length * 150` -- un número inventado, sin relación
-- con ningún dato real del negocio (encontrado por el dueño mirando su
-- CRM real, ver CLAUDE.md sección 101/102). A pedido explícito: se
-- reemplaza por (leads en "Agendó llamada" × precio real promedio por
-- cliente que convierte), configurable por el propio tenant -- cada
-- negocio de ALEX IO vende algo distinto, no hay un valor único posible.
ALTER TABLE business_settings
    ADD COLUMN IF NOT EXISTS avg_deal_value NUMERIC DEFAULT NULL;
