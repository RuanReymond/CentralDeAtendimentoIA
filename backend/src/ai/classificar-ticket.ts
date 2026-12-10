import type { TicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";
import type { AiProvider } from "./ai.provider";
import { classificarMensagem, ehFalhaDeComunicacao, type OpcoesClassificacao, type ResultadoClassificacao } from "./classificador";
import { calcularEspera } from "./espera";

const LIMITE_RESPOSTA_BRUTA = 4000; // caracteres guardados no banco

// O PostgreSQL não aceita o caractere nulo (\u0000) em texto, e uma IA com defeito pode devolver lixo.
function prepararBruta(texto: string | null): string | null {
  return texto === null ? null : texto.replace(/\u0000/g, "").slice(0, LIMITE_RESPOSTA_BRUTA);
}

// Regras da fila de tickets que esperam a IA voltar.
export interface ConfigFila {
  esperaBaseMs: number; // espera depois da 1ª falha na fila; dobra a cada falha
  esperaMaxMs: number; // teto dessa espera
  maxTentativas: number; // depois de tantas falhas na fila, o ticket vai para classificação manual
  idadeMaxMs: number; // se o ticket espera mais que isso, um humano assume
}

export interface ContextoClassificacao extends OpcoesClassificacao {
  fila: ConfigFila;
  agora?: () => Date; // relógio injetável para os testes
}

type FalhaDeComunicacao = Extract<ResultadoClassificacao, { ok: false }>;

// Classifica um ticket já salvo. Há quatro desfechos (o 0 é o caso especial "não entendi"):
//  0. A IA entendeu que NÃO entendeu a mensagem: vai para "aguardando_cliente" com o pedido de esclarecimento como resposta.
//  1. Deu certo: grava categoria, prioridade, assunto e resposta sugerida.
//  2. A IA respondeu mal e não houve jeito (JSON inválido, valor fora da lista): vai para "classificacao_manual",
//     com o motivo e a última resposta bruta guardados.
//  3. A IA está indisponível (timeout, API fora do ar, circuit breaker aberto): vai para a fila "aguardando_ia"
//     e será tentado de novo quando a IA voltar. Se a espera passar dos limites, vai para "classificacao_manual".
export async function classificarTicket(
  repo: TicketRepository,
  provider: AiProvider,
  ticket: Ticket,
  ctx: ContextoClassificacao,
): Promise<void> {
  const resultado = await classificarMensagem(provider, ticket.mensagem, ctx);

  if (resultado.ok && !resultado.classificacao.entendeu) {
    // A IA não entendeu o problema: o cliente recebe um pedido padrão para descrevê-lo de novo (sem esperar revisão).
    const { assunto, respostaSugerida } = resultado.classificacao;
    await repo.pedirEsclarecimento(ticket.id, { assunto, resposta: respostaSugerida, tentativas: resultado.tentativas });
    console.log(`Ticket #${ticket.id}: a IA não entendeu a mensagem; o cliente foi convidado a descrever o problema novamente`);
    return;
  }

  if (resultado.ok) {
    const { categoria, prioridade } = resultado.classificacao;
    await repo.aplicarClassificacao(ticket.id, resultado.classificacao, resultado.tentativas);
    const nota =
      resultado.tentativas > 1
        ? ` (acertou na chamada ${resultado.tentativas})`
        : resultado.recuperada
          ? " (resposta corrigida automaticamente)"
          : "";
    console.log(`Ticket #${ticket.id} classificado: ${categoria} / ${prioridade}${nota}`);
    return;
  }

  if (ehFalhaDeComunicacao(resultado.motivo)) {
    await tratarIaIndisponivel(repo, ticket, resultado, ctx);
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

async function tratarIaIndisponivel(
  repo: TicketRepository,
  ticket: Ticket,
  falha: FalhaDeComunicacao,
  ctx: ContextoClassificacao,
): Promise<void> {
  const agora = (ctx.agora ?? (() => new Date()))();
  const idadeMs = agora.getTime() - new Date(ticket.criadoEm).getTime();
  const erro = `${falha.motivo}: ${falha.detalhe}`;

  // Cada vez que o ticket entra (ou volta) para a fila conta uma. O circuito aberto significa que a IA
  // nem foi chamada, mas o ticket esperou do mesmo jeito.
  const semChamada = falha.motivo === "circuito_aberto";
  const tentativasFila = ticket.tentativasFila + 1;

  // Limites: depois deles, um humano assume em vez de o cliente esperar para sempre.
  let desistencia: string | null = null;
  if (idadeMs > ctx.fila.idadeMaxMs) {
    desistencia = `a IA ficou indisponível por mais de ${Math.round(ctx.fila.idadeMaxMs / 60000)} min; o atendimento passa para a equipe`;
  } else if (tentativasFila > ctx.fila.maxTentativas) {
    desistencia = `a IA não respondeu após ${ctx.fila.maxTentativas} tentativas na fila; o atendimento passa para a equipe`;
  }
  if (desistencia) {
    await repo.enviarParaClassificacaoManual(ticket.id, {
      erro: `${erro} (${desistencia})`,
      respostaBruta: null,
      tentativas: falha.tentativas,
    });
    console.warn(`Ticket #${ticket.id} enviado para classificação manual: ${desistencia}`);
    return;
  }

  // Quando tentar de novo: com o circuito aberto, quando ele voltar a aceitar uma chamada de teste;
  // nos outros casos, com espera crescente a cada vez que o ticket volta para a fila.
  const reabreEm = ctx.breaker?.reabreEm() ?? null;
  const proximaEmMs =
    semChamada
      ? reabreEm !== null && reabreEm > agora.getTime()
        ? reabreEm
        : agora.getTime() + ctx.fila.esperaBaseMs
      : agora.getTime() + calcularEspera(tentativasFila - 1, ctx.fila.esperaBaseMs, ctx.fila.esperaMaxMs, ctx.aleatorio);
  const proximaTentativaEm = new Date(proximaEmMs);

  await repo.enviarParaFila(ticket.id, { erro, chamadas: falha.tentativas, tentativasFila, proximaTentativaEm });
  console.warn(
    `Ticket #${ticket.id} aguardando a IA (${falha.motivo}); nova tentativa em ${Math.max(0, Math.round((proximaEmMs - agora.getTime()) / 1000))}s ` +
      `(vez ${tentativasFila} na fila)`,
  );
}