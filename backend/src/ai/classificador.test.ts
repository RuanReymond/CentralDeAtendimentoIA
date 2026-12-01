import { describe, expect, it } from "vitest";
import type { AiProvider, OpcoesChamada } from "./ai.provider";
import { classificarMensagem } from "./classificador";
import { MockProvider, type ModoMock } from "./mock.provider";

const MENSAGEM = "Fui cobrado duas vezes no cartão, preciso do estorno";
const com = (modo: ModoMock) => new MockProvider({ modo, latenciaMs: 0 });
const opcoes = (maxRetentativas = 2, timeoutMs = 1000) => ({ timeoutMs, maxRetentativas });

// Provedor que registra com que argumentos foi chamado e responde o que o teste mandar.
function provedorRoteirizado(respostas: string[]) {
  const chamadas: { mensagem: string; opcoes: OpcoesChamada }[] = [];
  const provider: AiProvider = {
    nome: "roteirizado",
    classificar: async (mensagem, o = {}) => {
      chamadas.push({ mensagem, opcoes: o });
      return respostas[Math.min(chamadas.length - 1, respostas.length - 1)];
    },
  };
  return { provider, chamadas };
}

const valida = JSON.stringify({
  categoria: "financeiro",
  prioridade: "urgente",
  assunto: "Cobrança duplicada",
  respostaSugerida: "Vamos verificar.",
});

describe("classificarMensagem: resposta boa", () => {
  it("classifica na primeira chamada", async () => {
    const r = await classificarMensagem(com("normal"), MENSAGEM, opcoes());
    expect(r).toMatchObject({ ok: true, tentativas: 1, recuperada: false, classificacao: { categoria: "financeiro", prioridade: "urgente" } });
  });

  it.each(["markdown", "texto_extra", "valores_formatados"] as const)(
    "%s é consertado pela limpeza, sem precisar de nova chamada",
    async (modo) => {
      const r = await classificarMensagem(com(modo), MENSAGEM, opcoes());
      expect(r).toMatchObject({ ok: true, tentativas: 1, recuperada: true, classificacao: { categoria: "financeiro" } });
    },
  );
});

describe("classificarMensagem: retentativas com o erro reenviado à IA", () => {
  it("resposta inválida persistente: tenta 3 vezes (1 + 2) e guarda a última resposta bruta", async () => {
    const r = await classificarMensagem(com("json_quebrado"), MENSAGEM, opcoes(2));
    expect(r).toMatchObject({ ok: false, motivo: "json_invalido", tentativas: 3 });
    if (!r.ok) expect(r.respostaBruta).toBeTruthy();
  });

  it("contrato inválido persistente: o detalhe cita o campo com problema", async () => {
    const r = await classificarMensagem(com("campo_faltando"), MENSAGEM, opcoes(2));
    expect(r).toMatchObject({ ok: false, motivo: "contrato_invalido", tentativas: 3 });
    if (!r.ok) expect(r.detalhe).toContain("respostaSugerida");
  });

  it("IA que erra uma vez e acerta na retentativa", async () => {
    const r = await classificarMensagem(com("json_quebrado"), `${MENSAGEM} [falha:json_quebrado:1]`, opcoes(2));
    expect(r).toMatchObject({ ok: true, tentativas: 2, recuperada: true });
  });

  it("IA que só acerta na terceira chamada ainda é aceita; com 1 retentativa, não", async () => {
    const mensagem = `${MENSAGEM} [falha:categoria_inventada:2]`;
    expect(await classificarMensagem(com("normal"), mensagem, opcoes(2))).toMatchObject({ ok: true, tentativas: 3 });
    expect(await classificarMensagem(com("normal"), mensagem, opcoes(1))).toMatchObject({ ok: false, motivo: "contrato_invalido", tentativas: 2 });
  });

  it("com maxRetentativas 0 faz uma única chamada", async () => {
    const { provider, chamadas } = provedorRoteirizado(["lixo"]);
    const r = await classificarMensagem(provider, MENSAGEM, opcoes(0));
    expect(r).toMatchObject({ ok: false, tentativas: 1 });
    expect(chamadas).toHaveLength(1);
  });

  it("a retentativa recebe a resposta anterior e o que estava errado; a primeira chamada não", async () => {
    const { provider, chamadas } = provedorRoteirizado(['{"categoria": "rh"}', valida]);
    const r = await classificarMensagem(provider, MENSAGEM, opcoes(2));

    expect(r).toMatchObject({ ok: true, tentativas: 2 });
    expect(chamadas).toHaveLength(2);
    expect(chamadas[0].opcoes).toMatchObject({ tentativa: 1, correcao: undefined });
    expect(chamadas[1].opcoes.tentativa).toBe(2);
    expect(chamadas[1].opcoes.correcao?.respostaAnterior).toBe('{"categoria": "rh"}');
    expect(chamadas[1].opcoes.correcao?.erro).toContain("categoria");
    expect(chamadas[1].mensagem).toBe(MENSAGEM);
  });

  it("a terceira chamada recebe o erro da segunda resposta, não o da primeira", async () => {
    const { provider, chamadas } = provedorRoteirizado(["primeira inválida", "segunda inválida", valida]);
    await classificarMensagem(provider, MENSAGEM, opcoes(2));
    expect(chamadas[2].opcoes.correcao?.respostaAnterior).toBe("segunda inválida");
  });
});

describe("classificarMensagem: falhas de comunicação (não são retentadas nesta etapa)", () => {
  it("IA que não responde vira timeout, numa única chamada", async () => {
    const inicio = Date.now();
    const r = await classificarMensagem(com("timeout"), MENSAGEM, opcoes(2, 80));
    expect(r).toMatchObject({ ok: false, motivo: "timeout", tentativas: 1, respostaBruta: null });
    expect(Date.now() - inicio).toBeLessThan(1000);
  });

  it("estoura o tempo mesmo se o provedor ignorar o cancelamento", async () => {
    const travado: AiProvider = { nome: "travado", classificar: () => new Promise<string>(() => {}) };
    const r = await classificarMensagem(travado, MENSAGEM, opcoes(2, 80));
    expect(r).toMatchObject({ ok: false, motivo: "timeout" });
  });

  it("API fora do ar vira provedor_indisponivel, numa única chamada", async () => {
    const r = await classificarMensagem(com("indisponivel"), MENSAGEM, opcoes(2));
    expect(r).toMatchObject({ ok: false, motivo: "provedor_indisponivel", tentativas: 1 });
  });

  it("timeout depois de uma resposta inválida guarda a resposta inválida", async () => {
    let chamada = 0;
    const provider: AiProvider = {
      nome: "meio-a-meio",
      classificar: (_m, o) => {
        chamada++;
        return chamada === 1 ? Promise.resolve("resposta torta") : new Promise<string>((_r, rej) => o?.signal?.addEventListener("abort", () => rej(new Error("cancelada"))));
      },
    };
    const r = await classificarMensagem(provider, MENSAGEM, opcoes(2, 60));
    expect(r).toMatchObject({ ok: false, motivo: "timeout", tentativas: 2, respostaBruta: "resposta torta" });
  });
});