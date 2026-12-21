-- Posicao do deposito nas buscas locais do Google (21/12/2026).
--
-- O cron /api/cron/maps-posicao mede, segunda e quinta, em que posicao o
-- perfil aparece para 5 termos de busca a partir de 5 pontos (a loja e 4
-- pontos a ~3 km), e guarda o retrato do perfil (nota, avaliacoes,
-- categorias). Quem le e o assistente de Google Maps (tarefa agendada no
-- Claude), que so alcanca o banco.
--
-- posicao nula = fora dos 20 primeiros. top5 = quem ficou na frente
-- (posicao, nome, nota, avaliacoes, place_id). Sao dados publicos do Google.
--
-- RLS ligado sem policy: so o service role le e escreve. Idempotente.

CREATE TABLE IF NOT EXISTS maps_posicoes (
  data              date    NOT NULL,
  termo             text    NOT NULL,
  ponto             text    NOT NULL,
  posicao           integer,
  total_resultados  integer NOT NULL DEFAULT 0,
  top5              jsonb   NOT NULL DEFAULT '[]'::jsonb,
  medido_em         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (data, termo, ponto)
);

ALTER TABLE maps_posicoes ENABLE ROW LEVEL SECURITY;

CREATE TABLE IF NOT EXISTS maps_perfil (
  data        date PRIMARY KEY,
  nota        numeric,
  avaliacoes  integer,
  tipos       jsonb NOT NULL DEFAULT '[]'::jsonb,
  medido_em   timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE maps_perfil ENABLE ROW LEVEL SECURITY;
