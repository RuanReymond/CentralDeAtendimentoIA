-- Novo status "aguardando_cliente": a IA não entendeu a mensagem e pediu ao cliente que descreva o problema de novo.
-- O CHECK antigo do status não aceita esse valor; ele é localizado pelo conteúdo (e não pelo nome) para não depender
-- de como o PostgreSQL batizou a restrição.
DO $$
DECLARE
  restricao TEXT;
BEGIN
  FOR restricao IN
    SELECT conname FROM pg_constraint
     WHERE conrelid = 'tickets'::regclass
       AND contype = 'c'
       AND pg_get_constraintdef(oid) LIKE '%aguardando_revisao%'
  LOOP
    EXECUTE format('ALTER TABLE tickets DROP CONSTRAINT %I', restricao);
  END LOOP;
END $$;

ALTER TABLE tickets
  ADD CONSTRAINT tickets_status_check
  CHECK (status IN ('recebido', 'aguardando_ia', 'aguardando_revisao',
                    'classificacao_manual', 'aguardando_cliente', 'respondido'));
