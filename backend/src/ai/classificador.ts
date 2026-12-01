import type { AiProvider, Correcao, OpcoesChamada } from "./ai.provider";
import type { Classificacao } from "./ai.schema";
import { analisarResposta } from "./validar-resposta";

export type MotivoFalha = "timeout" | "provedor_indisponivel" | "json_invalido" | "contrato_invalido";

export type ResultadoClassificacao =
  | { ok: true; classificacao: Classificacao; tentativas: number; recuperada: boolean }
  | { ok: false; motivo: MotivoFalha; detalhe: string; tentativas: number; respostaBruta: string | null };

export interface OpcoesClassificacao {
  timeoutMs: number;
  // Quantas vezes pedir de novo quando a resposta vem inválida (além da primeira chamada).
  maxRetentativas: number;
}

class ErroTimeout extends Error {}

// Garante que a espera termina mesmo se o provedor ignorar o cancelamento.
function comTimeout<T>(promessa: Promise<T>, ms: number, aoEstourar: () => void): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limite = new Promise<never>((_resolver, rejeitar) => {
    timer = setTimeout(() => {
      aoEstourar();
      rejeitar(new ErroTimeout(`sem resposta em ${ms} ms`));
    }, ms);
  });
  return Promise.race([promessa, limite]).finally(() => clearTimeout(timer));
}

type Chamada =
  | { ok: true; bruto: string }
  | { ok: false; motivo: "timeout" | "provedor_indisponivel"; detalhe: string };

// Uma chamada à IA, com tempo limite. Erros de comunicação (timeout, API fora do ar) NÃO são
// retentados aqui: esse tratamento (espera crescente, circuit breaker, fila) é a etapa 7.
async function chamarIa(provider: AiProvider, mensagem: string, opcoes: OpcoesChamada, timeoutMs: number): Promise<Chamada> {
  const controle = new AbortController();
  let estourou = false; // marcado ANTES de cancelar: o provedor pode rejeitar a promessa ao ser cancelado
  try {
    const bruto = await comTimeout(
      provider.classificar(mensagem, { ...opcoes, signal: controle.signal }),
      timeoutMs,
      () => {
        estourou = true;
        controle.abort();
      },
    );
    return { ok: true, bruto };
  } catch (erro) {
    if (estourou || erro instanceof ErroTimeout) {
      return { ok: false, motivo: "timeout", detalhe: `sem resposta em ${timeoutMs} ms` };
    }
    return { ok: false, motivo: "provedor_indisponivel", detalhe: erro instanceof Error ? erro.message : String(erro) };
  }
}

// Pede a classificação à IA e confere se o que voltou é utilizável.
//  1. limpa o texto e valida o JSON (validar-resposta.ts);
//  2. se a resposta for inválida, pede de novo mostrando à IA o que veio e o que estava errado,
//     até "maxRetentativas" vezes;
//  3. se continuar inválida, devolve a falha com a última resposta bruta, para guardar no ticket.
export async function classificarMensagem(
  provider: AiProvider,
  mensagem: string,
  { timeoutMs, maxRetentativas }: OpcoesClassificacao,
): Promise<ResultadoClassificacao> {
  const totalChamadas = 1 + Math.max(0, maxRetentativas);
  let correcao: Correcao | undefined;
  let ultimaBruta: string | null = null;
  let ultimaFalha: { motivo: "json_invalido" | "contrato_invalido"; detalhe: string } = {
    motivo: "json_invalido",
    detalhe: "a IA não respondeu",
  };

  for (let tentativa = 1; tentativa <= totalChamadas; tentativa++) {
    const chamada = await chamarIa(provider, mensagem, { tentativa, correcao }, timeoutMs);
    if (!chamada.ok) {
      return { ok: false, motivo: chamada.motivo, detalhe: chamada.detalhe, tentativas: tentativa, respostaBruta: ultimaBruta };
    }

    ultimaBruta = chamada.bruto;
    const analise = analisarResposta(chamada.bruto);
    if (analise.ok) {
      return { ok: true, classificacao: analise.classificacao, tentativas: tentativa, recuperada: analise.recuperada || tentativa > 1 };
    }

    ultimaFalha = { motivo: analise.motivo, detalhe: analise.detalhe };
    correcao = { respostaAnterior: chamada.bruto, erro: analise.detalhe };
  }

  return { ok: false, ...ultimaFalha, tentativas: totalChamadas, respostaBruta: ultimaBruta };
}