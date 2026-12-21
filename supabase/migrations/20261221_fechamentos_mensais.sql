-- Retrato mensal do Fechamento (21/12/2026).
--
-- A DRE do mes e calculada na hora por fechamentoMensal()
-- (src/lib/financeiro/fechamento.ts) e nunca foi gravada. O assistente
-- financeiro (tarefa agendada no Claude, docs/financeiro.md secao 13) so
-- alcanca o banco, nao as rotas do app, entao o cron /api/cron/fechamento
-- passa a guardar aqui o resultado do mes anterior, nos dias 2 a 6.
--
-- Uma linha por mes ('AAAA-MM'); cada execucao regrava (upsert). `dados` e o
-- FechamentoMensal inteiro (contrato em src/lib/financeiro/tipos.ts). E uma
-- copia para leitura: a tela Fechamento continua calculando na hora, e nada
-- no app le esta tabela.
--
-- RLS ligado sem policy, como o resto do financeiro: so o service role le e
-- escreve. Idempotente.

CREATE TABLE IF NOT EXISTS fechamentos_mensais (
  mes        text PRIMARY KEY CHECK (mes ~ '^\d{4}-\d{2}$'),
  dados      jsonb NOT NULL,
  gerado_em  timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE fechamentos_mensais ENABLE ROW LEVEL SECURITY;
