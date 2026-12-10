import type { Classificacao } from "./ai.schema";

// Texto enviado ao cliente quando a IA não consegue entender o problema.
// É FIXO de propósito: este é o único texto que sai sem revisão humana, então não pode depender do que a IA escreveu.
export const MENSAGEM_NAO_ENTENDI =
  "Desculpe, não consegui entender o seu problema. Pode descrevê-lo novamente, com mais detalhes? " +
  "Conte o que aconteceu, quando aconteceu e em qual serviço ou pedido.";

export const ASSUNTO_NAO_ENTENDI = "Mensagem não compreendida";

// Resultado padronizado de uma mensagem que a IA não entendeu. Os demais campos que a IA mandou são ignorados.
export function classificacaoNaoEntendida(): Classificacao {
  return {
    entendeu: false,
    categoria: "outros",
    prioridade: "baixa",
    assunto: ASSUNTO_NAO_ENTENDI,
    respostaSugerida: MENSAGEM_NAO_ENTENDI,
  };
}
