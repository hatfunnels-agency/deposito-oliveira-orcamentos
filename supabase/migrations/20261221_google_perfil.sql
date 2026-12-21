-- Perfil da Empresa no Google: avaliacoes e fila de acoes (21/12/2026).
--
-- O cron /api/cron/google-perfil copia as avaliacoes para maps_avaliacoes e
-- executa a fila maps_acoes (responder avaliacao, publicar novidade) pela
-- Google Business Profile API. O assistente de Google Maps (tarefa agendada
-- no Claude) so alcanca o banco: ele le as avaliacoes e enfileira pela
-- funcao assistente_maps_acao. Os tetos (10 respostas por execucao, 2
-- novidades por 7 dias) ficam no codigo do cron, nao aqui.
--
-- Resposta a avaliacao de 3 estrelas ou menos nasce 'aguardando_aprovacao':
-- so vai ao ar depois de assistente_maps_aprovar, chamada quando o dono
-- aprova na conversa. Nada aqui apaga avaliacao, resposta ou publicacao.
--
-- RLS ligado sem policy: so o service role le e escreve. Idempotente.

CREATE TABLE IF NOT EXISTS google_perfil_tokens (
  chave          text PRIMARY KEY,
  valor          text NOT NULL,
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE google_perfil_tokens ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS maps_avaliacoes (
  review_id      text PRIMARY KEY,
  autor          text NOT NULL DEFAULT '',
  nota           integer,
  comentario     text,
  criada_em      timestamptz,
  resposta       text,
  respondida_em  timestamptz,
  atualizado_em  timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE maps_avaliacoes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS maps_acoes (
  id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo          text NOT NULL CHECK (tipo IN ('responder_avaliacao', 'publicar_novidade')),
  review_id     text,
  texto         text NOT NULL,
  status        text NOT NULL DEFAULT 'pendente'
                CHECK (status IN ('pendente', 'aguardando_aprovacao', 'feito', 'erro', 'descartado')),
  detalhe       text,
  criado_em     timestamptz NOT NULL DEFAULT now(),
  executado_em  timestamptz
);
ALTER TABLE maps_acoes ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS maps_acoes_status_idx ON maps_acoes (status, criado_em);

CREATE OR REPLACE FUNCTION assistente_maps_acao(p_tipo text, p_texto text, p_review_id text DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_texto  text := btrim(coalesce(p_texto, ''));
  v_nota   integer;
  v_status text := 'pendente';
  v_id     uuid;
BEGIN
  IF p_tipo = 'responder_avaliacao' THEN
    IF p_review_id IS NULL THEN RAISE EXCEPTION 'Informe a avaliacao.'; END IF;
    IF length(v_texto) < 10 OR length(v_texto) > 1000 THEN RAISE EXCEPTION 'Resposta deve ter de 10 a 1000 caracteres.'; END IF;
    SELECT nota INTO v_nota FROM maps_avaliacoes WHERE review_id = p_review_id AND resposta IS NULL;
    IF NOT FOUND THEN RAISE EXCEPTION 'Avaliacao nao encontrada ou ja respondida.'; END IF;
    IF EXISTS (SELECT 1 FROM maps_acoes WHERE review_id = p_review_id AND status IN ('pendente', 'aguardando_aprovacao', 'feito')) THEN
      RAISE EXCEPTION 'Ja existe resposta na fila para essa avaliacao.';
    END IF;
    IF coalesce(v_nota, 0) <= 3 THEN v_status := 'aguardando_aprovacao'; END IF;
  ELSIF p_tipo = 'publicar_novidade' THEN
    IF length(v_texto) < 40 OR length(v_texto) > 1500 THEN RAISE EXCEPTION 'Novidade deve ter de 40 a 1500 caracteres.'; END IF;
    IF EXISTS (SELECT 1 FROM maps_acoes WHERE tipo = 'publicar_novidade' AND status = 'pendente') THEN
      RAISE EXCEPTION 'Ja existe uma novidade na fila.';
    END IF;
    p_review_id := NULL;
  ELSE
    RAISE EXCEPTION 'Tipo de acao invalido.';
  END IF;

  INSERT INTO maps_acoes (tipo, review_id, texto, status) VALUES (p_tipo, p_review_id, v_texto, v_status) RETURNING id INTO v_id;
  RETURN jsonb_build_object('id', v_id, 'status', v_status);
END;
$$;

CREATE OR REPLACE FUNCTION assistente_maps_aprovar(p_acao_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
BEGIN
  UPDATE maps_acoes SET status = 'pendente' WHERE id = p_acao_id AND status = 'aguardando_aprovacao';
  IF NOT FOUND THEN RAISE EXCEPTION 'Acao nao encontrada ou nao esta aguardando aprovacao.'; END IF;
  RETURN jsonb_build_object('id', p_acao_id, 'status', 'pendente');
END;
$$;

REVOKE EXECUTE ON FUNCTION assistente_maps_acao(text, text, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION assistente_maps_aprovar(uuid) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistente_maps_acao(text, text, text) TO service_role;
GRANT EXECUTE ON FUNCTION assistente_maps_aprovar(uuid) TO service_role;
