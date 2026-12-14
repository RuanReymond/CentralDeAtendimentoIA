// Listas oficiais usadas em todo o projeto: contrato da IA (Zod), tipos e testes.
// Se mudar uma delas, ajuste também o banco (tabela departamentos / CHECKs) com uma nova migração.
export const CATEGORIAS = ["financeiro", "suporte_tecnico", "comercial", "entrega", "outros"] as const;
export const PRIORIDADES = ["urgente", "alta", "media", "baixa"] as const;
export const STATUS_TICKET = [
  "recebido",
  "aguardando_ia",
  "aguardando_revisao",
  "classificacao_manual",
  "aguardando_cliente", // a IA não entendeu a mensagem e pediu ao cliente que descreva o problema de novo
  "respondido",
] as const;
export const REVISAO_ACOES = ["aprovado", "editado", "descartado"] as const;

export type Categoria = (typeof CATEGORIAS)[number];
export type Prioridade = (typeof PRIORIDADES)[number];
export type StatusTicket = (typeof STATUS_TICKET)[number];
export type RevisaoAcao = (typeof REVISAO_ACOES)[number];

// Categoria, prioridade, assunto e resposta sugerida ficam nulos até a IA entrar (etapas 5 e 6).
export interface Ticket {
  id: number;
  mensagem: string;
  categoria: Categoria | null;
  prioridade: Prioridade | null;
  assunto: string | null;
  respostaSugerida: string | null; // sugestão original da IA; nunca é sobrescrita pela revisão
  respostaFinal: string | null; // resposta aprovada ou editada por um funcionário
  revisaoAcao: RevisaoAcao | null;
  revisadoEm: string | null; // ISO 8601
  sugestaoAlterada: boolean; // sugestão editada com mudança ou descartada
  status: StatusTicket;
  criadoEm: string; // ISO 8601
  tentativasIa: number; // quantas vezes a IA foi chamada para este ticket
  erroIa: string | null; // por que a classificação automática falhou
  respostaBrutaIa: string | null; // última resposta recebida da IA (só guardada quando falha)
  tentativasFila: number; // quantas vezes o ticket voltou para a fila por causa da IA indisponível
  proximaTentativaEm: string | null; // quando a fila pode tentar de novo (só em "aguardando_ia")
}

export interface NovoTicket {
  mensagem: string;
  // Hash do token que dá ao cliente acesso ao próprio ticket (ver token-cliente.ts). Nunca faz parte do Ticket devolvido pela API.
  tokenClienteHash?: string;
}

// O que o cliente pode ver do próprio ticket: só se já há resposta e qual é. Nada de categoria, sugestão da IA ou dados internos.
export interface AcompanhamentoCliente {
  id: number;
  status: StatusTicket;
  resposta: string | null;
}

// Dados que a IA preenche no ticket depois de classificar a mensagem.
export interface DadosClassificacao {
  categoria: Categoria;
  prioridade: Prioridade;
  assunto: string;
  respostaSugerida: string;
}

// O que se guarda quando a IA não consegue classificar e o ticket vai para classificação manual.
// "tentativas" = chamadas feitas à IA nesta rodada; o banco soma ao total do ticket.
export interface FalhaClassificacao {
  erro: string;
  respostaBruta: string | null;
  tentativas: number;
}

// A IA não entendeu a mensagem: o ticket espera o cliente descrever o problema de novo.
// "resposta" é o texto padrão enviado ao cliente (fica em respostaFinal); "tentativas" = chamadas feitas à IA nesta rodada.
export interface PedidoEsclarecimento {
  assunto: string;
  resposta: string;
  tentativas: number;
}

// Revisão humana de uma resposta sugerida pela IA.
export interface RegistrarRevisao {
  respostaFinal: string | null;
  revisaoAcao: RevisaoAcao;
  revisadoEm: Date;
  sugestaoAlterada: boolean;
  status: "respondido" | "classificacao_manual";
  erroIa: string | null;
}

// O que se guarda quando a IA está indisponível e o ticket espera na fila.
export interface AgendamentoFila {
  erro: string;
  chamadas: number; // chamadas feitas à IA nesta rodada (soma ao total do ticket)
  tentativasFila: number; // total de vezes que o ticket já voltou para a fila
  proximaTentativaEm: Date;
}