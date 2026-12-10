import request from "supertest";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MockProvider } from "../ai/mock.provider";
import { criarServicoIa } from "../ai/servico-ia";
import { createApp } from "../app";
import { InMemoryTicketRepository } from "./ticket.repository";
import type { Ticket } from "./ticket.types";

let app: ReturnType<typeof createApp>;
let repo: InMemoryTicketRepository;

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  repo = new InMemoryTicketRepository();
  const servico = criarServicoIa(repo, new MockProvider({ latenciaMs: 30 }), {
    timeoutMs: 150,
    maxRetentativas: 2,
    retentativasRede: 0, // a IA fora do ar tem os próprios testes (ia.test.ts e fila-classificacao.test.ts)
    esperaBaseMs: 1,
    cbLimiteFalhas: 1000,
    cbEsperaMs: 1000,
    filaIntervaloMs: 20,
    filaEsperaBaseMs: 10,
    filaEsperaMaxMs: 40,
    filaMaxTentativas: 5,
    filaIdadeMaxMs: 60_000,
    recuperarRecebidoAposMs: 60_000,
  });
  app = createApp(repo, servico);
});

afterEach(() => vi.restoreAllMocks());

// A classificação roda em segundo plano: espera o ticket sair do status "recebido".
async function aguardarClassificacao(id: number): Promise<Ticket> {
  for (let i = 0; i < 80; i++) {
    const { body } = await request(app).get(`/tickets/${id}`);
    if (body.status !== "recebido") return body;
    await new Promise((r) => setTimeout(r, 25));
  }
  throw new Error("o ticket não saiu do status 'recebido'");
}

const enviar = async (mensagem: string) => (await request(app).post("/tickets").send({ mensagem })).body as Ticket;

describe("classificação automática dos tickets", () => {
  it("verifica antes: se entendeu, já responde com o ticket classificado e o protocolo", async () => {
    const res = await request(app).post("/tickets").send({ mensagem: "Fui cobrado duas vezes no cartão" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      id: expect.any(Number),
      status: "aguardando_revisao",
      categoria: "financeiro",
      prioridade: "urgente",
      tentativasIa: 1,
      erroIa: null,
      respostaBrutaIa: null,
    });
    expect(res.body.respostaSugerida).toBeTruthy();
  });

  it("se a IA não entende, não protocola e não cria ticket", async () => {
    const res = await request(app).post("/tickets").send({ mensagem: "oi" });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      protocolado: false,
      entendeu: false,
      mensagem: expect.stringContaining("não consegui entender"),
    });
    expect(await repo.listar()).toEqual([]);
  });

  it.each(["markdown", "texto_extra", "valores_formatados"])(
    "resposta com defeito de formato '%s' é consertada pela limpeza, sem nova chamada",
    async (modo) => {
      const ticket = await aguardarClassificacao((await enviar(`Meu pedido atrasou [falha:${modo}]`)).id);
      expect(ticket).toMatchObject({ status: "aguardando_revisao", categoria: "entrega", tentativasIa: 1 });
    },
  );
});

describe("resposta inválida da IA", () => {
  it("IA que erra uma vez e acerta na retentativa: classificado, com 2 tentativas registradas", async () => {
    const ticket = await aguardarClassificacao((await enviar("Meu pedido atrasou [falha:json_quebrado:1]")).id);
    expect(ticket).toMatchObject({ status: "aguardando_revisao", categoria: "entrega", tentativasIa: 2, erroIa: null });
  });

  it.each([
    ["json_quebrado", "json_invalido"],
    ["campo_faltando", "contrato_invalido"],
    ["categoria_inventada", "contrato_invalido"],
    ["prioridade_invalida", "contrato_invalido"],
    ["resposta_vazia", "json_invalido"],
  ])("falha persistente '%s': 3 chamadas, classificação manual, motivo e resposta bruta guardados", async (modo, motivo) => {
    const mensagem = `Meu pedido atrasou [falha:${modo}]`;
    const ticket = await aguardarClassificacao((await enviar(mensagem)).id);

    expect(ticket).toMatchObject({ status: "classificacao_manual", categoria: null, prioridade: null, tentativasIa: 3, mensagem });
    expect(ticket.erroIa).toContain(motivo);
    if (modo === "resposta_vazia") expect(ticket.respostaBrutaIa).toBe("");
    else expect(ticket.respostaBrutaIa).toBeTruthy();
  });

  it("campo faltando: o motivo guardado cita o campo", async () => {
    const ticket = await aguardarClassificacao((await enviar("Teste [falha:campo_faltando]")).id);
    expect(ticket.erroIa).toContain("respostaSugerida");
  });
});

describe("IA que não responde: o ticket espera na fila (detalhes em ia.test.ts)", () => {
  it.each(["timeout", "indisponivel"])("'%s': uma única chamada, o ticket vai para a fila 'aguardando_ia'", async (modo) => {
    const ticket = await aguardarClassificacao((await enviar(`Meu pedido atrasou [falha:${modo}]`)).id);
    expect(ticket).toMatchObject({ status: "aguardando_ia", tentativasIa: 1, tentativasFila: 1, respostaBrutaIa: null });
    expect(ticket.erroIa).toContain(modo === "timeout" ? "timeout" : "provedor_indisponivel");
    expect(ticket.proximaTentativaEm).toBeTruthy();
  });

  it("uma falha não afeta os outros tickets", async () => {
    const ruim = await enviar("teste [falha:json_quebrado]");
    const bom = await enviar("Preciso da segunda via do boleto");

    expect((await aguardarClassificacao(ruim.id)).status).toBe("classificacao_manual");
    expect(await aguardarClassificacao(bom.id)).toMatchObject({ status: "aguardando_revisao", categoria: "financeiro" });
  });
});