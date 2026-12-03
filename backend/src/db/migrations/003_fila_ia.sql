-- Etapa 7: fila de tickets que esperam a IA voltar.
ALTER TABLE tickets
  ADD COLUMN tentativas_fila     INTEGER NOT NULL DEFAULT 0, -- quantas vezes o ticket já voltou para a fila
  ADD COLUMN proxima_tentativa_em TIMESTAMPTZ;               -- quando a fila pode tentar de novo

-- A fila só olha tickets "aguardando_ia"; este índice mantém essa consulta rápida.
CREATE INDEX idx_tickets_fila ON tickets (proxima_tentativa_em) WHERE status = 'aguardando_ia';
