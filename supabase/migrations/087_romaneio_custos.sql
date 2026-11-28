-- =====================================================
-- MIGRATION 087: Custos internos por romaneio (embalagem)
-- =====================================================
-- Pedido do Caio: registrar o custo de embalagem de cada romaneio para a aba
-- "Lucro por Link" (lucro bruto x líquido).
--
-- Tabela separada em vez de coluna em `romaneios` de propósito: o cliente lê
-- a própria linha de `romaneios` (select *), e custo interno não pode chegar
-- nele (mesma regra de products.custo). Aqui a RLS é só admin.

CREATE TABLE IF NOT EXISTS public.romaneio_custos (
  romaneio_id UUID PRIMARY KEY REFERENCES public.romaneios(id) ON DELETE CASCADE,
  custo_embalagem NUMERIC(10,2) NOT NULL DEFAULT 0 CHECK (custo_embalagem >= 0),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.romaneio_custos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins gerenciam custos de romaneio" ON public.romaneio_custos;
CREATE POLICY "Admins gerenciam custos de romaneio"
  ON public.romaneio_custos FOR ALL
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.clients WHERE auth_id = auth.uid() AND role = 'admin'))
  WITH CHECK (EXISTS (SELECT 1 FROM public.clients WHERE auth_id = auth.uid() AND role = 'admin'));

GRANT SELECT, INSERT, UPDATE, DELETE ON public.romaneio_custos TO authenticated;
