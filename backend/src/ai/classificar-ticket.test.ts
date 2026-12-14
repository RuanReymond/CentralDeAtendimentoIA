import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ErroProvedor, type AiProvider } from "./ai.provider";
import { CircuitBreaker } from "./circuit-breaker";
import { classificarTicket, type ContextoClassificacao } from "./classificar-ticket";
import { calcularEspera } from "./espera";
import { InMemoryTicketRepository } from "../tickets/ticket.repository";
import { MENSAGEM_NAO_ENTENDI } from "./nao-entendi";

const T0 = Date.now();
let deslocamentoMs = 0; // avança o "relógio" do teste
const agora = () => new Date(T0 + deslocamentoMs);

let repo: InMemoryTicketRepository;

const valida = JSON.stringify({
  categoria: "financeiro",
  prioridade: "urgente",
  assunto: "Cobrança duplicada",
  respostaSugerida: "Vamos verificar.",
});

const provedor = (resposta: string | Error): AiProvider => ({
  nome: "teste",
  classificar: async () => {
    if (resposta instanceof Error) throw resposta;
    return resposta;
  },
});

const contexto = (extra: Partial<ContextoClassificacao> = {}): ContextoClassificacao => ({
  timeoutMs: 200,
  maxRetentativas: 2,
  retentativasRede: 1,
  esperaBaseMs: 10,
  dormir: async () => {},
  aleatorio: () => 1, // sem sorteio: as esperas ficam previsíveis
  agora,
  fila: { esperaBaseMs: 1000, esperaMaxMs: 8000, maxTentativas: 5, idadeMaxMs: 600_000 },
  ...extra,
});

const novoTicket = async (mensagem = "Fui cobrado duas vezes no cartão") => repo.criar({ mensagem });
const fora = () => new ErroProvedor("Serviço de IA indisponível (503).", 503);

beforeEach(() => {
  deslocamentoMs = 0;
  repo = new InMemoryTicketRepository();
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

describe("classificarTicket: os três desfechos", () => {
  it("1. deu certo: ticket classificado", async () => {
    const ticket = await novoTicket();
    await classificarTicket(repo, provedor(valida), ticket, contexto());
    expect(await repo.buscarPorId(ticket.id)).toMatchObject({ status: "aguardando_revisao", categoria: "financeiro", tentativasIa: 1 });
  });

  it("2. IA respondeu mal e não houve jeito: classificação manual (não vai para a fila)", async () => {
    const ticket = await novoTicket();
    await classificarTicket(repo, provedor("lixo"), ticket, contexto());
    expect(await repo.buscarPorId(ticket.id)).toMatchObject({
      status: "classificacao_manual",
      tentativasIa: 3,
      tentativasFila: 0,
      respostaBrutaIa: "lixo",
    });
  });

  it("3. IA fora do ar: o ticket vai para a fila com a hora da próxima tentativa", async () => {
    const ticket = await novoTicket();
    await classificarTicket(repo, provedor(fora()), ticket, contexto());

    const salvo = await repo.buscarPorId(ticket.id);
    expect(salvo).toMatchObject({
      status: "aguardando_ia",
      categoria: null,
      mensagem: ticket.mensagem, // a mensagem do cliente não se perde
      tentativasIa: 2, // 1 chamada + 1 retentativa imediata
      tentativasFila: 1,
    });
    expect(salvo?.erroIa).toContain("provedor_indisponivel");
    expect(salvo?.proximaTentativaEm).toBe(new Date(T0 + calcularEspera(0, 1000, 8000, () => 1)).toISOString());
  });
});

describe("classificarTicket: a espera do ticket na fila", () => {
  it("cada falha na fila espera o dobro da anterior (1s, 2s, 4s...)", async () => {
    const ticket = await novoTicket();
    const esperasEmMs: number[] = [];
    for (let vez = 1; vez <= 3; vez++) {
      const atual = (await repo.buscarPorId(ticket.id))!;
      await classificarTicket(repo, provedor(fora()), atual, contexto());
      const salvo = (await repo.buscarPorId(ticket.id))!;
      expect(salvo.tentativasFila).toBe(vez);
      esperasEmMs.push(new Date(salvo.proximaTentativaEm!).getTime() - T0);
    }
    expect(esperasEmMs).toEqual([1000, 2000, 4000]);
  });

  it("circuito aberto: a IA nem é chamada e o ticket espera até o circuito reabrir", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 1, esperaMs: 30_000, agoraMs: () => T0 + deslocamentoMs });
    breaker.permitir();
    breaker.registrarFalha();

    const ticket = await novoTicket();
    await classificarTicket(repo, provedor(valida), ticket, contexto({ breaker }));

    const salvo = (await repo.buscarPorId(ticket.id))!;
    expect(salvo).toMatchObject({ status: "aguardando_ia", tentativasIa: 0, tentativasFila: 1 }); // 0 chamadas à IA, 1 entrada na fila
    expect(salvo.erroIa).toContain("circuito_aberto");
    expect(salvo.proximaTentativaEm).toBe(new Date(breaker.reabreEm()!).toISOString());
  });

  it("quando a IA volta, o ticket da fila é classificado e o estado de espera é limpo", async () => {
    const ticket = await novoTicket();
    await classificarTicket(repo, provedor(fora()), ticket, contexto());

    deslocamentoMs = 5000;
    const naFila = (await repo.buscarPorId(ticket.id))!;
    await classificarTicket(repo, provedor(valida), naFila, contexto());

    expect(await repo.buscarPorId(ticket.id)).toMatchObject({
      status: "aguardando_revisao",
      categoria: "financeiro",
      erroIa: null,
      proximaTentativaEm: null,
      tentativasIa: 3, // 2 da primeira rodada + 1 desta
      tentativasFila: 1, // histórico: já passou uma vez pela fila
    });
  });
});

