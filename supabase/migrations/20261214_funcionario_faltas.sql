-- Faltas de funcionario (14/12/2026).
--
-- Antes a falta entrava a mao no campo "ajuste" do pagamento. Agora ela e
-- anotada no dia, fica "em aberto" (pagamento_id nulo) como o vale e e
-- descontada no proximo pagamento cujo periodo a inclui.
--
-- Regra (src/lib/folha.ts, descontoFaltas): diaria = salario mensal / 30.
--   falta        -> desconta 1 diaria
--   meio_periodo -> desconta meia diaria
--   justificada  -> atestado/abonada: fica registrada, nao desconta
-- desconta_dsr: falta injustificada pode tirar o descanso semanal (DSR) da
-- semana (domingo a sabado), +1 diaria por semana. Opcional, por falta.
--
-- No pagamento, valor_desconto/dsr_desconto guardam o retrato do calculo
-- (mudar o salario depois nao reescreve o holerite) e
-- funcionario_pagamentos.total_faltas guarda a soma. Idempotente.

CREATE TABLE IF NOT EXISTS funcionario_faltas (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  funcionario_id  uuid NOT NULL REFERENCES funcionarios(id) ON DELETE CASCADE,
  data            date NOT NULL,
  tipo            text NOT NULL DEFAULT 'falta' CHECK (tipo IN ('falta', 'meio_periodo', 'justificada')),
  desconta_dsr    boolean NOT NULL DEFAULT false,
  descricao       text,
  valor_desconto  numeric(12,2),
  dsr_desconto    numeric(12,2),
  -- Nulo = em aberto (sera descontada no proximo pagamento).
  pagamento_id    uuid REFERENCES funcionario_pagamentos(id) ON DELETE SET NULL,
  criado_em       timestamptz NOT NULL DEFAULT now(),
  UNIQUE (funcionario_id, data)
);
ALTER TABLE funcionario_faltas ENABLE ROW LEVEL SECURITY;

CREATE INDEX IF NOT EXISTS idx_faltas_func_aberto
  ON funcionario_faltas(funcionario_id) WHERE pagamento_id IS NULL;

ALTER TABLE funcionario_pagamentos ADD COLUMN IF NOT EXISTS total_faltas numeric(12,2) NOT NULL DEFAULT 0;
COMMENT ON COLUMN funcionario_pagamentos.total_faltas IS
  'Desconto de faltas (diarias + DSR) aplicado neste pagamento. valor_liquido = bruto - vales - faltas + ajuste (+/- diferenca do valor pago).';
