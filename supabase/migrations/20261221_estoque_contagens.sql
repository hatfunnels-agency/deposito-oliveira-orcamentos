-- Contagem semanal de estoque (21/12/2026).
--
-- O sistema baixa o estoque a cada venda, mas ninguem confere se o numero
-- bate com o patio. O assistente (tarefa agendada no Claude,
-- docs/financeiro.md secao 13) passa a pedir toda semana a contagem dos
-- produtos que mais saem e grava aqui o que foi contado ao lado do que o
-- sistema dizia naquele momento.
--
-- assistente_registrar_contagem NAO ajusta o estoque: so registra a
-- diferenca. Corrigir produtos.estoque_atual continua sendo feito na tela
-- de Estoque, que grava movimentacoes_estoque. Assim uma contagem errada
-- nao estraga o saldo.
--
-- Produto com estoque_compartilhado_com conta no principal (mesma regra de
-- resolverProdutoPrincipal em src/app/api/estoque/route.ts).
--
-- RLS ligado sem policy; funcao SECURITY INVOKER com EXECUTE revogado de
-- anon e authenticated. Idempotente.

CREATE TABLE IF NOT EXISTS estoque_contagens (
  id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  produto_id       uuid NOT NULL REFERENCES produtos(id) ON DELETE CASCADE,
  data             date NOT NULL,
  estoque_sistema  numeric NOT NULL,
  estoque_contado  numeric NOT NULL CHECK (estoque_contado >= 0),
  diferenca        numeric NOT NULL,
  observacoes      text,
  criado_em        timestamptz NOT NULL DEFAULT now(),
  UNIQUE (produto_id, data)
);

CREATE INDEX IF NOT EXISTS idx_estoque_contagens_data ON estoque_contagens (data DESC);

ALTER TABLE estoque_contagens ENABLE ROW LEVEL SECURITY;

CREATE OR REPLACE FUNCTION assistente_registrar_contagem(
  p_produto_id  uuid,
  p_contado     numeric,
  p_observacoes text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  p        record;
  v_hoje   date := (now() AT TIME ZONE 'America/Sao_Paulo')::date;
  v_dif    numeric;
BEGIN
  IF p_contado IS NULL OR p_contado < 0 THEN
    RAISE EXCEPTION 'Quantidade contada invalida';
  END IF;

  SELECT id, nome, unidade, estoque_atual, estoque_compartilhado_com INTO p FROM produtos WHERE id = p_produto_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Produto % nao encontrado', p_produto_id;
  END IF;
  IF p.estoque_compartilhado_com IS NOT NULL THEN
    SELECT id, nome, unidade, estoque_atual, estoque_compartilhado_com INTO p FROM produtos WHERE id = p.estoque_compartilhado_com;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'Produto principal do estoque compartilhado nao encontrado';
    END IF;
  END IF;

  v_dif := p_contado - coalesce(p.estoque_atual, 0);

  INSERT INTO estoque_contagens (produto_id, data, estoque_sistema, estoque_contado, diferenca, observacoes)
  VALUES (p.id, v_hoje, coalesce(p.estoque_atual, 0), p_contado, v_dif, nullif(btrim(coalesce(p_observacoes, '')), ''))
  ON CONFLICT (produto_id, data) DO UPDATE
    SET estoque_sistema = EXCLUDED.estoque_sistema,
        estoque_contado = EXCLUDED.estoque_contado,
        diferenca = EXCLUDED.diferenca,
        observacoes = EXCLUDED.observacoes,
        criado_em = now();

  RETURN jsonb_build_object(
    'produto', p.nome,
    'unidade', p.unidade,
    'data', v_hoje,
    'estoque_sistema', coalesce(p.estoque_atual, 0),
    'estoque_contado', p_contado,
    'diferenca', v_dif
  );
END;
$$;

REVOKE ALL ON FUNCTION assistente_registrar_contagem(uuid, numeric, text) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistente_registrar_contagem(uuid, numeric, text) TO service_role;
