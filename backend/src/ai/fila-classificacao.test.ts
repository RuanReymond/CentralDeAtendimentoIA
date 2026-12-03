import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AiProvider } from "./ai.provider";
import { MockProvider } from "./mock.provider";
import { criarServicoIa, type ConfigServicoIa } from "./servico-ia";
import { InMemoryTicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

// Tempos pequenos, para os testes rodarem rápido.
const CFG: ConfigServicoIa = {
  timeoutMs: 100,
  maxRetentativas: 2,
  retentativasRede: 0,
  esperaBaseMs: 1,
  cbLimiteFalhas: 2,
  cbEsperaMs: 150,
  filaIntervaloMs: 15,
  filaEsperaBaseMs: 20,
  filaEsperaMaxMs: 40,
  filaMaxTentativas: 5,
  filaIdadeMaxMs: 60_000,
  recuperarRecebidoAposMs: 60_000,
};

let repo: InMemoryTicketRepository;
let mock: MockProvider;
let chamadasIa: number;

// Provedor que conta quantas vezes a IA foi realmente chamada.
function contador(): AiProvider {
  return {
    nome: "contador",
    classificar: (mensagem, opcoes) => {
      chamadasIa++;
      return mock.classificar(mensagem, opcoes);
    },
  };
}

const montar = (cfg: Partial<ConfigServicoIa> = {}) => criarServicoIa(repo, contador(), { ...CFG, ...cfg });
const novoTicket = (mensagem = "Fui cobrado duas vezes no cartão") => repo.criar({ mensagem });
const status = async (t: Ticket) => (await repo.buscarPorId(t.id))!.status;

async function ate(condicao: () => Promise<boolean> | boolean, limiteMs = 2000) {
  const inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    if (await condicao()) return;
    await esperar(10);
  }
  throw new Error("a condição não foi atendida a tempo");
}

