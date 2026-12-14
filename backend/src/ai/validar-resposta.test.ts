import { describe, expect, it } from "vitest";
import { MENSAGEM_NAO_ENTENDI } from "./nao-entendi";
import { analisarResposta, extrairJson, normalizarValores } from "./validar-resposta";

const objeto = {
  categoria: "financeiro",
  prioridade: "alta",
  assunto: "Cobrança duplicada",
  respostaSugerida: "Olá! Vamos verificar.",
};
const json = JSON.stringify(objeto);

describe("extrairJson (limpeza do texto)", () => {
  it("não mexe num JSON limpo", () => {
    expect(extrairJson(json)).toBe(json);
  });

  it("remove bloco markdown com e sem a palavra json", () => {
    expect(extrairJson("```json\n" + json + "\n```")).toBe(json);
    expect(extrairJson("```\n" + json + "\n```")).toBe(json);
  });

  it("remove texto antes e depois do JSON", () => {
    expect(extrairJson(`Claro! Aqui está:\n${json}\nEspero ter ajudado!`)).toBe(json);
  });

  it("remove texto em volta de um bloco markdown", () => {
    expect(extrairJson("Segue:\n```json\n" + json + "\n```\nQualquer dúvida, avise.")).toBe(json);
  });

  it("ignora chaves que aparecem dentro de textos", () => {
    const comChaves = JSON.stringify({ ...objeto, respostaSugerida: 'Use {nome} e "aspas" e } solta' });
    expect(extrairJson(`Resposta: ${comChaves} fim`)).toBe(comChaves);
  });

  it("ignora o caractere invisível (BOM) no começo", () => {
    expect(extrairJson("\uFEFF" + json)).toBe(json);
  });

  it("resposta cortada continua inválida (não 'inventa' o fim)", () => {
    const cortado = json.slice(0, 40);
    expect(extrairJson(cortado)).toBe(cortado);
    expect(() => JSON.parse(extrairJson(cortado))).toThrow();
  });

  it("devolve o texto como está quando não há objeto", () => {
    expect(extrairJson("não sei classificar isso")).toBe("não sei classificar isso");
  });
});

describe("normalizarValores", () => {
  it("padroniza maiúsculas, acentos e espaços de categoria e prioridade", () => {
    expect(normalizarValores({ ...objeto, categoria: "Suporte Técnico", prioridade: "MÉDIA " })).toMatchObject({
      categoria: "suporte_tecnico",
      prioridade: "media",
    });
  });

  it("não altera assunto nem resposta e ignora o que não é objeto", () => {
    expect(normalizarValores({ ...objeto, assunto: "Texto COM Maiúsculas" })).toMatchObject({ assunto: "Texto COM Maiúsculas" });
    expect(normalizarValores("texto")).toBe("texto");
    expect(normalizarValores([1, 2])).toEqual([1, 2]);
  });
});

describe("analisarResposta", () => {
  it("aceita JSON limpo, sem marcar como recuperado", () => {
    expect(analisarResposta(json)).toMatchObject({ ok: true, recuperada: false });
  });

  it("recupera markdown, texto extra e valores mal formatados", () => {
    for (const bruto of [
      "```json\n" + json + "\n```",
      `Claro! Aqui está:\n${json}`,
      JSON.stringify({ ...objeto, categoria: "FINANCEIRO", prioridade: "Alta" }),
    ]) {
      expect(analisarResposta(bruto)).toMatchObject({ ok: true, recuperada: true, classificacao: { categoria: "financeiro", prioridade: "alta" } });
    }
  });

  it("recusa JSON quebrado e explica o erro", () => {
    const r = analisarResposta(json.slice(0, 50));
    expect(r).toMatchObject({ ok: false, motivo: "json_invalido" });
    if (!r.ok) expect(r.detalhe).toContain("não é um JSON válido");
  });

  it("recusa texto vazio e texto sem JSON", () => {
    expect(analisarResposta("")).toMatchObject({ ok: false, motivo: "json_invalido" });
    expect(analisarResposta("Não sei")).toMatchObject({ ok: false, motivo: "json_invalido" });
  });

  it("recusa valores que não existem, citando o campo", () => {
    const categoria = analisarResposta(JSON.stringify({ ...objeto, categoria: "rh" }));
    expect(categoria).toMatchObject({ ok: false, motivo: "contrato_invalido" });
    if (!categoria.ok) expect(categoria.detalhe).toContain("categoria");

    const prioridade = analisarResposta(JSON.stringify({ ...objeto, prioridade: "Crítica" }));
    expect(prioridade).toMatchObject({ ok: false, motivo: "contrato_invalido" });
  });

  it("recusa campo ausente e JSON que não é um objeto", () => {
    const { respostaSugerida: _omitido, ...semResposta } = objeto;
    const ausente = analisarResposta(JSON.stringify(semResposta));
    expect(ausente).toMatchObject({ ok: false, motivo: "contrato_invalido" });
    if (!ausente.ok) expect(ausente.detalhe).toContain("respostaSugerida");

    expect(analisarResposta("[1, 2]")).toMatchObject({ ok: false, motivo: "contrato_invalido" });
    expect(analisarResposta("42")).toMatchObject({ ok: false, motivo: "contrato_invalido" });
  });
});

describe("analisarResposta: a IA avisa que não entendeu a mensagem", () => {
  const completa = { categoria: "financeiro", prioridade: "alta", assunto: "Cobrança", respostaSugerida: "Vamos verificar." };

  it("entendeu false vira o resultado padrão com o texto fixo, ignorando o resto", () => {
    const r = analisarResposta(JSON.stringify({ ...completa, entendeu: false, respostaSugerida: "Texto que a IA inventou" }));
    expect(r).toMatchObject({ ok: true, classificacao: { entendeu: false, categoria: "outros", prioridade: "baixa", assunto: "Mensagem não compreendida" } });
    if (r.ok) expect(r.classificacao.respostaSugerida).toBe(MENSAGEM_NAO_ENTENDI);
  });

  it("entendeu false vale mesmo com os outros campos faltando ou inválidos", () => {
    expect(analisarResposta(JSON.stringify({ entendeu: false }))).toMatchObject({ ok: true, classificacao: { entendeu: false } });
    expect(analisarResposta(JSON.stringify({ entendeu: false, categoria: "rh", prioridade: "Crítica" }))).toMatchObject({ ok: true });
  });

  it("entendeu false também é aceito dentro de markdown e com texto em volta", () => {
    const r = analisarResposta('Claro!\n```json\n{"entendeu": false}\n```');
    expect(r).toMatchObject({ ok: true, recuperada: true, classificacao: { entendeu: false } });
  });

  it("entendeu true (ou ausente) segue o fluxo normal", () => {
    expect(analisarResposta(JSON.stringify({ ...completa, entendeu: true }))).toMatchObject({ ok: true, classificacao: { entendeu: true, categoria: "financeiro" } });
    expect(analisarResposta(JSON.stringify(completa))).toMatchObject({ ok: true, classificacao: { entendeu: true } });
  });

  it("entendeu com tipo errado é resposta inválida (a IA será corrigida e chamada de novo)", () => {
    expect(analisarResposta(JSON.stringify({ ...completa, entendeu: "false" }))).toMatchObject({ ok: false, motivo: "contrato_invalido" });
  });
});
