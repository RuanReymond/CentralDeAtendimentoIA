import { describe, expect, it } from "vitest";
import { ErroProvedor, type AiProvider, type OpcoesChamada } from "./ai.provider";
import { CircuitBreaker } from "./circuit-breaker";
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

// ---------------------------------------------------------------------------------------------
// Etapa 7: IA que não responde (timeout / API fora do ar): espera crescente e circuit breaker
// ---------------------------------------------------------------------------------------------

type Resposta = string | Error;

// Provedor que segue um roteiro: devolve texto ou lança o erro, na ordem. Repete o último item.
function roteiro(respostas: Resposta[]) {
  const chamadas: { mensagem: string; opcoes: OpcoesChamada }[] = [];
  const provider: AiProvider = {
    nome: "roteiro",
    classificar: async (mensagem, o = {}) => {
      chamadas.push({ mensagem, opcoes: o });
      const item = respostas[Math.min(chamadas.length - 1, respostas.length - 1)];
      if (item instanceof Error) throw item;
      return item;
    },
  };
  return { provider, chamadas };
}

const fora = () => new ErroProvedor("Serviço de IA indisponível (503).", 503);

// Espera "de mentira": registra os tempos pedidos sem esperar de verdade.
function dormirFalso() {
  const esperas: number[] = [];
  return { esperas, dormir: async (ms: number) => void esperas.push(ms) };
}

const rede = (extra: Record<string, unknown> = {}) => {
  const { esperas, dormir } = dormirFalso();
  return { esperas, opcoes: { timeoutMs: 1000, maxRetentativas: 2, retentativasRede: 3, esperaBaseMs: 500, aleatorio: () => 1, dormir, ...extra } };
};

describe("classificarMensagem: IA sem resposta, com espera crescente", () => {
  it("IA que falha duas vezes e volta: tenta de novo, esperando 500 ms e depois 1000 ms", async () => {
    const { provider, chamadas } = roteiro([fora(), fora(), valida]);
    const { opcoes, esperas } = rede();

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: true, tentativas: 3 });
    expect(esperas).toEqual([500, 1000]);
    expect(chamadas.map((c) => c.opcoes.tentativa)).toEqual([1, 2, 3]);
  });

  it("sem retentativas de rede, a falha de comunicação é devolvida na hora", async () => {
    const { provider, chamadas } = roteiro([fora()]);
    const { opcoes, esperas } = rede({ retentativasRede: 0 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "provedor_indisponivel", tentativas: 1, respostaBruta: null });
    expect(chamadas).toHaveLength(1);
    expect(esperas).toEqual([]);
  });

  it("IA fora do ar por muito tempo: gasta as retentativas e devolve provedor_indisponivel", async () => {
    const { provider, chamadas } = roteiro([fora()]);
    const { opcoes, esperas } = rede({ retentativasRede: 3 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "provedor_indisponivel", tentativas: 4 });
    expect(chamadas).toHaveLength(4);
    expect(esperas).toEqual([500, 1000, 2000]);
  });

  it("respeita o teto da espera", async () => {
    const { provider } = roteiro([fora()]);
    const { opcoes, esperas } = rede({ retentativasRede: 4, esperaMaxMs: 800 });

    await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(esperas).toEqual([500, 800, 800, 800]);
  });

  it("timeout também é retentado: a 1ª chamada trava, a 2ª responde", async () => {
    let chamada = 0;
    const provider: AiProvider = {
      nome: "trava-uma-vez",
      classificar: () => (++chamada === 1 ? new Promise<string>(() => {}) : Promise.resolve(valida)),
    };
    const { opcoes, esperas } = rede({ timeoutMs: 60 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: true, tentativas: 2 });
    expect(esperas).toEqual([500]);
  });

  it("timeout persistente devolve 'timeout' depois das retentativas", async () => {
    const travado: AiProvider = { nome: "travado", classificar: () => new Promise<string>(() => {}) };
    const { opcoes } = rede({ timeoutMs: 40, retentativasRede: 1 });

    const r = await classificarMensagem(travado, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "timeout", tentativas: 2 });
  });

  it("os dois tipos de retentativa são independentes: 503, resposta torta, resposta certa", async () => {
    const { provider, chamadas } = roteiro([fora(), "json torto", valida]);
    const { opcoes } = rede({ retentativasRede: 1, maxRetentativas: 1 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: true, tentativas: 3 });
    expect(chamadas[1].opcoes.correcao).toBeUndefined(); // depois do 503 não há o que corrigir
    expect(chamadas[2].opcoes.correcao?.respostaAnterior).toBe("json torto");
  });

  it("a correção pedida continua valendo depois de uma falha de comunicação", async () => {
    const { provider, chamadas } = roteiro(["json torto", fora(), valida]);
    const { opcoes } = rede({ retentativasRede: 1, maxRetentativas: 1 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: true, tentativas: 3 });
    expect(chamadas[2].opcoes.correcao?.respostaAnterior).toBe("json torto");
  });
});

describe("classificarMensagem: circuit breaker", () => {
  it("circuito aberto: nem chama a IA e devolve 'circuito_aberto' sem esperar", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 1, esperaMs: 60_000 });
    breaker.permitir();
    breaker.registrarFalha();
    const { provider, chamadas } = roteiro([valida]);
    const { opcoes, esperas } = rede({ breaker });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "circuito_aberto", tentativas: 0 });
    expect(chamadas).toHaveLength(0);
    expect(esperas).toEqual([]);
  });

  it("falhas seguidas abrem o circuito no meio das retentativas, que param na hora", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 2, esperaMs: 60_000 });
    const { provider, chamadas } = roteiro([fora()]);
    const { opcoes, esperas } = rede({ breaker, retentativasRede: 5 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "circuito_aberto", tentativas: 2 });
    expect(chamadas).toHaveLength(2); // a 3ª tentativa foi barrada pelo circuito
    expect(esperas).toHaveLength(2);
    expect(breaker.estado).toBe("aberto");
  });

  it("resposta inválida prova que a IA está no ar: não conta como falha do circuito", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 2, esperaMs: 60_000 });
    const { provider, chamadas } = roteiro(["lixo"]);
    const { opcoes } = rede({ breaker, maxRetentativas: 5 });

    const r = await classificarMensagem(provider, MENSAGEM, opcoes);
    expect(r).toMatchObject({ ok: false, motivo: "json_invalido", tentativas: 6 });
    expect(chamadas).toHaveLength(6);
    expect(breaker.estado).toBe("fechado");
    expect(breaker.situacao().falhasSeguidas).toBe(0);
  });

  it("uma resposta boa zera a contagem de falhas do circuito", async () => {
    const breaker = new CircuitBreaker({ limiteFalhas: 3, esperaMs: 60_000 });
    const { opcoes } = rede({ breaker, retentativasRede: 0 });

    await classificarMensagem(roteiro([fora()]).provider, MENSAGEM, opcoes);
    await classificarMensagem(roteiro([fora()]).provider, MENSAGEM, opcoes);
    expect(breaker.situacao().falhasSeguidas).toBe(2);

    await classificarMensagem(roteiro([valida]).provider, MENSAGEM, opcoes);
    expect(breaker.situacao().falhasSeguidas).toBe(0);
  });
});