-- 092: no checkout, a cliente nunca paga mais do que o preço que viu.
--
-- A 091 mantinha o preço anterior de um item ao refazer o checkout. Com isso, se o
-- preço BAIXASSE com o link aberto, a cliente que já tinha a peça via o preço novo
-- no catálogo e pagava o antigo no carrinho.
--
-- Regra: item que já estava no romaneio fica com o MENOR entre o preço anterior e o
-- atual do link. Subiu → mantém o que ela pediu; baixou → ela ganha a baixa.
-- Item novo → preço atual. Correção de preço cadastrado errado continua sendo o
-- "Recalcular preços" do romaneio (ação explícita do admin).
--
-- Única mudança em relação à 091: a expressão de 'preco'.

CREATE OR REPLACE FUNCTION public.checkout_romaneio(
    p_lot_id uuid, p_items jsonb,
    p_client_snapshot jsonb DEFAULT '{}'::jsonb, p_payment_method text DEFAULT 'pix'::text
) RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    v_client_id UUID;
    v_existing_id UUID;
    v_status_pagamento TEXT;
    v_romaneio_id UUID;
    v_valor_produtos NUMERIC := 0;
    v_total_itens INT := 0;
    v_log_status TEXT;
    v_lot RECORD;
    v_itens JSONB;
    v_invalido UUID;
    v_taxa_separacao NUMERIC := 0;
    v_custo_motoboy NUMERIC := 0;
    v_custo_digitacao NUMERIC := 0;
    v_custo_operacional NUMERIC := 0;
    v_valor_total NUMERIC := 0;
