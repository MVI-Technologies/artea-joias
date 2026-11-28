-- =====================================================
-- MIGRATION 088: Custo do produto congelado no momento da venda
-- =====================================================
-- A aba "Lucro por Link" calculava o custo com products.custo ATUAL. Dois
-- problemas: (1) se o custo do produto muda, o lucro de links antigos muda
-- junto; (2) se o produto é excluído (romaneio_items.product_id vira NULL),
-- o item fica sem custo e o lucro sai inflado.
--
-- Solução: guardar o custo unitário de cada item quando ele entra no
-- romaneio. Fica em tabela separada, só admin, porque o cliente lê as
-- próprias linhas de romaneio_items e custo interno não pode chegar nele.
--
-- O trigger roda em romaneio_items (e não dentro de checkout_romaneio), então
-- cobre o checkout e as edições de itens feitas pelo admin sem tocar na RPC.
-- Re-checkout apaga e reinsere itens: o CASCADE remove o custo antigo e o
-- trigger grava o novo. Exclusão de produto só zera product_id (UPDATE), que
-- o trigger ignora — o custo congelado continua lá.

CREATE TABLE IF NOT EXISTS public.romaneio_item_custos (
  romaneio_item_id UUID PRIMARY KEY REFERENCES public.romaneio_items(id) ON DELETE CASCADE,
  custo_unitario NUMERIC(10,2) NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.romaneio_item_custos ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Admins leem custos de itens" ON public.romaneio_item_custos;
CREATE POLICY "Admins leem custos de itens"
  ON public.romaneio_item_custos FOR SELECT
  TO authenticated
  USING (EXISTS (SELECT 1 FROM public.clients WHERE auth_id = auth.uid() AND role = 'admin'));

-- Escrita só pelo trigger (SECURITY DEFINER); nenhuma policy de escrita.
GRANT SELECT ON public.romaneio_item_custos TO authenticated;

CREATE OR REPLACE FUNCTION public.snapshot_romaneio_item_custo()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  IF NEW.product_id IS NULL THEN
    RETURN NEW;
  END IF;
  IF TG_OP = 'UPDATE' AND NEW.product_id IS NOT DISTINCT FROM OLD.product_id THEN
    RETURN NEW;
  END IF;

  INSERT INTO romaneio_item_custos (romaneio_item_id, custo_unitario)
  SELECT NEW.id, p.custo FROM products p WHERE p.id = NEW.product_id AND p.custo IS NOT NULL
  ON CONFLICT (romaneio_item_id) DO UPDATE SET custo_unitario = EXCLUDED.custo_unitario;

  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_snapshot_romaneio_item_custo ON public.romaneio_items;
CREATE TRIGGER trg_snapshot_romaneio_item_custo
  AFTER INSERT OR UPDATE OF product_id ON public.romaneio_items
  FOR EACH ROW EXECUTE FUNCTION public.snapshot_romaneio_item_custo();

-- Backfill: itens existentes recebem o custo atual (melhor informação
-- disponível). Itens de produtos já excluídos ficam sem custo — a tela marca.
INSERT INTO public.romaneio_item_custos (romaneio_item_id, custo_unitario)
SELECT ri.id, p.custo
FROM public.romaneio_items ri
JOIN public.products p ON p.id = ri.product_id
WHERE p.custo IS NOT NULL
ON CONFLICT (romaneio_item_id) DO NOTHING;
