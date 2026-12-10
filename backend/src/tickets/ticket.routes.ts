import { Router } from "express";
import type { ResultadoClassificacao } from "../ai/classificador";
import { MENSAGEM_NAO_ENTENDI } from "../ai/nao-entendi";
import type { TicketRepository } from "./ticket.repository";
import { criarTicketSchema, formatarErros } from "./ticket.schema";
import type { Ticket } from "./ticket.types";

function processarEmSegundoPlano(classificar: (ticket: Ticket) => Promise<void>, ticket: Ticket) {
  classificar(ticket).catch((erro) => console.error(`Falha ao processar o ticket #${ticket.id}:`, erro));
}

// "verificar" (opcional) consulta a IA ANTES de criar o ticket: se ela não entender a mensagem,
// nada é salvo e nenhum protocolo é gerado. "classificar" (opcional) roda em segundo plano para
// os casos em que a verificação não pôde decidir (IA indisponível ou resposta inválida).
export function criarTicketRouter(
  repo: TicketRepository,
  classificar?: (ticket: Ticket) => Promise<void>,
  verificar?: (mensagem: string) => Promise<ResultadoClassificacao>,
) {
  const router = Router();

  router.post("/", async (req, res) => {
    const resultado = criarTicketSchema.safeParse(req.body);
    if (!resultado.success) {
      res.status(400).json({ erro: "dados_invalidos", detalhes: formatarErros(resultado.error) });
      return;
    }
    const { mensagem } = resultado.data;

    if (verificar) {
      const verificacao = await verificar(mensagem);

      // A IA não entendeu: não protocola. O cliente recebe só o pedido para descrever de novo.
      if (verificacao.ok && !verificacao.classificacao.entendeu) {
        res.status(200).json({ protocolado: false, entendeu: false, mensagem: MENSAGEM_NAO_ENTENDI });
        return;
      }

      const ticket = await repo.criar({ mensagem });

      // Entendeu: o protocolo já sai classificado.
      if (verificacao.ok) {
        const classificado = await repo.aplicarClassificacao(ticket.id, verificacao.classificacao, verificacao.tentativas);
        res.status(201).json(classificado ?? ticket);
        return;
      }

      // IA indisponível ou resposta inválida: preserva a mensagem e deixa o fluxo existente cuidar dela.
      res.status(201).json(ticket);
      if (classificar) processarEmSegundoPlano(classificar, ticket);
      return;
    }

    const ticket = await repo.criar({ mensagem });
    res.status(201).json(ticket);
    if (classificar) processarEmSegundoPlano(classificar, ticket);
  });

  router.get("/", async (_req, res) => {
    res.json(await repo.listar());
  });

  router.get("/:id", async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ erro: "id_invalido" });
      return;
    }
    const ticket = await repo.buscarPorId(id);
    if (!ticket) {
      res.status(404).json({ erro: "ticket_nao_encontrado" });
      return;
    }
    res.json(ticket);
  });

  return router;
}
