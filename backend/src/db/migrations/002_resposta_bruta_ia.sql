-- Etapa 6: guarda o que a IA respondeu quando a classificação automática falha.
ALTER TABLE tickets
  ADD COLUMN tentativas_ia     INTEGER NOT NULL DEFAULT 0, -- quantas vezes a IA foi chamada
  ADD COLUMN erro_ia           TEXT,                       -- por que a classificação falhou
  ADD COLUMN resposta_bruta_ia TEXT;                       -- última resposta recebida da IA (só quando falha)
