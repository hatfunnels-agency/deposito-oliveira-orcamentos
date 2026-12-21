-- Assistente financeiro: gravar a categoria que o dono respondeu (21/12/2026).
--
-- O assistente financeiro e uma tarefa agendada no Claude que le o banco pelo
-- conector do Supabase e pergunta ao dono o que foi cada saida sem categoria.
-- A tarefa nao alcanca as rotas do app, entao a gravacao da resposta mora
-- aqui, numa funcao, para sair igual a correcao manual da tela:
--
--   1. categoria na linha, origem 'manual', confianca 1, revisado
--   2. regra aprendida para a contraparte (mesma logica de
--      aprenderComCorrecao em src/lib/categorizacao.ts: documento com 11+
--      digitos vira regra de documento, prioridade 5; senao contraparte
--      normalizada com 5+ letras, prioridade 15)
--   3. linha em financeiro_eventos com a origem 'assistente'
--
-- Tudo numa transacao: ou grava os tres, ou nenhum.
--
-- financeiro_normalizar espelha normalizar() da lib (sem acento, maiuscula,
-- "&" vira "E", espacos colapsados). A lista de acentos cobre o portugues;
-- a lib usa NFD e cobre qualquer acento. Se mudar uma, mude a outra.
--
-- Seguranca: SECURITY INVOKER + RLS sem policy nas tabelas = anon e
-- authenticated nao gravam nada por aqui. O EXECUTE tambem e revogado deles.
-- Idempotente.

CREATE OR REPLACE FUNCTION financeiro_normalizar(p_texto text)
RETURNS text
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT btrim(regexp_replace(
    replace(
      upper(translate(
        coalesce(p_texto, ''),
        'áàâãäéèêëíìîïóòôõöúùûüçñÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇÑ',
        'aaaaaeeeeiiiiooooouuuucnAAAAAEEEEIIIIOOOOOUUUUCN'
      )),
      '&', 'E'
    ),
    '\s+', ' ', 'g'
  ));
$$;

CREATE OR REPLACE FUNCTION assistente_categorizar(
  p_lancamento_id uuid,
  p_categoria_id  uuid,
  p_aprender      boolean DEFAULT true
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path = public
AS $$
DECLARE
  l          record;
  v_cat_nome text;
  v_doc      text;
  v_campo    text;
  v_padrao   text;
BEGIN
  SELECT id, documento, contraparte, categoria_id, categoria_origem, categoria_confianca, revisado
    INTO l
    FROM lancamentos_bancarios
   WHERE id = p_lancamento_id
     FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Lancamento % nao encontrado', p_lancamento_id;
  END IF;

  SELECT nome INTO v_cat_nome FROM categorias_financeiras WHERE id = p_categoria_id;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'Categoria % nao encontrada', p_categoria_id;
  END IF;

  UPDATE lancamentos_bancarios
     SET categoria_id = p_categoria_id,
         categoria_origem = 'manual',
         categoria_confianca = 1,
         revisado = true,
         atualizado_em = now()
   WHERE id = p_lancamento_id;

  IF p_aprender THEN
    v_doc := regexp_replace(coalesce(l.documento, ''), '\D', '', 'g');
    IF length(v_doc) >= 11 THEN
      v_campo := 'documento';
      v_padrao := v_doc;
    ELSIF length(financeiro_normalizar(l.contraparte)) >= 5 THEN
      v_campo := 'contraparte';
      v_padrao := financeiro_normalizar(l.contraparte);
    END IF;

    IF v_campo IS NOT NULL THEN
      INSERT INTO regras_categorizacao (campo, padrao, categoria_id, prioridade, origem, ativo)
      VALUES (v_campo, v_padrao, p_categoria_id, CASE WHEN v_campo = 'documento' THEN 5 ELSE 15 END, 'aprendizado', true)
      ON CONFLICT (campo, padrao) DO UPDATE
        SET categoria_id = EXCLUDED.categoria_id,
            prioridade = EXCLUDED.prioridade,
            origem = EXCLUDED.origem,
            ativo = true;
    END IF;
  END IF;

  INSERT INTO financeiro_eventos (entidade, entidade_id, acao, antes, depois)
  VALUES (
    'lancamento', p_lancamento_id, 'categorizar',
    jsonb_build_object(
      'categoria_id', l.categoria_id, 'categoria_origem', l.categoria_origem,
      'categoria_confianca', l.categoria_confianca, 'revisado', l.revisado
    ),
    jsonb_build_object(
      'categoria_id', p_categoria_id, 'categoria', v_cat_nome, 'origem', 'assistente',
      'regra_campo', v_campo
    )
  );

  RETURN jsonb_build_object(
    'lancamento_id', p_lancamento_id,
    'categoria', v_cat_nome,
    'categoria_anterior_id', l.categoria_id,
    'regra_criada', v_campo IS NOT NULL,
    'regra_campo', v_campo
  );
END;
$$;

REVOKE ALL ON FUNCTION assistente_categorizar(uuid, uuid, boolean) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistente_categorizar(uuid, uuid, boolean) TO service_role;
