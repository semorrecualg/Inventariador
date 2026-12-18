-- QUALIDADE DO PONTO DE GPS NA NUVEM
-- ============================================================================
-- Leva a precisão, a origem e a data do ponto do aparelho para a tabela
-- `assets`. Sem estas colunas a nuvem guarda só `gps_lat`/`gps_lng`: outro
-- aparelho faz o pull e o ponto fraco (ou manual) parece ponto bom.
--
-- Colunas:
--   gps_accuracy  precisão em metros (numeric(8,2)) — null em ponto manual
--   gps_source    'sensor' | 'manual' | 'synthetic'
--   gps_at        instante da leitura (timestamptz)
--
-- Sem DEFAULT: não se inventa origem nem data para linhas antigas. O ponto
-- legado continua a entrar no mapa pela regra de recurso (sem proveniência).
--
-- Aplicar uma vez no SQL Editor do Supabase (projeto de produção).
-- É idempotente: pode correr outra vez sem erro.

alter table assets
  add column if not exists gps_accuracy numeric(8,2),
  add column if not exists gps_source   text,
  add column if not exists gps_at       timestamptz;

comment on column assets.gps_accuracy is 'Precisão do ponto de GPS em metros (null no pino manual)';
comment on column assets.gps_source   is 'Origem do ponto: sensor, manual ou synthetic';
comment on column assets.gps_at       is 'Instante da leitura de GPS (ISO/timestamptz)';

create index if not exists assets_gps_idx
  on assets (tenantid, filial)
  where gps_accuracy is not null;
