-- Acesso do cliente ao próprio ticket: guarda o hash (SHA-256) do token entregue ao cliente na criação do ticket.
-- O token em si nunca é gravado. Tickets criados antes desta migração ficam sem token (NULL) e, por segurança,
-- não podem ser acompanhados pelo chat.
ALTER TABLE tickets ADD COLUMN token_cliente_hash TEXT;
