import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createApp } from "../app";
import { InMemoryTicketRepository } from "../tickets/ticket.repository";
import type { Ticket } from "../tickets/ticket.types";
import type { AiProvider } from "./ai.provider";
import { MockProvider } from "./mock.provider";
import { criarServicoIa, type ConfigServicoIa, type ServicoIa } from "./servico-ia";

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms));

const CFG: ConfigServicoIa = {
  timeoutMs: 100,
  maxRetentativas: 2,
  retentativasRede: 0,
  esperaBaseMs: 1,
  cbLimiteFalhas: 2,
  cbEsperaMs: 120,
  filaIntervaloMs: 15,
  filaEsperaBaseMs: 15,
  filaEsperaMaxMs: 30,
  filaMaxTentativas: 5,
  filaIdadeMaxMs: 60_000,
  recuperarRecebidoAposMs: 60_000,
};

let repo: InMemoryTicketRepository;
let mock: MockProvider;
let servico: ServicoIa;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  repo = new InMemoryTicketRepository();
  mock = new MockProvider({ latenciaMs: 0 });
  servico = criarServicoIa(repo, mock, CFG);
  app = createApp(repo, servico);
});
afterEach(() => {
  servico.fila.parar();
  vi.restoreAllMocks();
});

async function ate(condicao: () => Promise<boolean>, limiteMs = 3000) {
  const inicio = Date.now();
  while (Date.now() - inicio < limiteMs) {
    if (await condicao()) return;
    await esperar(15);
  }
  throw new Error("a condição não foi atendida a tempo");
}
const pegar = async (id: number) => (await request(app).get(`/tickets/${id}`)).body as Ticket;

describe("GET /ia/status", () => {
  it("mostra o provedor, o circuito e a fila", async () => {
    const res = await request(app).get("/ia/status");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      provedor: "mock",
      simulavel: true,
      circuito: { estado: "fechado", falhasSeguidas: 0, reabreEmSegundos: null },
      fila: { aguardando: 0 },
      simulacao: { quedaRestanteSegundos: 0 },
    });
  });

  it("não existe quando o app roda sem serviço de IA", async () => {
    const semIa = createApp(new InMemoryTicketRepository());
    expect((await request(semIa).get("/ia/status")).status).toBe(404);
  });
});

describe("simulação de queda da IA", () => {
  it("POST /ia/simulacao/queda derruba a IA por um tempo e DELETE restaura", async () => {
    const queda = await request(app).post("/ia/simulacao/queda").send({ segundos: 30 });
    expect(queda.status).toBe(202);
    expect(queda.body.simulacao.quedaRestanteSegundos).toBeGreaterThan(25);

    const restaurada = await request(app).delete("/ia/simulacao/queda");
    expect(restaurada.status).toBe(200);
    expect(restaurada.body.simulacao.quedaRestanteSegundos).toBe(0);
  });

  it.each([
    [{}, "campo ausente"],
    [{ segundos: 0 }, "zero"],
    [{ segundos: 601 }, "acima do máximo"],
    [{ segundos: 1.5 }, "não inteiro"],
    [{ segundos: "30" }, "texto"],
    [{ segundos: 10, tipo: "explodir" }, "tipo desconhecido"],
  ])("recusa pedido inválido (%j: %s)", async (corpo) => {
    const res = await request(app).post("/ia/simulacao/queda").send(corpo);
    expect(res.status).toBe(400);
    expect(res.body.erro).toBe("dados_invalidos");
  });

  it("com um provedor de verdade (não simulado) essas rotas não existem", async () => {
    const real: AiProvider = { nome: "gemini", classificar: async () => "{}" };
    const appReal = createApp(repo, criarServicoIa(repo, real, CFG));

    const status = await request(appReal).get("/ia/status");
    expect(status.body).toMatchObject({ provedor: "gemini", simulavel: false });
    expect(status.body.simulacao).toBeUndefined();
    expect((await request(appReal).post("/ia/simulacao/queda").send({ segundos: 10 })).status).toBe(404);
    expect((await request(appReal).delete("/ia/simulacao/queda")).status).toBe(404);
  });
});

describe("a história completa: a IA cai, os tickets esperam, a IA volta", () => {
  it("o cliente é atendido na hora, o ticket espera na fila e é classificado quando a IA volta", async () => {
    await request(app).post("/ia/simulacao/queda").send({ segundos: 60 });

    // Três clientes escrevem enquanto a IA está fora do ar: todos recebem resposta imediata (201).
    const criados: Ticket[] = [];
    for (const mensagem of ["Fui cobrado duas vezes no cartão", "Meu pedido atrasou", "Dúvida sobre o plano"]) {
      const res = await request(app).post("/tickets").send({ mensagem });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe("recebido");
      criados.push(res.body);
    }

    // Nenhuma mensagem se perdeu: todos esperam a IA na fila.
    await ate(async () => (await request(app).get("/ia/status")).body.fila.aguardando === 3);
    const aguardando = await Promise.all(criados.map((t) => pegar(t.id)));
    expect(aguardando.map((t) => t.status)).toEqual(Array(3).fill("aguardando_ia"));
    expect(aguardando.every((t) => t.mensagem && t.proximaTentativaEm && t.erroIa)).toBe(true);

    // Os dois primeiros erros abriram o circuito; o painel enxerga isso.
    const durante = (await request(app).get("/ia/status")).body;
    expect(durante.circuito.estado).toBe("aberto");

    // A IA volta; a fila (rodando em segundo plano) processa os tickets sozinha.
    await request(app).delete("/ia/simulacao/queda");
    servico.fila.iniciar();
    await ate(async () => (await request(app).get("/ia/status")).body.fila.aguardando === 0, 5000);

    const depois = await Promise.all(criados.map((t) => pegar(t.id)));
    expect(depois.map((t) => t.status)).toEqual(Array(3).fill("aguardando_revisao"));
    expect(depois.map((t) => t.categoria)).toEqual(["financeiro", "entrega", "comercial"]);
    expect((await request(app).get("/ia/status")).body.circuito.estado).toBe("fechado");
  });

  it("queda do tipo 'timeout' também é tratada", async () => {
    await request(app).post("/ia/simulacao/queda").send({ segundos: 60, tipo: "timeout" });
    const res = await request(app).post("/tickets").send({ mensagem: "Meu pedido atrasou" });

    await ate(async () => (await pegar(res.body.id)).status === "aguardando_ia");
    expect((await pegar(res.body.id)).erroIa).toContain("timeout");
  });
});
