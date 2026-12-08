import { z } from "zod";
import { CATEGORIAS } from "../tickets/ticket.types";

export const alterarCategoriaSchema = z.object({
  categoria: z.enum(CATEGORIAS),
});

export const revisaoSchema = z.discriminatedUnion("acao", [
  z.object({ acao: z.literal("aprovar") }),
  z.object({
    acao: z.literal("editar"),
    respostaFinal: z
      .string()
      .trim()
      .min(1, "A resposta editada não pode ser vazia.")
      .max(1500, "A resposta editada pode ter no máximo 1500 caracteres."),
  }),
  z.object({ acao: z.literal("descartar") }),
]);

export type RevisaoSolicitada = z.infer<typeof revisaoSchema>;