beforeEach(() => {
  repo = new InMemoryTicketRepository();
  mock = new MockProvider({ latenciaMs: 0 });
  chamadasIa = 0;
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("fila: a IA cai e volta", () => {
  it("tickets esperam na fila durante a queda e são classificados quando a IA volta", async () => {
    const servico = montar();
    mock.derrubar(60_000);

    const tickets = [await novoTicket(), await novoTicket("Meu pedido atrasou"), await novoTicket("Dúvida sobre o plano"), await novoTicket("Preciso do boleto")];
    for (const t of tickets) await servico.classificar(t);

    // As 2 primeiras chamadas falharam e abriram o circuito; as outras nem chamaram a IA.
    expect(await Promise.all(tickets.map(status))).toEqual(Array(4).fill("aguardando_ia"));
    expect(servico.breaker.estado).toBe("aberto");
    expect(chamadasIa).toBe(2);
    expect(await repo.contarAguardandoIa()).toBe(4);

    // Com o circuito aberto, a fila não bate numa IA fora do ar.
    expect(await servico.fila.executarCiclo()).toBe(0);
    expect(chamadasIa).toBe(2);

    // A IA volta. Quando o circuito aceita uma chamada de teste, a fila retoma os tickets.
    mock.restaurar();
    await ate(async () => {
      await servico.fila.executarCiclo();
      return (await repo.contarAguardandoIa()) === 0;
    });

    const finais = await Promise.all(tickets.map((t) => repo.buscarPorId(t.id)));
    expect(finais.map((t) => t!.status)).toEqual(Array(4).fill("aguardando_revisao"));
    expect(finais.every((t) => t!.categoria !== null && t!.erroIa === null && t!.proximaTentativaEm === null)).toBe(true);
    expect(servico.breaker.estado).toBe("fechado");
    expect(chamadasIa).toBe(6); // 2 que falharam + 4 classificações
  });

  it("se a IA continua fora no teste, o circuito reabre e só UMA chamada foi gasta", async () => {
    const servico = montar();
    mock.derrubar(60_000);
    for (const t of [await novoTicket(), await novoTicket(), await novoTicket()]) await servico.classificar(t);
    expect(servico.breaker.estado).toBe("aberto");
    expect(chamadasIa).toBe(2);

    await esperar(200); // passou o tempo: circuito "meio aberto"
    expect(servico.breaker.estado).toBe("meio_aberto");

    const processados = await servico.fila.executarCiclo();
    expect(processados).toBe(1); // o ticket de teste falhou e a fila parou
    expect(chamadasIa).toBe(3);
    expect(servico.breaker.estado).toBe("aberto");
    expect(await repo.contarAguardandoIa()).toBe(3);
  });

  it("o fluxo automático (iniciar) retoma os tickets sozinho quando a IA volta", async () => {
    const servico = montar();
    mock.derrubar(60_000);
    const tickets = [await novoTicket(), await novoTicket(), await novoTicket()];
    for (const t of tickets) await servico.classificar(t);

    servico.fila.iniciar();
    try {
      await esperar(80);
      expect(await repo.contarAguardandoIa()).toBe(3); // ainda fora do ar

      mock.restaurar();
      await ate(async () => (await repo.contarAguardandoIa()) === 0, 3000);
      expect(await Promise.all(tickets.map(status))).toEqual(Array(3).fill("aguardando_revisao"));
    } finally {
      servico.fila.parar();
    }
  });

  it("depois de muitas falhas, o ticket sai da fila e vai para classificação manual", async () => {
    const servico = montar({ cbLimiteFalhas: 1000, filaMaxTentativas: 2 }); // circuito nunca abre
    mock.derrubar(60_000);
    const ticket = await novoTicket();

    await servico.classificar(ticket);
    await ate(async () => {
      await servico.fila.executarCiclo();
      return (await status(ticket)) === "classificacao_manual";
    });

    const salvo = (await repo.buscarPorId(ticket.id))!;
    expect(salvo.erroIa).toContain("2 tentativas na fila");
    expect(salvo.tentativasIa).toBe(3); // 3 chamadas à IA no total
  });
});

describe("fila: tickets esquecidos e concorrência", () => {
  it("retoma tickets esquecidos em 'recebido' (o servidor caiu no meio)", async () => {
    const servico = montar({ recuperarRecebidoAposMs: 0 });
    const ticket = await novoTicket();

    expect(await servico.fila.executarCiclo()).toBe(1);
    expect(await repo.buscarPorId(ticket.id)).toMatchObject({ status: "aguardando_revisao", categoria: "financeiro" });
  });

  it("não mexe em ticket 'recebido' recente: o fluxo normal ainda pode estar processando", async () => {
    const servico = montar({ recuperarRecebidoAposMs: 60_000 });
    const ticket = await novoTicket();

    expect(await servico.fila.executarCiclo()).toBe(0);
    expect(await status(ticket)).toBe("recebido");
    expect(chamadasIa).toBe(0);
  });

  it("não processa o mesmo ticket duas vezes ao mesmo tempo", async () => {
    mock = new MockProvider({ latenciaMs: 80 });
    const servico = montar({ recuperarRecebidoAposMs: 0 });
    const ticket = await novoTicket();

    const emAndamento = servico.classificar(ticket); // fluxo normal, ainda esperando a IA
    await servico.fila.executarCiclo(); // a fila vê o ticket 'recebido', mas ele já está sendo processado
    await emAndamento;

    expect(chamadasIa).toBe(1);
    expect(await status(ticket)).toBe("aguardando_revisao");
  });

  it("parar() interrompe a fila", async () => {
    const servico = montar({ recuperarRecebidoAposMs: 0 });
    const primeiro = await novoTicket();

    servico.fila.iniciar();
    await ate(async () => (await status(primeiro)) === "aguardando_revisao");
    servico.fila.parar();

    const segundo = await novoTicket();
    await esperar(100);
    expect(await status(segundo)).toBe("recebido"); // ninguém o processou
  });

  it("um erro no ciclo (ex.: banco fora do ar) não derruba a fila", async () => {
    class RepoInstavel extends InMemoryTicketRepository {
      falhasRestantes = 2;
      override async listarParaProcessar(...args: Parameters<InMemoryTicketRepository["listarParaProcessar"]>) {
        if (this.falhasRestantes-- > 0) throw new Error("banco fora do ar");
        return super.listarParaProcessar(...args);
      }
    }
    repo = new RepoInstavel();
    const servico = montar({ recuperarRecebidoAposMs: 0 });
    const ticket = await novoTicket();

    servico.fila.iniciar();
    try {
      await ate(async () => (await status(ticket)) === "aguardando_revisao", 3000);
    } finally {
      servico.fila.parar();
    }
  });

  it("um ticket com problema não impede o processamento dos outros do mesmo ciclo", async () => {
    class RepoComDefeito extends InMemoryTicketRepository {
      override async aplicarClassificacao(...args: Parameters<InMemoryTicketRepository["aplicarClassificacao"]>) {
        if (args[0] === 1) throw new Error("falha ao gravar o ticket 1");
        return super.aplicarClassificacao(...args);
      }
    }
    repo = new RepoComDefeito();
    const servico = montar({ recuperarRecebidoAposMs: 0 });
    const ruim = await novoTicket();
    const bom = await novoTicket("Meu pedido atrasou");

    await servico.fila.executarCiclo();
    expect(await status(ruim)).toBe("recebido"); // a gravação falhou; será retomado depois
    expect(await status(bom)).toBe("aguardando_revisao");
  });
});
