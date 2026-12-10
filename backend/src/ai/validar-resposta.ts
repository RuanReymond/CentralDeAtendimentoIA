import { classificacaoSchema, type Classificacao } from "./ai.schema";
import { classificacaoNaoEntendida } from "./nao-entendi";

export type AnaliseResposta =
  | { ok: true; classificacao: Classificacao; recuperada: boolean }
  | { ok: false; motivo: "json_invalido" | "contrato_invalido"; detalhe: string };

// 1) LIMPEZA: tira o que a IA costuma colocar em volta do JSON.
//    - blocos de código markdown (```json ... ```)
//    - texto antes e depois ("Claro! Aqui está: { ... } Espero ter ajudado")
//    Devolve o primeiro objeto { ... } com chaves equilibradas, respeitando as aspas
//    (uma "}" dentro de um texto não conta). Se as chaves não fecham, devolve o que houver.
export function extrairJson(bruto: string): string {
  let texto = bruto.replace(/^\uFEFF/, "").trim();

  const bloco = /```[a-zA-Z]*\s*([\s\S]*?)```/.exec(texto);
  if (bloco) texto = bloco[1].trim();

  const inicio = texto.indexOf("{");
  if (inicio === -1) return texto;

  let profundidade = 0;
  let dentroDeTexto = false;
  let escapado = false;
  for (let i = inicio; i < texto.length; i++) {
    const c = texto[i];
    if (dentroDeTexto) {
      if (escapado) escapado = false;
      else if (c === "\\") escapado = true;
      else if (c === '"') dentroDeTexto = false;
    } else if (c === '"') {
      dentroDeTexto = true;
    } else if (c === "{") {
      profundidade++;
    } else if (c === "}") {
      profundidade--;
      if (profundidade === 0) return texto.slice(inicio, i + 1);
    }
  }
  return texto.slice(inicio);
}

// 2) NORMALIZAÇÃO: "Média", "ALTA " e "Suporte Técnico" viram "media", "alta" e "suporte_tecnico".
//    Só mexe em categoria e prioridade, e só no formato (maiúsculas, acentos, espaços).
//    Valores que não existem ("rh", "crítica") continuam inválidos.
function padronizar(valor: unknown): unknown {
  if (typeof valor !== "string") return valor;
  return valor
    .trim()
    .toLowerCase()
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/[\s-]+/g, "_");
}

export function normalizarValores(dados: unknown): unknown {
  if (typeof dados !== "object" || dados === null || Array.isArray(dados)) return dados;
  const copia = { ...(dados as Record<string, unknown>) };
  if ("categoria" in copia) copia.categoria = padronizar(copia.categoria);
  if ("prioridade" in copia) copia.prioridade = padronizar(copia.prioridade);
  return copia;
}

// 3) VALIDAÇÃO: limpa, lê o JSON, normaliza e confere o contrato com o Zod.
//    O "detalhe" de uma falha é escrito para ser enviado de volta à IA na retentativa.
export function analisarResposta(bruto: string): AnaliseResposta {
  const limpo = extrairJson(bruto);

  let dados: unknown;
  try {
    dados = JSON.parse(limpo);
  } catch (erro) {
    return { ok: false, motivo: "json_invalido", detalhe: `a resposta não é um JSON válido (${(erro as Error).message})` };
  }

  // A IA avisou que não entendeu o problema: o resto do que ela mandou não importa, o sistema usa o resultado padrão.
  if (typeof dados === "object" && dados !== null && !Array.isArray(dados) && (dados as { entendeu?: unknown }).entendeu === false) {
    return { ok: true, classificacao: classificacaoNaoEntendida(), recuperada: limpo !== bruto.trim() };
  }

  const normalizado = normalizarValores(dados);
  const validacao = classificacaoSchema.safeParse(normalizado);
  if (!validacao.success) {
    const detalhe = validacao.error.issues.map((p) => `${p.path.join(".") || "raiz"}: ${p.message}`).join("; ");
    return { ok: false, motivo: "contrato_invalido", detalhe };
  }

  const recuperada = limpo !== bruto.trim() || JSON.stringify(normalizado) !== JSON.stringify(dados);
  return { ok: true, classificacao: validacao.data, recuperada };
}