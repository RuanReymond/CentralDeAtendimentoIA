import { Router } from "express";
import type { RegistrarRevisao } from "../tickets/ticket.types";
import type { TicketRepository } from "../tickets/ticket.repository";
import { formatarErros } from "../tickets/ticket.schema";
import { calcularMetricasRevisao } from "./revisao.metricas";
import { alterarCategoriaSchema, revisaoSchema } from "./revisao.schema";

function idValido(valor: string): number | null {
  const id = Number(valor);
  return Number.isInteger(id) && id >= 1 ? id : null;
}

export function criarRevisaoRouter(repo: TicketRepository) {
  const router = Router();

  router.post("/tickets/:id/categoria", async (req, res) => {
    const id = idValido(req.params.id);
    if (id === null) {
      res.status(400).json({ erro: "id_invalido" });
      return;
    }

    const resultado = alterarCategoriaSchema.safeParse(req.body);
    if (!resultado.success) {
      res.status(400).json({ erro: "dados_invalidos", detalhes: formatarErros(resultado.error) });
      return;
    }

    const atualizado = await repo.atualizarCategoria(id, resultado.data.categoria);
    if (!atualizado) {
      res.status(404).json({ erro: "ticket_nao_encontrado" });
      return;
    }

    res.json(atualizado);
  });

  router.post("/tickets/:id/revisao", async (req, res) => {
    const id = idValido(req.params.id);
    if (id === null) {
      res.status(400).json({ erro: "id_invalido" });
      return;
    }

    const resultado = revisaoSchema.safeParse(req.body);
    if (!resultado.success) {
      res.status(400).json({ erro: "dados_invalidos", detalhes: formatarErros(resultado.error) });
      return;
    }

    const ticket = await repo.buscarPorId(id);
    if (!ticket) {
      res.status(404).json({ erro: "ticket_nao_encontrado" });
      return;
    }

    if (ticket.status !== "aguardando_revisao") {
      res.status(409).json({ erro: "revisao_nao_disponivel", status: ticket.status });
      return;
    }

    const respostaSugerida = ticket.respostaSugerida?.trim();
    if (!respostaSugerida) {
      res.status(409).json({ erro: "resposta_sugerida_ausente" });
      return;
    }

    let registro: RegistrarRevisao;
    const revisadoEm = new Date();

    if (resultado.data.acao === "aprovar") {
      registro = {
        respostaFinal: respostaSugerida,
        revisaoAcao: "aprovado",
        revisadoEm,
        sugestaoAlterada: false,
        status: "respondido",
        erroIa: null,
      };
    } else if (resultado.data.acao === "editar") {
      const respostaFinal = resultado.data.respostaFinal.trim();
      registro = {
        respostaFinal,
        revisaoAcao: "editado",
        revisadoEm,
        sugestaoAlterada: respostaFinal !== respostaSugerida,
        status: "respondido",
        erroIa: null,
      };
    } else {
      registro = {
        respostaFinal: null,
        revisaoAcao: "descartado",
        revisadoEm,
        sugestaoAlterada: true,
        status: "classificacao_manual",
        erroIa: "sugestao_descartada",
      };
    }

    const atualizado = await repo.registrarRevisao(id, registro);
    if (!atualizado) {
      res.status(409).json({ erro: "revisao_nao_disponivel" });
      return;
    }

    res.json(atualizado);
  });

  router.get("/revisao/metricas", async (_req, res) => {
    res.json(calcularMetricasRevisao(await repo.listar()));
  });

  return router;
}
