-- Copia de leitura do Google Ads (21/12/2026).
--
-- O assistente de campanhas (tarefa agendada no Claude, docs/financeiro.md
-- secao 13) so alcanca o banco. O cron /api/cron/google-ads copia para ca,
-- todo dia, o gasto e o resultado por campanha (ultimos 14 dias regravados) e
-- os termos de busca dos ultimos 30 dias (tabela substituida a cada execucao).
--
-- Sao copias: a verdade e a conta do Google Ads, e nada no app le estas
-- tabelas. Valores em reais.
--
-- RLS ligado sem policy: so o service role le e escreve. Idempotente.

CREATE TABLE IF NOT EXISTS google_ads_campanhas_dia (
  data              date    NOT NULL,
  campanha_id       text    NOT NULL,
  campanha          text    NOT NULL DEFAULT '',
  status            text    NOT NULL DEFAULT '',
  tipo              text    NOT NULL DEFAULT '',
  orcamento_diario  numeric NOT NULL DEFAULT 0,
  impressoes        integer NOT NULL DEFAULT 0,
  cliques           integer NOT NULL DEFAULT 0,
  custo             numeric NOT NULL DEFAULT 0,
  conversoes        numeric NOT NULL DEFAULT 0,
  valor_conversoes  numeric NOT NULL DEFAULT 0,
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (data, campanha_id)
);

ALTER TABLE google_ads_campanhas_dia ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS google_ads_termos (
  termo             text    NOT NULL,
  campanha_id       text    NOT NULL,
  campanha          text    NOT NULL DEFAULT '',
  impressoes        integer NOT NULL DEFAULT 0,
  cliques           integer NOT NULL DEFAULT 0,
  custo             numeric NOT NULL DEFAULT 0,
  conversoes        numeric NOT NULL DEFAULT 0,
  valor_conversoes  numeric NOT NULL DEFAULT 0,
  periodo_inicio    date    NOT NULL,
  periodo_fim       date    NOT NULL,
  atualizado_em     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (termo, campanha_id)
);

ALTER TABLE google_ads_termos ENABLE ROW LEVEL SECURITY;
