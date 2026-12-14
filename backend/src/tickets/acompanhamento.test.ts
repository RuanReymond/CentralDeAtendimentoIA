import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { config } from "../config";
import { InMemoryTicketRepository } from "./ticket.repository";
import { gerarTokenCliente } from "./token-cliente";

let repo: InMemoryTicketRepository;
let app: ReturnType<typeof createApp>;

beforeEach(() => {
  repo = new InMemoryTicketRepository();
  app = createApp(repo);
});

async function abrirTicket(mensagem = "Fui cobrado duas vezes") {
  const res = await request(app).post("/tickets").send({ mensagem });
  return { id: res.body.id as number, token: res.body.tokenCliente as string, corpo: res.body };
}

const acompanhar = (id: number | string, token?: string) => {
  const req = request(app).get(`/tickets/${id}/acompanhamento`);
  return token === undefined ? req : req.set("X-Token-Cliente", token);
};

async function classificar(id: number) {
  await repo.aplicarClassificacao(id, { categoria: "financeiro", prioridade: "alta", assunto: "Cobrança duplicada", respostaSugerida: "SUGESTÃO INTERNA DA IA" }, 1);
}

describe("POST /tickets entrega o token do cliente", () => {
  it("devolve o token uma única vez, com formato impossível de adivinhar", async () => {
    const { token, corpo } = await abrirTicket();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(corpo).toMatchObject({ id: 1, status: "recebido" });
  });

  it("cada ticket recebe um token diferente", async () => {
    const a = await abrirTicket("primeira");
    const b = await abrirTicket("segunda");
    expect(a.token).not.toBe(b.token);
  });

  it("o token e o hash nunca aparecem na lista nem no ticket consultados pela equipe", async () => {
    const { id, token } = await abrirTicket();
    const lista = JSON.stringify((await request(app).get("/tickets")).body);
    const unico = JSON.stringify((await request(app).get(`/tickets/${id}`)).body);
    for (const texto of [lista, unico]) {
      expect(texto).not.toContain(token);
      expect(texto).not.toMatch(/[0-9a-f]{64}/); // nem o hash SHA-256
      expect(texto).not.toMatch(/token/i);
    }
  });
});

describe("GET /tickets/:id/acompanhamento (acesso do cliente ao próprio ticket)", () => {
  it("sem token: 401", async () => {
    const { id } = await abrirTicket();
    const res = await acompanhar(id);
    expect(res.status).toBe(401);
    expect(res.body).toEqual({ erro: "token_obrigatorio" });
  });

  it("token errado, de outro ticket, malformado ou ticket inexistente: sempre o mesmo 404", async () => {
    const a = await abrirTicket("mensagem da Ana");
    const b = await abrirTicket("mensagem do Bruno");
    const respostas = await Promise.all([
      acompanhar(a.id, gerarTokenCliente()), // token válido no formato, mas de ninguém
      acompanhar(a.id, b.token), // token do ticket de outra pessoa
      acompanhar(b.id, a.token), // e o inverso
      acompanhar(a.id, "curto"), // formato inválido
      acompanhar(999, a.token), // ticket que não existe
    ]);
    for (const res of respostas) {
      expect(res.status).toBe(404);
      expect(res.body).toEqual({ erro: "ticket_nao_encontrado" });
    }
  });

  it("id inválido: 400", async () => {
    expect((await acompanhar("abc", gerarTokenCliente())).status).toBe(400);
    expect((await acompanhar(0, gerarTokenCliente())).status).toBe(400);
  });

  it("com o token certo, só devolve id, status e resposta (nada interno)", async () => {
    const { id, token } = await abrirTicket();
    const res = await acompanhar(id, token);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, status: "recebido", resposta: null });
    expect(res.headers["cache-control"]).toBe("no-store");
  });

  it("não vaza a sugestão da IA enquanto ela espera revisão humana", async () => {
    const { id, token } = await abrirTicket();
    await classificar(id);
    const res = await acompanhar(id, token);
    expect(res.body).toEqual({ id, status: "aguardando_revisao", resposta: null });
    expect(JSON.stringify(res.body)).not.toContain("SUGESTÃO INTERNA");
  });

  it("entrega a resposta aprovada ou editada pela equipe", async () => {
    const { id, token } = await abrirTicket();
    await classificar(id);
    await request(app).post(`/tickets/${id}/revisao`).send({ acao: "editar", respostaFinal: "Vamos estornar em 1 dia útil." });
    expect((await acompanhar(id, token)).body).toEqual({ id, status: "respondido", resposta: "Vamos estornar em 1 dia útil." });
  });

  it("sugestão descartada: o cliente continua sem resposta", async () => {
    const { id, token } = await abrirTicket();
    await classificar(id);
    await request(app).post(`/tickets/${id}/revisao`).send({ acao: "descartar" });
    expect((await acompanhar(id, token)).body).toEqual({ id, status: "classificacao_manual", resposta: null });
  });

  it("entrega o pedido automático quando a IA não entendeu a mensagem", async () => {
    const { id, token } = await abrirTicket("asdfgh");
    await repo.pedirEsclarecimento(id, { assunto: "Mensagem não compreendida", resposta: "Pode descrever novamente?", tentativas: 1 });
    expect((await acompanhar(id, token)).body).toEqual({ id, status: "aguardando_cliente", resposta: "Pode descrever novamente?" });
  });

  it("o token de um ticket não abre os tickets vizinhos, nem os antigos sem token", async () => {
    const antigo = await repo.criar({ mensagem: "criado sem token" });
    const novo = await abrirTicket();
    expect((await acompanhar(antigo.id, novo.token)).status).toBe(404);
    expect((await acompanhar(antigo.id, gerarTokenCliente())).status).toBe(404);
  });

  it("o navegador pode enviar o cabeçalho do token (CORS)", async () => {
    const res = await request(app)
      .options("/tickets/1/acompanhamento")
      .set("Origin", config.corsOrigins[0])
      .set("Access-Control-Request-Method", "GET")
      .set("Access-Control-Request-Headers", "x-token-cliente");
    expect(res.status).toBeLessThan(300);
    expect(res.headers["access-control-allow-headers"]?.toLowerCase()).toContain("x-token-cliente");
  });
});
