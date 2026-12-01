import type { TicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";
import type { AiProvider } from "./ai.provider";
import { classificarMensagem, type OpcoesClassificacao } from "./classificador";

const LIMITE_RESPOSTA_BRUTA = 4000; // caracteres guardados no banco

// O PostgreSQL não aceita o caractere nulo (\u0000) em texto, e uma IA com defeito pode devolver lixo.
function prepararBruta(texto: string | null): string | null {
  return texto === null ? null : texto.replace(/\u0000/g, "").slice(0, LIMITE_RESPOSTA_BRUTA);
}

// Classifica um ticket já salvo.
//  - Sucesso: grava categoria, prioridade, assunto e resposta sugerida (e quantas chamadas foram precisas).
//  - Falha: o ticket continua salvo e vai para "classificacao_manual", com o motivo e a última
//    resposta bruta da IA guardados, para um humano resolver e para investigar o problema depois.
export async function classificarTicket(
  repo: TicketRepository,
  provider: AiProvider,
  ticket: Ticket,
  opcoes: OpcoesClassificacao,
): Promise<void> {
  const resultado = await classificarMensagem(provider, ticket.mensagem, opcoes);

  if (resultado.ok) {
    const { categoria, prioridade } = resultado.classificacao;
    await repo.aplicarClassificacao(ticket.id, resultado.classificacao, resultado.tentativas);
    const nota =
      resultado.tentativas > 1
        ? ` (acertou na tentativa ${resultado.tentativas})`
        : resultado.recuperada
          ? " (resposta corrigida automaticamente)"
          : "";
    console.log(`Ticket #${ticket.id} classificado: ${categoria} / ${prioridade}${nota}`);
    return;
  }

  await repo.enviarParaClassificacaoManual(ticket.id, {
    erro: `${resultado.motivo}: ${resultado.detalhe}`,
    respostaBruta: prepararBruta(resultado.respostaBruta),
    tentativas: resultado.tentativas,
  });
  console.warn(
    `Ticket #${ticket.id} enviado para classificação manual após ${resultado.tentativas} ` +
      `${resultado.tentativas === 1 ? "chamada" : "chamadas"} (${resultado.motivo}): ${resultado.detalhe}`,
  );
}