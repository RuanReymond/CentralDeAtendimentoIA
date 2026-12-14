import { Router } from "express";
import type { TicketRepository } from "./ticket.repository";
import { criarTicketSchema, formatarErros } from "./ticket.schema";
import { formatoTokenValido, gerarTokenCliente, hashTokenCliente, HEADER_TOKEN_CLIENTE } from "./token-cliente";
import type { AcompanhamentoCliente, Ticket } from "./ticket.types";

// Respostas que já podem ser mostradas ao cliente: a aprovada/editada pela equipe e o pedido automático para descrever o problema de novo.
const STATUS_COM_RESPOSTA_AO_CLIENTE = ["respondido", "aguardando_cliente"];

// "classificar" (opcional) roda em segundo plano depois que o ticket já foi salvo e respondido.
export function criarTicketRouter(repo: TicketRepository, classificar?: (ticket: Ticket) => Promise<void>) {
  const router = Router();

  // Recebe a mensagem do cliente e salva como "recebido" ANTES de qualquer chamada à IA,
  // para que o cliente nunca perca a mensagem.
  router.post("/", async (req, res) => {
    const resultado = criarTicketSchema.safeParse(req.body);
    if (!resultado.success) {
      res.status(400).json({ erro: "dados_invalidos", detalhes: formatarErros(resultado.error) });
      return;
    }
    // O token é mostrado só aqui, uma vez: o banco guarda apenas o hash.
    const tokenCliente = gerarTokenCliente();
    const ticket = await repo.criar({ mensagem: resultado.data.mensagem, tokenClienteHash: hashTokenCliente(tokenCliente) });
    res.status(201).json({ ...ticket, tokenCliente });

    // A resposta ao cliente já foi enviada; a IA trabalha depois, sem fazê-lo esperar.
    if (classificar) {
      classificar(ticket).catch((erro) => console.error(`Falha ao processar o ticket #${ticket.id}:`, erro));
    }
  });

  // Acompanhamento feito pelo CLIENTE: só enxerga o próprio ticket, e só com o token que recebeu ao criá-lo.
  // Token ausente = 401. Token errado, de outro ticket ou ticket inexistente = o mesmo 404, para não revelar quais tickets existem.
  router.get("/:id/acompanhamento", async (req, res) => {
    res.set("Cache-Control", "no-store");
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id < 1) {
      res.status(400).json({ erro: "id_invalido" });
      return;
    }
    const token = req.get(HEADER_TOKEN_CLIENTE);
    if (!token) {
      res.status(401).json({ erro: "token_obrigatorio" });
      return;
    }
    const ticket = formatoTokenValido(token) ? await repo.buscarPorToken(id, hashTokenCliente(token)) : undefined;
    if (!ticket) {
      res.status(404).json({ erro: "ticket_nao_encontrado" });
      return;
    }
    const liberada = STATUS_COM_RESPOSTA_AO_CLIENTE.includes(ticket.status) && ticket.respostaFinal;
    const corpo: AcompanhamentoCliente = { id: ticket.id, status: ticket.status, resposta: liberada ? ticket.respostaFinal : null };
    res.json(corpo);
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