BEGIN
    SELECT id INTO v_client_id FROM clients WHERE auth_id = auth.uid();
    IF v_client_id IS NULL THEN
        RAISE EXCEPTION 'Cliente não autenticado ou não encontrado.';
    END IF;

    SELECT * INTO v_lot FROM lots WHERE id = p_lot_id;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Lote não encontrado: %', p_lot_id;
    END IF;
    IF v_lot.status NOT IN ('aberto', 'pronto_e_aberto') THEN
        RAISE EXCEPTION 'O lote não está aberto para pedidos (status: %).', v_lot.status;
    END IF;

    SELECT id, status_pagamento INTO v_existing_id, v_status_pagamento
    FROM romaneios WHERE lot_id = p_lot_id AND client_id = v_client_id;

    IF v_existing_id IS NOT NULL AND v_status_pagamento NOT IN
       ('aguardando_pagamento', 'aguardando', 'pendente', 'gerado', 'pago_50_pct', 'pago_50_pct_s_frete', 'parcialmente_pago') THEN
        RAISE EXCEPTION 'Já existe um romaneio processado (Status: %) para este link.', v_status_pagamento;
    END IF;

    -- Itens agrupados por (produto, variação); o valor_unitario do navegador é ignorado.
    WITH pedidos AS (
        SELECT (item->>'product_id')::UUID AS product_id,
               NULLIF(TRIM(COALESCE(item->>'variacao', '')), '') AS variacao,
               SUM((item->>'quantity')::INT)::INT AS quantidade
        FROM jsonb_array_elements(p_items) AS item
        GROUP BY 1, 2
    )
    SELECT jsonb_agg(jsonb_build_object(
               'product_id', pe.product_id,
               'variacao', pe.variacao,
               'quantidade', pe.quantidade,
               'no_link', lp.id IS NOT NULL,
               -- Menor entre o preço já pedido e o atual (NULL é ignorado por LEAST;
               -- preço atual 0 = produto sem preço, não conta).
               'preco', COALESCE(LEAST(
                   anterior.preco_unitario,
                   NULLIF(ROUND(
                       (CASE WHEN p.preco > 0 THEN p.preco
                             WHEN p.custo > 0 THEN p.custo * (1 + COALESCE(p.margem_pct, 10) / 100)
                             ELSE 0 END)
                       * (1 + COALESCE(v_lot.adicional_por_produto, 0) / 100)
                       * (1 + COALESCE(v_lot.escritorio_pct, 0) / 100),
                   2), 0)
               ), 0)))
    INTO v_itens
    FROM pedidos pe
    LEFT JOIN lot_products lp ON lp.lot_id = p_lot_id AND lp.product_id = pe.product_id
    LEFT JOIN products p ON p.id = lp.product_id
    LEFT JOIN LATERAL (
        SELECT ri.preco_unitario FROM romaneio_items ri
        WHERE ri.romaneio_id = v_existing_id
          AND ri.product_id = pe.product_id
          AND COALESCE(ri.variacao, '') = COALESCE(pe.variacao, '')
          AND ri.preco_unitario > 0
        LIMIT 1
    ) anterior ON TRUE
    WHERE pe.quantidade > 0;

    IF v_itens IS NULL THEN
        RAISE EXCEPTION 'Carrinho vazio.';
    END IF;

    SELECT (i->>'product_id')::UUID INTO v_invalido
    FROM jsonb_array_elements(v_itens) i WHERE NOT (i->>'no_link')::BOOLEAN LIMIT 1;
    IF v_invalido IS NOT NULL THEN
        RAISE EXCEPTION 'Produto % não pertence a este link.', v_invalido;
    END IF;

    SELECT COALESCE(SUM((i->>'quantidade')::INT), 0),
           COALESCE(SUM((i->>'quantidade')::INT * (i->>'preco')::NUMERIC), 0)
    INTO v_total_itens, v_valor_produtos
    FROM jsonb_array_elements(v_itens) i;

    v_taxa_separacao    := calc_taxa_separacao(v_valor_produtos);
    v_custo_motoboy     := COALESCE(v_lot.custo_motoboy, 0);
    v_custo_digitacao   := COALESCE(v_lot.custo_digitacao, 0);
    v_custo_operacional := COALESCE(v_lot.custo_operacional, 0) * v_total_itens;
    v_valor_total := v_valor_produtos + v_taxa_separacao + v_custo_motoboy
                     + v_custo_digitacao + v_custo_operacional;

    IF v_existing_id IS NOT NULL THEN
        v_romaneio_id := v_existing_id;
        v_log_status := v_status_pagamento;

        DELETE FROM romaneio_items WHERE romaneio_id = v_romaneio_id;

        UPDATE romaneios
        SET
            client_id = v_client_id,
            quantidade_itens = v_total_itens,
            valor_produtos = v_valor_produtos,
            taxa_separacao = v_taxa_separacao,
            custo_motoboy = v_custo_motoboy,
            custo_digitacao = v_custo_digitacao,
            custo_operacional = v_custo_operacional,
            valor_total = v_valor_total + COALESCE(valor_frete, 0),
            subtotal = v_valor_produtos,
            total = v_valor_total + COALESCE(valor_frete, 0),
            total_itens = v_total_itens,
            updated_at = NOW(),
            cliente_nome_snapshot = COALESCE(p_client_snapshot->>'nome', cliente_nome_snapshot),
            cliente_telefone_snapshot = COALESCE(p_client_snapshot->>'telefone', cliente_telefone_snapshot),
            endereco_entrega_snapshot = COALESCE(p_client_snapshot->'endereco', endereco_entrega_snapshot)
        WHERE id = v_romaneio_id;
    ELSE
        INSERT INTO romaneios (
            lot_id, client_id, numero_romaneio, status_pagamento,
            quantidade_itens, valor_produtos, taxa_separacao, custo_motoboy,
            custo_digitacao, custo_operacional,
            valor_total, subtotal, total, total_itens,
            cliente_nome_snapshot, cliente_telefone_snapshot, endereco_entrega_snapshot
        )
        VALUES (
            p_lot_id, v_client_id, generate_romaneio_number(), 'aguardando_pagamento',
            v_total_itens, v_valor_produtos, v_taxa_separacao, v_custo_motoboy,
            v_custo_digitacao, v_custo_operacional,
            v_valor_total, v_valor_produtos, v_valor_total, v_total_itens,
            p_client_snapshot->>'nome', p_client_snapshot->>'telefone', p_client_snapshot->'endereco'
        )
        RETURNING id INTO v_romaneio_id;
        v_log_status := 'aguardando_pagamento';
    END IF;

    INSERT INTO romaneio_items (romaneio_id, product_id, quantidade, preco_unitario, variacao)
    SELECT v_romaneio_id,
           (i->>'product_id')::UUID,
           (i->>'quantidade')::INT,
           (i->>'preco')::NUMERIC,
           i->>'variacao'
    FROM jsonb_array_elements(v_itens) i;

    INSERT INTO romaneio_status_log (romaneio_id, status_novo, alterado_por, observacao)
    VALUES (
        v_romaneio_id, v_log_status, v_client_id,
        CASE WHEN v_existing_id IS NULL THEN 'Romaneio criado via Checkout' ELSE 'Romaneio atualizado via Checkout' END
    );

    RETURN jsonb_build_object(
        'id', v_romaneio_id,
        'numero_romaneio', (SELECT numero_romaneio FROM romaneios WHERE id = v_romaneio_id),
        'total', v_valor_total
    );
END;
$$;
