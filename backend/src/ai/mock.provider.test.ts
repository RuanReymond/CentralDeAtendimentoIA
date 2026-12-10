import { describe, expect, it } from "vitest";
import { ErroProvedor } from "./ai.provider";
import { classificacaoSchema } from "./ai.schema";
import { classificarPorPalavras, mensagemCompreensivel, MockProvider, MODOS_MOCK } from "./mock.provider";

const mock = (modo: (typeof MODOS_MOCK)[number] = "normal") => new MockProvider({ modo, latenciaMs: 0 });
const MENSAGEM = "Fui cobrado duas vezes no cartão, preciso do estorno";

describe("classificarPorPalavras", () => {
  it("classifica por palavras-chave", () => {
    expect(classificarPorPalavras(MENSAGEM)).toMatchObject({ categoria: "financeiro", prioridade: "urgente" });
    expect(classificarPorPalavras("Meu pedido atrasou")).toMatchObject({ categoria: "entrega", prioridade: "alta" });
    expect(classificarPorPalavras("Dúvida sobre o plano")).toMatchObject({ categoria: "comercial", prioridade: "baixa" });
    expect(classificarPorPalavras("Vocês têm vaga de estágio?")).toMatchObject({ categoria: "outros", prioridade: "media" });
  });

  it("sempre gera um assunto que respeita o contrato", () => {
    expect(classificacaoSchema.safeParse(classificarPorPalavras("oi")).success).toBe(true);
    expect(classificacaoSchema.safeParse(classificarPorPalavras("a".repeat(500))).success).toBe(true);
  });
});

describe("MockProvider", () => {
  it("modo normal devolve um JSON que passa no contrato", async () => {
    const bruto = await mock().classificar(MENSAGEM);
    expect(classificacaoSchema.safeParse(JSON.parse(bruto)).success).toBe(true);
  });

  it("json_quebrado devolve um texto que não é JSON", async () => {
    const bruto = await mock("json_quebrado").classificar(MENSAGEM);
    expect(() => JSON.parse(bruto)).toThrow();
  });

  it.each(["campo_faltando", "categoria_inventada", "prioridade_invalida"] as const)(
    "%s devolve JSON válido que quebra o contrato",
    async (modo) => {
      const json = JSON.parse(await mock(modo).classificar(MENSAGEM));
      expect(classificacaoSchema.safeParse(json).success).toBe(false);
    },
  );

  it("resposta_vazia, markdown e texto_extra não são JSON puro", async () => {
    for (const modo of ["resposta_vazia", "markdown", "texto_extra"] as const) {
      const bruto = await mock(modo).classificar(MENSAGEM);
      expect(() => JSON.parse(bruto)).toThrow();
    }
  });

  it("indisponivel lança ErroProvedor 503", async () => {
    await expect(mock("indisponivel").classificar(MENSAGEM)).rejects.toMatchObject({
      name: "ErroProvedor",
      status: 503,
    });
    await expect(mock("indisponivel").classificar(MENSAGEM)).rejects.toBeInstanceOf(ErroProvedor);
  });

  it("timeout só termina quando a chamada é cancelada", async () => {
    const controle = new AbortController();
    const chamada = mock("timeout").classificar(MENSAGEM, { signal: controle.signal });
    setTimeout(() => controle.abort(), 30);
    await expect(chamada).rejects.toThrow("cancelada");
  });

  it("[falha:modo] na mensagem força o modo só naquela chamada e some do assunto", async () => {
    const provider = mock("normal");
    const quebrado = await provider.classificar(`${MENSAGEM} [falha:json_quebrado]`);
    expect(() => JSON.parse(quebrado)).toThrow();

    const normal = JSON.parse(await provider.classificar(`${MENSAGEM} [falha:campo_inexistente]`));
    expect(normal.assunto).toBe(MENSAGEM);
  });

  it("valores_formatados devolve JSON válido com os valores escritos de outro jeito", async () => {
    const json = JSON.parse(await mock("valores_formatados").classificar("Dúvida sobre o plano"));
    expect(json).toMatchObject({ categoria: "COMERCIAL", prioridade: "Baixa" });
    expect(classificacaoSchema.safeParse(json).success).toBe(false); // só passa depois da normalização
  });

  it("[falha:modo:N] erra nas N primeiras chamadas e acerta depois", async () => {
    const provider = mock("normal");
    const mensagem = `${MENSAGEM} [falha:campo_faltando:2]`;

    for (const tentativa of [1, 2]) {
      const json = JSON.parse(await provider.classificar(mensagem, { tentativa }));
      expect(classificacaoSchema.safeParse(json).success).toBe(false);
    }
    const certo = JSON.parse(await provider.classificar(mensagem, { tentativa: 3 }));
    expect(classificacaoSchema.safeParse(certo).success).toBe(true);
  });

  it("[falha:modo] sem número erra em todas as chamadas", async () => {
    const provider = mock("normal");
    const bruto = await provider.classificar(`${MENSAGEM} [falha:json_quebrado]`, { tentativa: 5 });
    expect(() => JSON.parse(bruto)).toThrow();
  });

  it("derrubar() faz TODAS as chamadas falharem por um tempo, mesmo com marcador na mensagem", async () => {
    const provider = mock("normal");
    provider.derrubar(60_000);

    await expect(provider.classificar(MENSAGEM)).rejects.toMatchObject({ name: "ErroProvedor", status: 503 });
    await expect(provider.classificar(`${MENSAGEM} [falha:markdown]`)).rejects.toBeInstanceOf(ErroProvedor);
    expect(provider.quedaRestanteMs).toBeGreaterThan(50_000);

    provider.restaurar();
    expect(provider.quedaRestanteMs).toBe(0);
    expect(JSON.parse(await provider.classificar(MENSAGEM)).categoria).toBe("financeiro");
  });

  it("a queda termina sozinha quando o tempo acaba", async () => {
    const provider = mock("normal");
    provider.derrubar(40);
    await expect(provider.classificar(MENSAGEM)).rejects.toBeInstanceOf(ErroProvedor);
    await new Promise((r) => setTimeout(r, 70));
    expect(JSON.parse(await provider.classificar(MENSAGEM)).categoria).toBe("financeiro");
  });

  it("queda do tipo 'timeout' deixa a chamada pendurada até ser cancelada", async () => {
    const provider = mock("normal");
    provider.derrubar(60_000, "timeout");
    const controle = new AbortController();
    const chamada = provider.classificar(MENSAGEM, { signal: controle.signal });
    setTimeout(() => controle.abort(), 30);
    await expect(chamada).rejects.toThrow("cancelada");
  });

  it("modo instavel: na maior parte responde bem, às vezes sorteia uma falha", async () => {
    const sorteios = [0.9, 0.1, 0]; // 1ª chamada: normal. 2ª: falha, e o 0 escolhe a primeira falha (json_quebrado)
    const provider = new MockProvider({ modo: "instavel", latenciaMs: 0, aleatorio: () => sorteios.shift() ?? 0.9 });

    expect(JSON.parse(await provider.classificar(MENSAGEM)).categoria).toBe("financeiro");
    const quebrado = await provider.classificar(MENSAGEM);
    expect(() => JSON.parse(quebrado)).toThrow();
  });
});

