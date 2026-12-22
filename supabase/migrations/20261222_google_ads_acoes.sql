-- Fila de alteracoes do Google Ads feitas pelo assistente (22/12/2026).
--
-- O assistente de campanhas (tarefa agendada no Claude) so alcanca o banco.
-- Ele enfileira aqui pela funcao assistente_google_ads_acao e o cron
-- /api/cron/google-ads executa na manha seguinte. So existem duas acoes:
--   reduzir_verba   — baixa a verba diaria de uma campanha (nunca aumenta;
--                     piso de R$ 20/dia; o cron confere o valor ao vivo)
--   negativar_termo — adiciona palavra-chave negativa na campanha
-- Aumentar verba, criar, pausar ou apagar campanha e mudar lance nao
-- existem: viram sugestao no relatorio, para o dono decidir.
--
-- RLS ligado sem policy: so o service role le e escreve. Idempotente.

CREATE TABLE IF NOT EXISTS google_ads_acoes (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  tipo            text NOT NULL CHECK (tipo IN ('reduzir_verba', 'negativar_termo')),
  campanha_id     text NOT NULL,
  termo           text,
  correspondencia text CHECK (correspondencia IN ('PHRASE', 'EXACT')),
  valor           numeric,
  motivo          text NOT NULL,
  status          text NOT NULL DEFAULT 'pendente' CHECK (status IN ('pendente', 'feito', 'erro')),
  detalhe         text,
  antes           jsonb,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  executado_em    timestamptz
);
ALTER TABLE google_ads_acoes ENABLE ROW LEVEL SECURITY;
CREATE INDEX IF NOT EXISTS google_ads_acoes_status_idx ON google_ads_acoes (status, criado_em);

CREATE OR REPLACE FUNCTION assistente_google_ads_acao(
  p_tipo text, p_campanha_id text, p_motivo text,
  p_termo text DEFAULT NULL, p_correspondencia text DEFAULT 'PHRASE', p_valor numeric DEFAULT NULL)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
AS $$
DECLARE
  v_motivo text := btrim(coalesce(p_motivo, ''));
  v_termo  text := lower(btrim(coalesce(p_termo, '')));
  v_verba  numeric;
  v_id     uuid;
BEGIN
  IF length(v_motivo) < 10 THEN RAISE EXCEPTION 'Informe o motivo, com os numeros.'; END IF;
  SELECT orcamento_diario INTO v_verba FROM google_ads_campanhas_dia
   WHERE campanha_id = p_campanha_id ORDER BY data DESC LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'Campanha nao encontrada.'; END IF;

  IF p_tipo = 'reduzir_verba' THEN
    IF p_valor IS NULL OR p_valor < 20 THEN RAISE EXCEPTION 'Verba diaria minima e R$ 20.'; END IF;
    IF p_valor >= v_verba THEN RAISE EXCEPTION 'So e permitido reduzir: a verba atual e R$ %.', v_verba; END IF;
    IF EXISTS (SELECT 1 FROM google_ads_acoes WHERE tipo = 'reduzir_verba' AND campanha_id = p_campanha_id AND status = 'pendente') THEN
      RAISE EXCEPTION 'Ja existe reducao de verba na fila para essa campanha.';
    END IF;
    INSERT INTO google_ads_acoes (tipo, campanha_id, valor, motivo) VALUES (p_tipo, p_campanha_id, round(p_valor, 2), v_motivo) RETURNING id INTO v_id;
  ELSIF p_tipo = 'negativar_termo' THEN
    IF length(v_termo) < 2 OR length(v_termo) > 80 THEN RAISE EXCEPTION 'Termo deve ter de 2 a 80 caracteres.'; END IF;
    IF p_correspondencia NOT IN ('PHRASE', 'EXACT') THEN RAISE EXCEPTION 'Correspondencia deve ser PHRASE ou EXACT.'; END IF;
    IF EXISTS (SELECT 1 FROM google_ads_acoes WHERE tipo = 'negativar_termo' AND campanha_id = p_campanha_id AND termo = v_termo AND status IN ('pendente', 'feito')) THEN
      RAISE EXCEPTION 'Esse termo ja foi negativado ou esta na fila.';
    END IF;
    IF (SELECT count(*) FROM google_ads_acoes WHERE tipo = 'negativar_termo' AND criado_em > now() - interval '7 days') >= 30 THEN
      RAISE EXCEPTION 'Limite de 30 negativacoes em 7 dias atingido.';
    END IF;
    INSERT INTO google_ads_acoes (tipo, campanha_id, termo, correspondencia, motivo) VALUES (p_tipo, p_campanha_id, v_termo, p_correspondencia, v_motivo) RETURNING id INTO v_id;
  ELSE
    RAISE EXCEPTION 'Tipo de acao invalido.';
  END IF;
  RETURN jsonb_build_object('id', v_id, 'status', 'pendente');
END;
$$;

REVOKE EXECUTE ON FUNCTION assistente_google_ads_acao(text, text, text, text, text, numeric) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION assistente_google_ads_acao(text, text, text, text, text, numeric) TO service_role;
