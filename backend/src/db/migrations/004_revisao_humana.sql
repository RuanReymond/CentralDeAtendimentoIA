-- Revisão humana da resposta sugerida. A resposta original da IA permanece em resposta_sugerida.
ALTER TABLE tickets
  ADD COLUMN resposta_final TEXT
    CHECK (resposta_final IS NULL OR char_length(resposta_final) BETWEEN 1 AND 1500),
  ADD COLUMN revisao_acao TEXT
    CHECK (revisao_acao IS NULL OR revisao_acao IN ('aprovado', 'editado', 'descartado')),
  ADD COLUMN revisado_em TIMESTAMPTZ,
  ADD COLUMN sugestao_alterada BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX idx_tickets_revisao_acao ON tickets (revisao_acao);
