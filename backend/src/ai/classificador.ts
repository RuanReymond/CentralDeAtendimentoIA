import type { AiProvider, Correcao, OpcoesChamada } from "./ai.provider";
import type { Classificacao } from "./ai.schema";
import type { CircuitBreaker } from "./circuit-breaker";
import { calcularEspera, dormir as dormirPadrao } from "./espera";
import { analisarResposta } from "./validar-resposta";

export type MotivoComunicacao = "timeout" | "provedor_indisponivel" | "circuito_aberto";
export type MotivoFalha = MotivoComunicacao | "json_invalido" | "contrato_invalido";

// Falhas de comunicação: o problema é a IA (ou a rede), não a mensagem. O ticket espera na fila.
export function ehFalhaDeComunicacao(motivo: MotivoFalha): motivo is MotivoComunicacao {
  return motivo === "timeout" || motivo === "provedor_indisponivel" || motivo === "circuito_aberto";
}

export type ResultadoClassificacao =
  | { ok: true; classificacao: Classificacao; tentativas: number; recuperada: boolean }
  | { ok: false; motivo: MotivoFalha; detalhe: string; tentativas: number; respostaBruta: string | null };
// "tentativas" = chamadas realmente feitas à IA (o circuito aberto não faz chamada, então conta 0).

export interface OpcoesClassificacao {
  timeoutMs: number;
  // Quantas vezes pedir de novo quando a resposta vem INVÁLIDA, sem espera (além da primeira chamada).
  maxRetentativas: number;
  // Quantas vezes tentar de novo quando a IA NÃO RESPONDE (timeout ou API fora do ar), com espera crescente.
  retentativasRede?: number;
  esperaBaseMs?: number; // 1ª espera; dobra a cada retentativa
  esperaMaxMs?: number; // teto da espera
  breaker?: CircuitBreaker;
  // Injetáveis para os testes:
  dormir?: (ms: number) => Promise<void>;
  aleatorio?: () => number;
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
  | { ok: false; motivo: MotivoComunicacao; detalhe: string; chamou: boolean };

// Uma chamada à IA, protegida pelo circuit breaker e por um tempo limite.
async function chamarIa(
  provider: AiProvider,
  mensagem: string,
  opcoes: OpcoesChamada,
  timeoutMs: number,
  breaker?: CircuitBreaker,
): Promise<Chamada> {
  if (breaker && !breaker.permitir()) {
    return { ok: false, motivo: "circuito_aberto", detalhe: "circuit breaker aberto: a IA está fora do ar e não foi chamada", chamou: false };
  }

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
    breaker?.registrarSucesso(); // a IA respondeu (mesmo que o conteúdo seja ruim)
    return { ok: true, bruto };
  } catch (erro) {
    breaker?.registrarFalha();
    if (estourou || erro instanceof ErroTimeout) {
      return { ok: false, motivo: "timeout", detalhe: `sem resposta em ${timeoutMs} ms`, chamou: true };
    }
    return { ok: false, motivo: "provedor_indisponivel", detalhe: erro instanceof Error ? erro.message : String(erro), chamou: true };
  }
}

// Pede a classificação à IA e confere se o que voltou é utilizável. Há dois tipos de problema, tratados de formas diferentes:
//
//  A) A IA NÃO RESPONDE (timeout, API fora do ar): tenta de novo com ESPERA CRESCENTE, até "retentativasRede" vezes.
//     Se o circuit breaker estiver aberto, nem chama. Se continuar sem resposta, devolve a falha de comunicação
//     e quem chamou decide (o ticket vai para a fila "aguardando_ia").
//  B) A IA RESPONDE MAL (JSON quebrado, campo faltando...): limpa o texto, valida, e se ainda assim for inválida
//     pede de novo SEM espera, mostrando à IA o que veio e o que estava errado, até "maxRetentativas" vezes.
export async function classificarMensagem(
  provider: AiProvider,
  mensagem: string,
  opcoes: OpcoesClassificacao,
): Promise<ResultadoClassificacao> {
  const maxRede = Math.max(0, opcoes.retentativasRede ?? 0);
  const esperaBase = opcoes.esperaBaseMs ?? 500;
  const esperaMax = opcoes.esperaMaxMs ?? 10_000;
  const dormir = opcoes.dormir ?? dormirPadrao;

  let chamadas = 0;
  let esperasUsadas = 0;
  let invalidasUsadas = 0;
  let correcao: Correcao | undefined;
  let ultimaBruta: string | null = null;

  while (true) {
    const chamada = await chamarIa(provider, mensagem, { tentativa: chamadas + 1, correcao }, opcoes.timeoutMs, opcoes.breaker);
    if (chamada.ok || chamada.chamou) chamadas++;

    if (!chamada.ok) {
      const podeTentarDeNovo = chamada.motivo !== "circuito_aberto" && esperasUsadas < maxRede;
      if (!podeTentarDeNovo) {
        return { ok: false, motivo: chamada.motivo, detalhe: chamada.detalhe, tentativas: chamadas, respostaBruta: ultimaBruta };
      }
      await dormir(calcularEspera(esperasUsadas, esperaBase, esperaMax, opcoes.aleatorio));
      esperasUsadas++;
      continue;
    }

    ultimaBruta = chamada.bruto;
    const analise = analisarResposta(chamada.bruto);
    if (analise.ok) {
      return { ok: true, classificacao: analise.classificacao, tentativas: chamadas, recuperada: analise.recuperada || chamadas > 1 };
    }
    if (invalidasUsadas >= opcoes.maxRetentativas) {
      return { ok: false, motivo: analise.motivo, detalhe: analise.detalhe, tentativas: chamadas, respostaBruta: ultimaBruta };
    }
    invalidasUsadas++;
    correcao = { respostaAnterior: chamada.bruto, erro: analise.detalhe };
  }
}