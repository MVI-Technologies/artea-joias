-- 090: Cada link passa a ter os próprios produtos.
--
-- Até aqui, duplicar um link fazia os dois links apontarem para a MESMA linha de
-- products. Como o preço mora em products, editar o preço num link mudava o preço
-- no outro (ver docs/plano-precos-por-lote.md). O duplicar agora copia os produtos
-- (src/utils/duplicateLot.js); esta migration separa os que já estão compartilhados.
--
-- Para cada produto presente em mais de um link:
--   * um link fica com o produto original (preferência: link aberto; senão o vínculo mais antigo);
--   * cada outro link recebe uma cópia do produto, e o vínculo (lot_products) e os itens
--     de romaneio daquele link passam a apontar para a cópia.
--
-- Preços já gravados nos romaneios (romaneio_items.preco_unitario) não mudam.
-- O snapshot de custo (romaneio_item_custos) também é preservado: o trigger que
-- regrava o custo ao trocar product_id fica desligado durante a migração.

ALTER TABLE romaneio_items DISABLE TRIGGER trg_snapshot_romaneio_item_custo;

DO $$
DECLARE
  r RECORD;
  v_copia UUID;
BEGIN
  FOR r IN
    SELECT lp_id, lot_id, product_id FROM (
      SELECT lp.id AS lp_id, lp.lot_id, lp.product_id,
             row_number() OVER (
               PARTITION BY lp.product_id
               ORDER BY (l.status IN ('aberto', 'pronto_e_aberto')) DESC, lp.created_at, lp.id
             ) AS ordem
      FROM lot_products lp
      JOIN lots l ON l.id = lp.lot_id
      WHERE lp.product_id IN (
        SELECT product_id FROM lot_products GROUP BY product_id HAVING count(DISTINCT lot_id) > 1
      )
    ) s
    WHERE ordem > 1
  LOOP
    -- preco é GENERATED (custo × margem), por isso fica fora da lista.
    INSERT INTO products (
      nome, descricao, categoria_id, imagem1, imagem2, custo, margem_pct, quantidade_minima,
      ativo, created_at, tipo_venda, quantidade_pacote, codigo_interno, estoque, variacoes,
      observacoes, qtd_minima_fornecedor, qtd_maxima_fornecedor, qtd_minima_cliente,
      multiplo_pacote, posicao_catalogo, anotacoes_internas, revisar_produto, registrar_peso,
      registrar_preco_custo, codigo_sku, peso_gramas, altura_cm, largura_cm, comprimento_cm
    )
    SELECT
      nome, descricao, categoria_id, imagem1, imagem2, custo, margem_pct, quantidade_minima,
      ativo, created_at, tipo_venda, quantidade_pacote, codigo_interno, estoque, variacoes,
      observacoes, qtd_minima_fornecedor, qtd_maxima_fornecedor, qtd_minima_cliente,
      multiplo_pacote, posicao_catalogo, anotacoes_internas, revisar_produto, registrar_peso,
      registrar_preco_custo, codigo_sku, peso_gramas, altura_cm, largura_cm, comprimento_cm
    FROM products WHERE id = r.product_id
    RETURNING id INTO v_copia;

    -- Vínculo primeiro: o trigger de contadores (update_lot_products_stats) recalcula
    -- o par (link, cópia) quando os itens abaixo forem atualizados.
    UPDATE lot_products SET product_id = v_copia WHERE id = r.lp_id;

    UPDATE romaneio_items ri
    SET product_id = v_copia
    FROM romaneios ro
    WHERE ro.id = ri.romaneio_id
      AND ro.lot_id = r.lot_id
      AND ri.product_id = r.product_id;
  END LOOP;
END $$;

ALTER TABLE romaneio_items ENABLE TRIGGER trg_snapshot_romaneio_item_custo;
