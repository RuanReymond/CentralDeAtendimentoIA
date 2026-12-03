import { Router } from "express";
import { z } from "zod";
import { MockProvider } from "./mock.provider";
import type { ServicoIa } from "./servico-ia";

const quedaSchema = z.object({
  segundos: z.number().int().min(1, "mínimo de 1 segundo").max(600, "máximo de 600 segundos"),
  tipo: z.enum(["indisponivel", "timeout"]).optional(),
});

// GET /ia/status: como está a IA (circuito, fila). Usado pelo painel.
// POST/DELETE /ia/simulacao/queda: só existem com o provedor simulado, para demonstrar uma queda da IA.
export function criarIaRouter(servico: ServicoIa) {
  const router = Router();

  router.get("/status", async (_req, res) => {
    res.json(await servico.status());
  });

  const mock = servico.provider instanceof MockProvider ? servico.provider : null;
  if (mock) {
    router.post("/simulacao/queda", async (req, res) => {
      const resultado = quedaSchema.safeParse(req.body);
      if (!resultado.success) {
        const detalhes = resultado.error.issues.map((p) => ({
          campo: p.path.join(".") || "corpo",
          mensagem: p.code === "invalid_type" ? "Campo obrigatório e deve ser um número inteiro." : p.message,
        }));
        res.status(400).json({ erro: "dados_invalidos", detalhes });
        return;
      }
      mock.derrubar(resultado.data.segundos * 1000, resultado.data.tipo);
      console.warn(`IA simulada: queda de ${resultado.data.segundos}s (${resultado.data.tipo ?? "indisponivel"})`);
      res.status(202).json(await servico.status());
    });

    router.delete("/simulacao/queda", async (_req, res) => {
      mock.restaurar();
      console.warn("IA simulada: restaurada");
      res.json(await servico.status());
    });
  }

  return router;
}
