// Quando a resposta anterior da IA foi inválida, o sistema devolve a ela o que veio e o que estava errado.
export interface Correcao {
  respostaAnterior: string;
  erro: string;
}

export interface OpcoesChamada {
  // Permite cancelar a chamada (usado quando estoura o tempo limite).
  signal?: AbortSignal;
  // Número da chamada para este ticket: 1 = primeira vez, 2 = primeira retentativa...
  tentativa?: number;
  // Presente nas retentativas: o provedor monta o pedido de correção a partir disto.
  correcao?: Correcao;
}

// Qualquer IA (simulada, Gemini...) implementa esta interface. O resto do sistema só conhece ela.
export interface AiProvider {
  readonly nome: string;
  // Devolve o TEXTO bruto da resposta da IA (que deveria ser um JSON), sem validar.
  // Quem valida é o classificador. Assim dá para simular e tratar respostas quebradas.
  classificar(mensagem: string, opcoes?: OpcoesChamada): Promise<string>;
}

// Erro de comunicação com o provedor (fora do ar, limite de uso, erro 5xx...).
export class ErroProvedor extends Error {
  constructor(
    mensagem: string,
    readonly status?: number,
  ) {
    super(mensagem);
    this.name = "ErroProvedor";
  }
}