describe("classificarTicket: quando desistir de esperar a IA", () => {
  it("depois de muitas falhas na fila, um humano assume", async () => {
    const ticket = await novoTicket();
    await repo.enviarParaFila(ticket.id, { erro: "timeout: x", chamadas: 1, tentativasFila: 5, proximaTentativaEm: agora() });
    const naFila = (await repo.buscarPorId(ticket.id))!;

    await classificarTicket(repo, provedor(fora()), naFila, contexto()); // 6ª falha, o limite é 5

    const salvo = (await repo.buscarPorId(ticket.id))!;
    expect(salvo.status).toBe("classificacao_manual");
    expect(salvo.erroIa).toContain("5 tentativas na fila");
    expect(salvo.proximaTentativaEm).toBeNull();
  });

  it("se o ticket espera tempo demais, um humano assume, mesmo sem gastar tentativas", async () => {
    const ticket = await novoTicket();
    deslocamentoMs = 11 * 60_000; // 11 minutos depois; o limite é 10

    await classificarTicket(repo, provedor(fora()), ticket, contexto());

    const salvo = (await repo.buscarPorId(ticket.id))!;
    expect(salvo.status).toBe("classificacao_manual");
    expect(salvo.erroIa).toContain("mais de 10 min");
  });

  it("com o circuito aberto, o limite de tempo também vale", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 1, esperaMs: 30_000, agoraMs: () => T0 + deslocamentoMs });
    breaker.permitir();
    breaker.registrarFalha();
    const ticket = await novoTicket();
    deslocamentoMs = 11 * 60_000;
    // o circuito já teria passado para "meio aberto" com o tempo; fecha de novo para forçar o caso
    breaker.permitir();
    breaker.registrarFalha();

    await classificarTicket(repo, provedor(valida), ticket, contexto({ breaker }));
    expect((await repo.buscarPorId(ticket.id))?.status).toBe("classificacao_manual");
  });
});

describe("classificarTicket: a IA não entendeu a mensagem", () => {
  it("o ticket espera o cliente e já carrega o pedido padrão para ele descrever o problema de novo", async () => {
    const ticket = await novoTicket("asdfgh");
    await classificarTicket(repo, provedor(JSON.stringify({ entendeu: false })), ticket, contexto());
    expect(await repo.buscarPorId(ticket.id)).toMatchObject({
      status: "aguardando_cliente",
      categoria: null,
      prioridade: null,
      assunto: "Mensagem não compreendida",
      respostaSugerida: null,
      respostaFinal: MENSAGEM_NAO_ENTENDI,
      revisaoAcao: null,
      tentativasIa: 1,
      erroIa: null,
    });
  });

  it("usa o texto padrão e não o que a IA escreveu, e não gasta retentativa", async () => {
    const chamadas = vi.fn(async () => JSON.stringify({ entendeu: false, categoria: "rh", respostaSugerida: "Texto livre da IA" }));
    const ticket = await novoTicket("???");
    await classificarTicket(repo, { nome: "teste", classificar: chamadas }, ticket, contexto());
    expect(chamadas).toHaveBeenCalledTimes(1);
    expect((await repo.buscarPorId(ticket.id))?.respostaFinal).toBe(MENSAGEM_NAO_ENTENDI);
  });

  it("não entra nas métricas de revisão nem pode ser aprovado como sugestão", async () => {
    const ticket = await novoTicket("oi");
    await classificarTicket(repo, provedor(JSON.stringify({ entendeu: false })), ticket, contexto());
    const salvo = await repo.buscarPorId(ticket.id);
    expect(salvo?.revisaoAcao).toBeNull();
    expect(await repo.registrarRevisao(ticket.id, { respostaFinal: "x", revisaoAcao: "aprovado", revisadoEm: new Date(), sugestaoAlterada: false, status: "respondido", erroIa: null })).toBeUndefined();
  });

  it("entendeu true continua indo para revisão humana", async () => {
    const ticket = await novoTicket();
    await classificarTicket(repo, provedor(JSON.stringify({ ...JSON.parse(valida), entendeu: true })), ticket, contexto());
    expect(await repo.buscarPorId(ticket.id)).toMatchObject({ status: "aguardando_revisao", categoria: "financeiro" });
  });
});
