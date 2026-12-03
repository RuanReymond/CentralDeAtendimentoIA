// Circuit breaker: proteção contra insistir numa IA que está fora do ar.
//
//   FECHADO ──(N falhas de comunicação seguidas)──▶ ABERTO ──(passou o tempo de espera)──▶ MEIO ABERTO
//      ▲                                              ▲                                          │
//      │                                              └────────(a chamada de teste falhou)───────┤
//      └─────────────────────────(a chamada de teste deu certo)──────────────────────────────────┘
//
// - FECHADO: tudo normal, as chamadas passam.
// - ABERTO: nenhuma chamada é feita (falha na hora, sem esperar timeout). Os tickets vão para a fila.
// - MEIO ABERTO: deixa passar UMA chamada de teste. Se der certo, volta ao normal; se falhar, reabre.
//
// Só falhas de COMUNICAÇÃO contam (timeout, API fora do ar). Uma resposta com conteúdo inválido
// prova que a IA está no ar, então conta como sucesso para o circuito.
export type EstadoCircuito = "fechado" | "aberto" | "meio_aberto";

export interface OpcoesCircuito {
  limiteFalhas: number; // falhas seguidas que abrem o circuito
  esperaMs: number; // quanto tempo fica aberto antes de testar de novo
  agoraMs?: () => number; // relógio injetável para os testes
  aoMudarEstado?: (de: EstadoCircuito, para: EstadoCircuito) => void;
}

export interface SituacaoCircuito {
  estado: EstadoCircuito;
  falhasSeguidas: number;
  reabreEmSegundos: number | null; // só quando está aberto
}

export class CircuitBreaker {
  private falhasSeguidas = 0;
  private abertoEm: number | null = null;
  private testeEmAndamento = false;
  private readonly agora: () => number;

  constructor(private readonly opcoes: OpcoesCircuito) {
    this.agora = opcoes.agoraMs ?? Date.now;
  }

  get estado(): EstadoCircuito {
    if (this.abertoEm === null) return "fechado";
    return this.agora() - this.abertoEm >= this.opcoes.esperaMs ? "meio_aberto" : "aberto";
  }

  // Leitura "ao vivo" do estado (o resultado pode mudar entre uma chamada e outra).
  estaAberto(): boolean {
    return this.estado === "aberto";
  }

  // Chame ANTES de cada chamada à IA. Se devolver true, é obrigatório registrar o resultado depois
  // (registrarSucesso ou registrarFalha), senão a chamada de teste do estado "meio aberto" fica pendurada.
  permitir(): boolean {
    const estado = this.estado;
    if (estado === "fechado") return true;
    if (estado === "aberto") return false;
    if (this.testeEmAndamento) return false; // só uma chamada de teste por vez
    this.testeEmAndamento = true;
    return true;
  }

  registrarSucesso(): void {
    const antes = this.estado;
    if (antes === "aberto") return; // resposta atrasada de uma chamada anterior à abertura: ignora
    this.falhasSeguidas = 0;
    this.testeEmAndamento = false;
    if (this.abertoEm !== null) {
      this.abertoEm = null;
      this.opcoes.aoMudarEstado?.(antes, "fechado");
    }
  }

  registrarFalha(): void {
    const antes = this.estado;
    this.testeEmAndamento = false;
    if (antes === "meio_aberto") {
      this.abertoEm = this.agora(); // a chamada de teste falhou: abre de novo
      this.opcoes.aoMudarEstado?.(antes, "aberto");
      return;
    }
    if (antes === "aberto") return;
    this.falhasSeguidas++;
    if (this.falhasSeguidas >= this.opcoes.limiteFalhas) {
      this.abertoEm = this.agora();
      this.opcoes.aoMudarEstado?.("fechado", "aberto");
    }
  }

  // Quando o circuito passa a aceitar uma chamada de teste (em ms desde 1970); null se está fechado.
  reabreEm(): number | null {
    return this.abertoEm === null ? null : this.abertoEm + this.opcoes.esperaMs;
  }

  situacao(): SituacaoCircuito {
    const reabre = this.reabreEm();
    const restanteMs = reabre === null ? 0 : reabre - this.agora();
    return {
      estado: this.estado,
      falhasSeguidas: this.falhasSeguidas,
      reabreEmSegundos: this.estado === "aberto" ? Math.max(0, Math.ceil(restanteMs / 1000)) : null,
    };
  }
}
