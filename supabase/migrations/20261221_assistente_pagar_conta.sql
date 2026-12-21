-- Assistente financeiro: dar baixa numa conta a pagar pela conversa (21/12/2026).
--
-- Etapa 4 do assistente (tarefa agendada no Claude, ver docs/financeiro.md
-- secao 13). Quando o dono responde "paguei" a uma conta da lista do resumo,
-- a tarefa chama esta funcao. Ela espelha pagarConta() de
-- src/lib/financeiro/contas-pagar.ts:
--
--   dinheiro (ou conta de tipo caixa)  -> linha negativa no caixa, vinculada
--   cartao de credito / carteira       -> linha negativa na conta, vinculada
--   banco / adquirente                 -> sem linha: o extrato chega depois e
--                                         a conciliacao liga
--
-- O hash da linha interna e o mesmo de hashInterno(conta, 'cp', id) da lib
-- (sha256 de "conta|cp|id", 32 primeiros hex): pagar pela tela ou por aqui
-- cai na mesma linha, e o estorno da tela encontra a linha para apagar.
--
-- O que ela NAO faz, de proposito:
--   - fatura de cartao (chave 'fatura:'): tem a linha positiva no cartao e o
--     fechamento do ciclo; continua so pela tela
--   - vincular a uma linha de extrato ja existente: e trabalho da conciliacao
--   - estornar: so pela tela
--
-- Tudo numa transacao. SECURITY INVOKER + RLS sem policy: anon e
-- authenticated nao gravam por aqui; o EXECUTE tambem e revogado. Idempotente.

