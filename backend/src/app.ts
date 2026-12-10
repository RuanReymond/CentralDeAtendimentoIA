import cors from "cors";
import express from "express";
import { criarIaRouter } from "./ai/ia.routes";
import type { ServicoIa } from "./ai/servico-ia";
import { config } from "./config";
import { rotaNaoEncontrada, tratarErros } from "./middlewares/error-handler";
import { criarRevisaoRouter } from "./revisao/revisao.routes";
import { InMemoryTicketRepository, type TicketRepository } from "./tickets/ticket.repository";
import { criarTicketRouter } from "./tickets/ticket.routes";

// Fábrica do app: facilita os testes (cada teste cria um app com repositório novo).
// Sem "servicoIa", os tickets só são salvos (sem classificação automática).
export function createApp(repo: TicketRepository = new InMemoryTicketRepository(), servicoIa?: ServicoIa) {
  const app = express();

  app.use(cors({ origin: config.corsOrigins }));
  app.use(express.json({ limit: "10kb" }));

  app.get("/health", (_req, res) => {
    res.json({ status: "ok" });
  });

  app.use("/tickets", criarTicketRouter(repo, servicoIa?.classificar, servicoIa?.verificar));
  app.use(criarRevisaoRouter(repo));
  if (servicoIa) app.use("/ia", criarIaRouter(servicoIa));

  app.use(rotaNaoEncontrada);
  app.use(tratarErros);
  return app;
}