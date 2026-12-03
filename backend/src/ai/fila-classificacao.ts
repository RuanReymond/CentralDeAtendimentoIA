import type { TicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";
import type { CircuitBreaker } from "./circuit-breaker";

export interface OpcoesFila {
  intervaloMs: number; // de quanto em quanto tempo a fila procura tickets prontos
  recuperarRecebidoAposMs: number; // tickets esquecidos em "recebido" há mais que isso são retomados
  lote?: number; // quantos tickets por ciclo
  agora?: () => Date; // relógio injetável para os testes
}

// Processa em segundo plano os tickets que esperam a IA:
//  - "aguardando_ia" cuja hora de tentar de novo chegou;
//  - "recebido" esquecidos (por exemplo, o servidor caiu ou o banco falhou no meio do processamento).
// Enquanto o circuit breaker está aberto, a fila não faz nada (não adianta bater numa IA fora do ar).
// Quando ele passa a aceitar uma chamada de teste, o primeiro ticket serve de teste; se der certo, os demais seguem.
export class FilaClassificacao {
  private timer: ReturnType<typeof setTimeout> | undefined;
  private parada = true;
  private emCiclo = false;

  constructor(
    private readonly repo: TicketRepository,
    private readonly processar: (ticket: Ticket) => Promise<void>,
    private readonly breaker: CircuitBreaker,
    private readonly opcoes: OpcoesFila,
  ) {}

  iniciar(): void {
    if (!this.parada) return;
    this.parada = false;
    this.agendar();
  }

  parar(): void {
    this.parada = true;
    clearTimeout(this.timer);
  }

  private agendar(): void {
    if (this.parada) return;
    this.timer = setTimeout(async () => {
      try {
        await this.executarCiclo();
      } catch (erro) {
        // Por exemplo, o banco fora do ar: registra e tenta de novo no próximo ciclo.
        console.error("Fila de classificação: erro no ciclo:", erro instanceof Error ? erro.message : erro);
      } finally {
        this.agendar();
      }
    }, this.opcoes.intervaloMs);
    this.timer.unref?.();
  }

  // Um ciclo da fila. Devolve quantos tickets foram processados. Público para os testes.
  async executarCiclo(): Promise<number> {
    if (this.emCiclo || this.breaker.estaAberto()) return 0;
    this.emCiclo = true;
    try {
      const agora = (this.opcoes.agora ?? (() => new Date()))();
      const recebidoAntesDe = new Date(agora.getTime() - this.opcoes.recuperarRecebidoAposMs);
      const prontos = await this.repo.listarParaProcessar(agora, recebidoAntesDe, this.opcoes.lote ?? 5);

      let processados = 0;
      for (const ticket of prontos) {
        if (this.breaker.estaAberto()) break; // o teste falhou: para por aqui
        try {
          await this.processar(ticket);
          processados++;
        } catch (erro) {
          console.error(`Fila de classificação: falha no ticket #${ticket.id}:`, erro instanceof Error ? erro.message : erro);
        }
      }
      return processados;
    } finally {
      this.emCiclo = false;
    }
  }
}
