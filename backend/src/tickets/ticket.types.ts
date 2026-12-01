// Listas oficiais usadas em todo o projeto: contrato da IA (Zod), tipos e testes.
// Se mudar uma delas, ajuste também o banco (tabela departamentos / CHECKs) com uma nova migração.
export const CATEGORIAS = ["financeiro", "suporte_tecnico", "comercial", "entrega", "outros"] as const;
export const PRIORIDADES = ["urgente", "alta", "media", "baixa"] as const;
export const STATUS_TICKET = [
  "recebido",
  "aguardando_ia",
  "aguardando_revisao",
  "classificacao_manual",
  "respondido",
] as const;

export type Categoria = (typeof CATEGORIAS)[number];
export type Prioridade = (typeof PRIORIDADES)[number];
export type StatusTicket = (typeof STATUS_TICKET)[number];

// Categoria, prioridade, assunto e resposta sugerida ficam nulos até a IA entrar (etapas 5 e 6).
export interface Ticket {
  id: number;
  mensagem: string;
  categoria: Categoria | null;
  prioridade: Prioridade | null;
  assunto: string | null;
  respostaSugerida: string | null;
  status: StatusTicket;
  criadoEm: string; // ISO 8601
  tentativasIa: number; // quantas vezes a IA foi chamada para este ticket
  erroIa: string | null; // por que a classificação automática falhou
  respostaBrutaIa: string | null; // última resposta recebida da IA (só guardada quando falha)
}

export interface NovoTicket {
  mensagem: string;
}

// Dados que a IA preenche no ticket depois de classificar a mensagem.
export interface DadosClassificacao {
  categoria: Categoria;
  prioridade: Prioridade;
  assunto: string;
  respostaSugerida: string;
}

// O que se guarda quando a IA não consegue classificar e o ticket vai para classificação manual.
export interface FalhaClassificacao {
  erro: string;
  respostaBruta: string | null;
  tentativas: number;
}