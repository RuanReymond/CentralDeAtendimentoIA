import { criarProvider } from "./ai/provider.factory";
import { criarServicoIa } from "./ai/servico-ia";
import { createApp } from "./app";
import { config } from "./config";
import { PgTicketRepository } from "./db/pg-ticket.repository";
import { criarPool } from "./db/pool";
import { InMemoryTicketRepository } from "./tickets/ticket.repository";

const pool = config.databaseUrl ? criarPool(config.databaseUrl) : undefined;
const repo = pool ? new PgTicketRepository(pool) : new InMemoryTicketRepository();
console.log(
  pool
    ? "Armazenamento: PostgreSQL"
    : "Armazenamento: memória (defina DATABASE_URL no .env para usar o PostgreSQL)",
);

const provider = criarProvider();
const servicoIa = criarServicoIa(repo, provider, config.ia);
console.log(
  `IA: provedor "${provider.nome}" (tempo limite de ${config.ia.timeoutMs} ms, ` +
    `${config.ia.maxRetentativas} retentativas para resposta inválida, ${config.ia.retentativasRede} para IA sem resposta, ` +
    `circuit breaker abre após ${config.ia.cbLimiteFalhas} falhas seguidas)`,
);

const app = createApp(repo, servicoIa);
const servidor = app.listen(config.port, () => {
  console.log(`API rodando em http://localhost:${config.port}`);
});

// A fila retoma tickets que esperam a IA (ou que ficaram parados em "recebido") a cada poucos segundos.
servicoIa.fila.iniciar();

// Encerramento limpo (Ctrl+C): para a fila, fecha o servidor e as conexões com o banco.
process.on("SIGINT", () => {
  servicoIa.fila.parar();
  servidor.close(() => {
    void (pool ? pool.end() : Promise.resolve()).then(() => process.exit(0));
  });
});