describe("IA simulada: mensagem que ela não entende", () => {
  it.each(["oi", "Bom dia", "asdfgh", "kkkkkkkk", "????", "123456", "Preciso de ajuda", "tenho um problema", "teste", "bla bla bla", "teste teste teste", "sim sim", "não não não"])(
    "'%s' não é compreendida",
    (mensagem) => expect(mensagemCompreensivel(mensagem)).toBe(false),
  );

  it.each([
    "Fui cobrado duas vezes no cartão",
    "Meu pedido atrasou",
    "Preciso da segunda via do boleto",
    "Vocês têm vaga de estágio?",
    "Gostaria de falar sobre uma parceria comercial",
    "Dúvida: como faço para trocar o e-mail?",
  ])("'%s' é compreendida", (mensagem) => expect(mensagemCompreensivel(mensagem)).toBe(true));

  it("devolve entendeu:false (e o texto padrão) para uma mensagem sem conteúdo", async () => {
    const dados = JSON.parse(await mock().classificar("asdfgh"));
    expect(dados).toMatchObject({ entendeu: false, categoria: "outros", prioridade: "baixa", assunto: "Mensagem não compreendida" });
    expect(classificacaoSchema.safeParse(dados).success).toBe(true);
  });

  it("o marcador [falha:nao_entendi] força o aviso mesmo numa mensagem clara", async () => {
    const dados = JSON.parse(await mock().classificar("Fui cobrado duas vezes [falha:nao_entendi]"));
    expect(dados.entendeu).toBe(false);
  });

  it("o modo nao_entendi vale para qualquer mensagem; o modo normal segue classificando as claras", async () => {
    expect(JSON.parse(await mock("nao_entendi").classificar(MENSAGEM)).entendeu).toBe(false);
    expect(JSON.parse(await mock().classificar(MENSAGEM))).toMatchObject({ categoria: "financeiro" });
  });
});