import type { TicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";
import type { AiProvider } from "./ai.provider";
import { classificarTicket, type ContextoClassificacao } from "./classificar-ticket";
import { classificarMensagem, type ResultadoClassificacao } from "./classificador";
import { CircuitBreaker, type SituacaoCircuito } from "./circuit-breaker";
import { FilaClassificacao } from "./fila-classificacao";
import { MockProvider } from "./mock.provider";

export interface ConfigServicoIa {
  timeoutMs: number;
  maxRetentativas: number; // resposta inválida: pedir de novo, sem espera
  retentativasRede: number; // IA sem resposta: tentar de novo, com espera crescente
  esperaBaseMs: number;
  cbLimiteFalhas: number; // falhas de comunicação seguidas que abrem o circuit breaker
  cbEsperaMs: number; // tempo com o circuito aberto antes de testar a IA de novo
  filaIntervaloMs: number;
  filaEsperaBaseMs: number;
  filaEsperaMaxMs: number;
  filaMaxTentativas: number;
  filaIdadeMaxMs: number;
  recuperarRecebidoAposMs: number;
}

// Ganchos para os testes (relógio, espera e sorteio controlados).
export interface ExtrasServicoIa {
  agoraMs?: () => number;
  dormir?: (ms: number) => Promise<void>;
  aleatorio?: () => number;
}

export interface StatusIa {
  provedor: string;
  simulavel: boolean; // true quando o provedor é o simulado (aparecem os botões de simular queda)
  circuito: SituacaoCircuito;
  fila: { aguardando: number };
  simulacao?: { quedaRestanteSegundos: number };
}

export interface ServicoIa {
  provider: AiProvider;
  breaker: CircuitBreaker;
  fila: FilaClassificacao;
  // Classifica um ticket (usado logo depois de criá-lo, em segundo plano).
  classificar(ticket: Ticket): Promise<void>;
  // Verifica a mensagem ANTES de protocolar. Uma única chamada (sem retentativas): se falhar,
  // o ticket é salvo e o fluxo assíncrono normal assume, para não perder a mensagem.
  verificar(mensagem: string): Promise<ResultadoClassificacao>;
  status(): Promise<StatusIa>;
}

export function criarServicoIa(
  repo: TicketRepository,
  provider: AiProvider,
  cfg: ConfigServicoIa,
  extras: ExtrasServicoIa = {},
): ServicoIa {
  const agoraMs = extras.agoraMs ?? Date.now;

  const breaker = new CircuitBreaker({
    limiteFalhas: cfg.cbLimiteFalhas,
    esperaMs: cfg.cbEsperaMs,
    agoraMs,
    aoMudarEstado: (de, para) => console.warn(`Circuit breaker da IA: ${de} -> ${para}`),
  });

  const contexto: ContextoClassificacao = {
    timeoutMs: cfg.timeoutMs,
    maxRetentativas: cfg.maxRetentativas,
    retentativasRede: cfg.retentativasRede,
    esperaBaseMs: cfg.esperaBaseMs,
    breaker,
    dormir: extras.dormir,
    aleatorio: extras.aleatorio,
    agora: () => new Date(agoraMs()),
    fila: {
      esperaBaseMs: cfg.filaEsperaBaseMs,
      esperaMaxMs: cfg.filaEsperaMaxMs,
      maxTentativas: cfg.filaMaxTentativas,
      idadeMaxMs: cfg.filaIdadeMaxMs,
    },
  };

  // Evita processar o mesmo ticket duas vezes ao mesmo tempo (por exemplo, a fila e o fluxo normal).
  // Vale para UMA instância do backend; com várias instâncias seria preciso travar no banco.
  const emProcessamento = new Set<number>();
  const classificar = async (ticket: Ticket): Promise<void> => {
    if (emProcessamento.has(ticket.id)) return;
    emProcessamento.add(ticket.id);
    try {
      await classificarTicket(repo, provider, ticket, contexto);
    } finally {
      emProcessamento.delete(ticket.id);
    }
  };

  const fila = new FilaClassificacao(repo, classificar, breaker, {
    intervaloMs: cfg.filaIntervaloMs,
    recuperarRecebidoAposMs: cfg.recuperarRecebidoAposMs,
    agora: () => new Date(agoraMs()),
  });

  return {
    provider,
    breaker,
    fila,
    classificar,
    // Chamada única e rápida para decidir se a mensagem deve virar protocolo.
    // Resposta inválida ou IA indisponível não bloqueiam o cliente: o ticket é salvo e processado depois.
    verificar: (mensagem: string) =>
      classificarMensagem(provider, mensagem, { ...contexto, maxRetentativas: 0, retentativasRede: 0 }),
    async status() {
      const status: StatusIa = {
        provedor: provider.nome,
        simulavel: provider instanceof MockProvider,
        circuito: breaker.situacao(),
        fila: { aguardando: await repo.contarAguardandoIa() },
      };
      if (provider instanceof MockProvider) {
        status.simulacao = { quedaRestanteSegundos: Math.ceil(provider.quedaRestanteMs / 1000) };
      }
      return status;
    },
  };
}