CREATE OR REPLACE FUNCTION assistente_pagar_conta(
  p_conta_pagar_id uuid,
  p_metodo         text,
  p_conta_id       uuid    DEFAULT NULL,
  p_data           date    DEFAULT NULL,
  p_valor_pago     numeric DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  c            record;
  v_conta      record;
  v_tem_conta  boolean := false;
  v_hoje       date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_data       date;
  v_valor      numeric;
  v_valor_pago numeric;
  v_forn_nome  text;
  v_forn_doc   text;
  v_cat_grupo  text;
  v_hash       text;
  v_linha      boolean := false;
BEGIN
  SELECT * INTO c FROM contas_pagar WHERE id = p_conta_pagar_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Conta a pagar % nao encontrada', p_conta_pagar_id;
  END IF;
  IF c.status <> 'pendente' THEN
    RAISE EXCEPTION 'Essa conta nao esta pendente (status: %)', c.status;
  END IF;

  IF p_metodo IS NULL OR p_metodo NOT IN ('pix', 'dinheiro', 'credito', 'debito', 'boleto', 'transferencia', 'outro') THEN
    RAISE EXCEPTION 'Metodo de pagamento invalido: %', p_metodo;
  END IF;

  v_data := coalesce(p_data, v_hoje);
  IF v_data > v_hoje THEN
    RAISE EXCEPTION 'A data do pagamento nao pode ser no futuro';
  END IF;

  v_valor := round(c.valor, 2);
  v_valor_pago := round(coalesce(p_valor_pago, v_valor), 2);
  IF v_valor_pago <= 0 THEN
    RAISE EXCEPTION 'Valor pago invalido';
  END IF;

  SELECT grupo INTO v_cat_grupo FROM categorias_financeiras WHERE id = c.categoria_id;
  IF v_cat_grupo = 'transferencia' AND coalesce(c.chave_recorrencia, '') LIKE 'fatura:%' THEN
    RAISE EXCEPTION 'Fatura de cartao so pode ser paga pela tela Financeiro';
  END IF;

  IF p_conta_id IS NOT NULL THEN
    SELECT id, nome, tipo INTO v_conta FROM contas_financeiras WHERE id = p_conta_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Conta financeira % nao encontrada', p_conta_id;
    END IF;
    v_tem_conta := true;
  END IF;
  IF p_metodo = 'dinheiro' OR (v_tem_conta AND v_conta.tipo = 'caixa') THEN
    SELECT id, nome, tipo INTO v_conta FROM contas_financeiras WHERE tipo = 'caixa' ORDER BY ordem NULLS LAST, criado_em LIMIT 1;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Nao existe conta de caixa cadastrada';
    END IF;
    v_tem_conta := true;
  END IF;

  IF c.fornecedor_id IS NOT NULL THEN
    SELECT nome, documentos[1] INTO v_forn_nome, v_forn_doc FROM fornecedores WHERE id = c.fornecedor_id;
  END IF;

  -- 1. Linha interna (caixa, cartao, carteira). Banco e adquirente nao criam linha.
  IF v_tem_conta AND v_conta.tipo IN ('caixa', 'cartao_credito', 'carteira') THEN
    v_hash := left(encode(sha256(convert_to(v_conta.id::text || '|cp|' || p_conta_pagar_id::text, 'UTF8')), 'hex'), 32);
    INSERT INTO lancamentos_bancarios (
      conta_id, data, descricao, contraparte, documento, valor, saldo, tarifa, hash_linha,
      categoria_id, categoria_origem, categoria_confianca, revisado,
      origem_lancamento, conta_pagar_id, conciliado_em, conciliacao_origem
    ) VALUES (
      v_conta.id, v_data,
      CASE WHEN v_forn_nome IS NOT NULL THEN c.descricao || ' — ' || v_forn_nome ELSE c.descricao END,
      v_forn_nome, v_forn_doc, -v_valor_pago, NULL, 0, v_hash,
      c.categoria_id, 'manual', 1, true,
      'conta_pagar', p_conta_pagar_id, now(), 'auto'
    )
    ON CONFLICT (hash_linha) DO UPDATE SET
      conta_id = EXCLUDED.conta_id, data = EXCLUDED.data, descricao = EXCLUDED.descricao,
      contraparte = EXCLUDED.contraparte, documento = EXCLUDED.documento, valor = EXCLUDED.valor,
      categoria_id = EXCLUDED.categoria_id, categoria_origem = EXCLUDED.categoria_origem,
      categoria_confianca = EXCLUDED.categoria_confianca, revisado = EXCLUDED.revisado,
      origem_lancamento = EXCLUDED.origem_lancamento, conta_pagar_id = EXCLUDED.conta_pagar_id,
      conciliado_em = EXCLUDED.conciliado_em, conciliacao_origem = EXCLUDED.conciliacao_origem,
      atualizado_em = now();
    v_linha := true;
  END IF;

  -- 2. A conta.
  UPDATE contas_pagar
     SET status = 'pago',
         data_pagamento = v_data,
         valor_pago = v_valor_pago,
         ajuste = round(v_valor_pago - v_valor, 2),
         metodo_pagamento = p_metodo,
         conta_id = CASE WHEN v_tem_conta THEN v_conta.id ELSE NULL END,
         precisa_confirmacao = false,
         estornado_em = NULL,
         estorno_motivo = NULL
   WHERE id = p_conta_pagar_id AND status = 'pendente';

  -- 3. O modal "Paguei" do proximo mes abre com esta conta/metodo.
  IF c.fornecedor_id IS NOT NULL THEN
    UPDATE fornecedores
       SET conta_padrao_id = CASE WHEN v_tem_conta THEN v_conta.id ELSE NULL END,
           metodo_padrao = p_metodo
     WHERE id = c.fornecedor_id;
  END IF;

  INSERT INTO financeiro_eventos (entidade, entidade_id, acao, antes, depois)
  VALUES (
    'conta_pagar', p_conta_pagar_id, 'pagar',
    jsonb_build_object(
      'status', c.status, 'valor', c.valor, 'vencimento', c.vencimento,
      'data_pagamento', c.data_pagamento, 'valor_pago', c.valor_pago,
      'metodo_pagamento', c.metodo_pagamento, 'conta_id', c.conta_id
    ),
    jsonb_build_object(
      'status', 'pago', 'data_pagamento', v_data, 'valor_pago', v_valor_pago,
      'ajuste', round(v_valor_pago - v_valor, 2), 'metodo_pagamento', p_metodo,
      'conta_id', CASE WHEN v_tem_conta THEN v_conta.id ELSE NULL END,
      'linha_criada', v_linha, 'origem', 'assistente'
    )
  );

  RETURN jsonb_build_object(
    'conta_pagar_id', p_conta_pagar_id,
    'descricao', c.descricao,
    'valor_pago', v_valor_pago,
    'data_pagamento', v_data,
    'metodo', p_metodo,
    'conta', CASE WHEN v_tem_conta THEN v_conta.nome ELSE NULL END,
    'linha_criada', v_linha
  );
END;
$$;

REVOKE ALL ON FUNCTION assistente_pagar_conta(uuid, text, uuid, date, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistente_pagar_conta(uuid, text, uuid, date, numeric) TO service_role;
