import request from "supertest";
import { beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../app";
import { InMemoryTicketRepository } from "../tickets/ticket.repository";

let repo: InMemoryTicketRepository;
let app: ReturnType<typeof createApp>;

const RESPOSTA_ORIGINAL = "Olá! Recebemos sua mensagem e vamos verificar.";

beforeEach(() => {
  repo = new InMemoryTicketRepository();
  app = createApp(repo);
});

async function comSugestao(mensagem = "teste", respostaSugerida = RESPOSTA_ORIGINAL) {
  const ticket = await repo.criar({ mensagem });
  await repo.aplicarClassificacao(
    ticket.id,
    { categoria: "suporte_tecnico", prioridade: "media", assunto: "Solicitação de ajuda", respostaSugerida },
    1,
  );
  return repo.buscarPorId(ticket.id).then((atual) => atual!);
}

function revisar(id: number, corpo: unknown) {
  return request(app).post(`/tickets/${id}/revisao`).send(corpo as Record<string, unknown>);
}

describe("revisão humana da resposta sugerida", () => {
  it("funcionário pode selecionar ou alterar a categoria sem apagar a resposta", async () => {
    const ticket = await comSugestao();
    const res = await request(app).post(`/tickets/${ticket.id}/categoria`).send({ categoria: "entrega" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      categoria: "entrega",
      respostaSugerida: RESPOSTA_ORIGINAL,
      status: "aguardando_revisao",
      revisaoAcao: null,
      sugestaoAlterada: false,
    });
  });

  it("categoria pode ser escolhida em ticket ainda sem categoria ou classificação manual", async () => {
    const semCategoria = await repo.criar({ mensagem: "ainda não classificado" });
    const manual = await repo.criar({ mensagem: "resposta inválida" });
    await repo.enviarParaClassificacaoManual(manual.id, { erro: "json_invalido", respostaBruta: "x", tentativas: 3 });

    const a = await request(app).post(`/tickets/${semCategoria.id}/categoria`).send({ categoria: "outros" });
    const b = await request(app).post(`/tickets/${manual.id}/categoria`).send({ categoria: "comercial" });

    expect(a.body).toMatchObject({ categoria: "outros" });
    expect(b.body).toMatchObject({ categoria: "comercial", status: "classificacao_manual" });
  });

  it("categoria pode ser alterada após revisão sem afetar sugestão ou resposta final", async () => {
    const ticket = await comSugestao();
    await revisar(ticket.id, { acao: "editar", respostaFinal: "Resposta final" });

    const res = await request(app).post(`/tickets/${ticket.id}/categoria`).send({ categoria: "financeiro" });
    expect(res.body).toMatchObject({
      categoria: "financeiro",
      respostaSugerida: RESPOSTA_ORIGINAL,
      respostaFinal: "Resposta final",
      revisaoAcao: "editado",
      status: "respondido",
    });
  });

  it("rejeita categoria inventada", async () => {
    const ticket = await comSugestao();
    const res = await request(app).post(`/tickets/${ticket.id}/categoria`).send({ categoria: "rh" });
    expect(res.status).toBe(400);
    expect(res.body.erro).toBe("dados_invalidos");
  });

  it("alterar categoria em ticket inexistente retorna 404", async () => {
    const res = await request(app).post("/tickets/999/categoria").send({ categoria: "entrega" });
    expect(res.status).toBe(404);
  });

  it("métrica inicial é zero", async () => {
    const res = await request(app).get("/revisao/metricas");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sugestoesRevisadas: 0,
      sugestoesAlteradas: 0,
      sugestoesAprovadasSemAlteracao: 0,
      sugestoesEditadas: 0,
      sugestoesEditadasComMudanca: 0,
      sugestoesDescartadas: 0,
      percentualAlteradas: 0,
      percentualEditadas: 0,
      percentualDescartadas: 0,
    });
  });

  it("aprovar usa a resposta sugerida, marca respondido e conta como não alterada", async () => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, { acao: "aprovar" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "respondido",
      respostaSugerida: RESPOSTA_ORIGINAL,
      respostaFinal: RESPOSTA_ORIGINAL,
      revisaoAcao: "aprovado",
      sugestaoAlterada: false,
      erroIa: null,
    });
    expect(res.body.revisadoEm).toBeTruthy();
    expect(Number.isNaN(Date.parse(res.body.revisadoEm))).toBe(false);
  });

  it("editar salva resposta final, preserva sugestão original e detecta mudança", async () => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, { acao: "editar", respostaFinal: "  Resposta revisada pelo funcionário.  " });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "respondido",
      respostaSugerida: RESPOSTA_ORIGINAL,
      respostaFinal: "Resposta revisada pelo funcionário.",
      revisaoAcao: "editado",
      sugestaoAlterada: true,
      erroIa: null,
    });
  });

  it("editar sem mudança no texto não conta como sugestão alterada", async () => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, { acao: "editar", respostaFinal: RESPOSTA_ORIGINAL });

    expect(res.body).toMatchObject({ revisaoAcao: "editado", respostaFinal: RESPOSTA_ORIGINAL, sugestaoAlterada: false });
  });

  it("descartar rejeita sugestão, preserva original, não inventa resposta final e encaminha para classificação manual", async () => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, { acao: "descartar" });

    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      status: "classificacao_manual",
      respostaSugerida: RESPOSTA_ORIGINAL,
      respostaFinal: null,
      revisaoAcao: "descartado",
      sugestaoAlterada: true,
      erroIa: "sugestao_descartada",
    });
  });

  it.each([
    [{ acao: "editar", respostaFinal: "" }, "respostaFinal"],
    [{ acao: "editar", respostaFinal: "   " }, "respostaFinal"],
    [{ acao: "editar", respostaFinal: "a".repeat(1501) }, "respostaFinal"],
    [{ acao: "editar" }, "respostaFinal"],
    [{ acao: "editar", respostaFinal: 123 }, "respostaFinal"],
    [{ acao: "inventar" }, "acao"],
    [{}, "acao"],
  ])("rejeita revisão inválida %j", async (corpo, _campo) => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, corpo);
    expect(res.status).toBe(400);
    expect(res.body.erro).toBe("dados_invalidos");
  });

  it("campos extra inofensivos não impedem aprovar, pois Zod mantém apenas o contrato", async () => {
    const ticket = await comSugestao();
    const res = await revisar(ticket.id, { acao: "aprovar", observacao: "não usada" });
    expect(res.status).toBe(200);
  });

  it("não revisa ticket sem status aguardando_revisao nem sobrescreve revisão anterior", async () => {
    const ticket = await comSugestao();
    await revisar(ticket.id, { acao: "aprovar" });

    const segunda = await revisar(ticket.id, { acao: "descartar" });
    expect(segunda.status).toBe(409);
    expect(segunda.body.erro).toBe("revisao_nao_disponivel");

    const atual = await repo.buscarPorId(ticket.id);
    expect(atual).toMatchObject({ revisaoAcao: "aprovado", status: "respondido" });
  });

  it("ticket em aguardando_revisao sem resposta sugerida retorna 409", async () => {
    const ticket = await repo.criar({ mensagem: "sem resposta" });
    await repo.atualizarStatus(ticket.id, "aguardando_revisao");
    const res = await revisar(ticket.id, { acao: "aprovar" });
    expect(res.status).toBe(409);
    expect(res.body.erro).toBe("resposta_sugerida_ausente");
  });

  it("ticket inexistente retorna 404", async () => {
    const res = await revisar(999, { acao: "aprovar" });
    expect(res.status).toBe(404);
    expect(res.body.erro).toBe("ticket_nao_encontrado");
  });

  it.each(["abc", "0", "-1", "1.5"])("id inválido %s retorna 400", async (id) => {
    const res = await request(app).post(`/tickets/${id}/revisao`).send({ acao: "aprovar" });
    expect(res.status).toBe(400);
    expect(res.body.erro).toBe("id_invalido");
  });

  it("métrica conta alteradas, editadas, descartadas, aprovadas sem alteração e percentuais", async () => {
    const aprovado = await comSugestao("aprovado");
    await revisar(aprovado.id, { acao: "aprovar" });

    const editado = await comSugestao("editado");
    await revisar(editado.id, { acao: "editar", respostaFinal: "Resposta alterada" });

    const editadoSemMudanca = await comSugestao("editado sem mudança");
    await revisar(editadoSemMudanca.id, { acao: "editar", respostaFinal: RESPOSTA_ORIGINAL });

    const descartado = await comSugestao("descartado");
    await revisar(descartado.id, { acao: "descartar" });

    await comSugestao("ainda pendente");

    const res = await request(app).get("/revisao/metricas");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      sugestoesRevisadas: 4,
      sugestoesAlteradas: 2,
      sugestoesAprovadasSemAlteracao: 1,
      sugestoesEditadas: 2,
      sugestoesEditadasComMudanca: 1,
      sugestoesDescartadas: 1,
      percentualAlteradas: 50,
      percentualEditadas: 50,
      percentualDescartadas: 25,
    });
  });
});
