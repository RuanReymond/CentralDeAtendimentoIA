import type {
  AgendamentoFila,
  Categoria,
  DadosClassificacao,
  FalhaClassificacao,
  NovoTicket,
  PedidoEsclarecimento,
  RegistrarRevisao,
  StatusTicket,
  Ticket,
} from "./ticket.types";

// Interface única de acesso aos dados: existe uma versão em memória (testes e uso sem banco)
// e uma versão PostgreSQL (src/db/pg-ticket.repository.ts).
// "tentativas" e "chamadas" são sempre as feitas NESTA rodada; o repositório soma ao total do ticket.
export interface TicketRepository {
  criar(dados: NovoTicket): Promise<Ticket>;
  listar(): Promise<Ticket[]>;
  buscarPorId(id: number): Promise<Ticket | undefined>;
  // Só devolve o ticket se o hash do token do cliente for o gravado na criação (acesso do cliente ao próprio ticket).
  buscarPorToken(id: number, tokenHash: string): Promise<Ticket | undefined>;
  // Grava o resultado da IA e muda o status para "aguardando_revisao".
  aplicarClassificacao(id: number, dados: DadosClassificacao, tentativas: number): Promise<Ticket | undefined>;
  // A IA não conseguiu: o ticket vai para "classificacao_manual" com o motivo e a resposta bruta guardados.
  enviarParaClassificacaoManual(id: number, falha: FalhaClassificacao): Promise<Ticket | undefined>;
  // A IA não entendeu a mensagem: o ticket vira "aguardando_cliente" com o pedido de esclarecimento já como resposta.
  pedirEsclarecimento(id: number, pedido: PedidoEsclarecimento): Promise<Ticket | undefined>;
  // A IA está indisponível: o ticket vira "aguardando_ia" e espera na fila até "proximaTentativaEm".
  enviarParaFila(id: number, agendamento: AgendamentoFila): Promise<Ticket | undefined>;
  // Tickets que a fila deve processar agora: "aguardando_ia" com a hora de tentar já chegada, e tickets
  // esquecidos em "recebido" desde antes de "recebidoAntesDe" (o servidor caiu no meio do processamento).
  listarParaProcessar(agora: Date, recebidoAntesDe: Date, limite: number): Promise<Ticket[]>;
  contarAguardandoIa(): Promise<number>;
  atualizarStatus(id: number, status: StatusTicket): Promise<Ticket | undefined>;
  atualizarCategoria(id: number, categoria: Categoria): Promise<Ticket | undefined>;
  registrarRevisao(id: number, revisao: RegistrarRevisao): Promise<Ticket | undefined>;
}

// Versão em memória: os dados somem quando o servidor reinicia.
export class InMemoryTicketRepository implements TicketRepository {
  private tickets: Ticket[] = [];
  private tokens = new Map<number, string>(); // id do ticket -> hash do token do cliente
  private proximoId = 1;

  async criar(dados: NovoTicket): Promise<Ticket> {
    const ticket: Ticket = {
      id: this.proximoId++,
      mensagem: dados.mensagem,
      categoria: null,
      prioridade: null,
      assunto: null,
      respostaSugerida: null,
      respostaFinal: null,
      revisaoAcao: null,
      revisadoEm: null,
      sugestaoAlterada: false,
      status: "recebido",
      criadoEm: new Date().toISOString(),
      tentativasIa: 0,
      erroIa: null,
      respostaBrutaIa: null,
      tentativasFila: 0,
      proximaTentativaEm: null,
    };
    this.tickets.push(ticket);
    if (dados.tokenClienteHash) this.tokens.set(ticket.id, dados.tokenClienteHash);
    return { ...ticket };
  }

  async listar(): Promise<Ticket[]> {
    return [...this.tickets].reverse().map((ticket) => ({ ...ticket })); // mais recentes primeiro
  }

  async buscarPorId(id: number): Promise<Ticket | undefined> {
    const ticket = this.tickets.find((t) => t.id === id);
    return ticket ? { ...ticket } : undefined;
  }

  async buscarPorToken(id: number, tokenHash: string): Promise<Ticket | undefined> {
    const esperado = this.tokens.get(id);
    if (!esperado || esperado !== tokenHash) return undefined;
    return this.buscarPorId(id);
  }

  async aplicarClassificacao(id: number, dados: DadosClassificacao, tentativas: number): Promise<Ticket | undefined> {
    return this.alterar(id, (t) => ({
      ...dados,
      respostaFinal: null,
      revisaoAcao: null,
      revisadoEm: null,
      sugestaoAlterada: false,
      status: "aguardando_revisao",
      tentativasIa: t.tentativasIa + tentativas,
      erroIa: null,
      respostaBrutaIa: null,
      proximaTentativaEm: null,
    }));
  }

  async enviarParaClassificacaoManual(id: number, falha: FalhaClassificacao): Promise<Ticket | undefined> {
    return this.alterar(id, (t) => ({
      status: "classificacao_manual",
      respostaFinal: null,
      revisaoAcao: null,
      revisadoEm: null,
      sugestaoAlterada: false,
      tentativasIa: t.tentativasIa + falha.tentativas,
      erroIa: falha.erro,
      respostaBrutaIa: falha.respostaBruta,
      proximaTentativaEm: null,
    }));
  }

  async pedirEsclarecimento(id: number, pedido: PedidoEsclarecimento): Promise<Ticket | undefined> {
    return this.alterar(id, (t) => ({
      status: "aguardando_cliente",
      categoria: null,
      prioridade: null,
      assunto: pedido.assunto,
      respostaSugerida: null,
      respostaFinal: pedido.resposta,
      revisaoAcao: null,
      revisadoEm: null,
      sugestaoAlterada: false,
      tentativasIa: t.tentativasIa + pedido.tentativas,
      erroIa: null,
      respostaBrutaIa: null,
      proximaTentativaEm: null,
    }));
  }

  async enviarParaFila(id: number, agendamento: AgendamentoFila): Promise<Ticket | undefined> {
    return this.alterar(id, (t) => ({
      status: "aguardando_ia",
      tentativasIa: t.tentativasIa + agendamento.chamadas,
      erroIa: agendamento.erro,
      tentativasFila: agendamento.tentativasFila,
      proximaTentativaEm: agendamento.proximaTentativaEm.toISOString(),
    }));
  }

  async listarParaProcessar(agora: Date, recebidoAntesDe: Date, limite: number): Promise<Ticket[]> {
    const prontos = this.tickets.filter(
      (t) =>
        (t.status === "aguardando_ia" && t.proximaTentativaEm !== null && new Date(t.proximaTentativaEm) <= agora) ||
        (t.status === "recebido" && new Date(t.criadoEm) <= recebidoAntesDe),
    );
    const chave = (t: Ticket) => new Date(t.proximaTentativaEm ?? t.criadoEm).getTime();
    return prontos
      .sort((a, b) => chave(a) - chave(b) || a.id - b.id)
      .slice(0, limite)
      .map((t) => ({ ...t }));
  }

  async contarAguardandoIa(): Promise<number> {
    return this.tickets.filter((t) => t.status === "aguardando_ia").length;
  }

  async atualizarStatus(id: number, status: StatusTicket): Promise<Ticket | undefined> {
    return this.alterar(id, () => ({ status }));
  }

  async atualizarCategoria(id: number, categoria: Categoria): Promise<Ticket | undefined> {
    return this.alterar(id, () => ({ categoria }));
  }

  async registrarRevisao(id: number, revisao: RegistrarRevisao): Promise<Ticket | undefined> {
    const posicao = this.tickets.findIndex((ticket) => ticket.id === id);
    if (posicao === -1 || this.tickets[posicao].status !== "aguardando_revisao") return undefined;

    this.tickets[posicao] = {
      ...this.tickets[posicao],
      respostaFinal: revisao.respostaFinal,
      revisaoAcao: revisao.revisaoAcao,
      revisadoEm: revisao.revisadoEm.toISOString(),
      sugestaoAlterada: revisao.sugestaoAlterada,
      status: revisao.status,
      erroIa: revisao.erroIa,
      respostaBrutaIa: null,
      proximaTentativaEm: null,
    };
    return { ...this.tickets[posicao] };
  }

  private alterar(id: number, mudancas: (atual: Ticket) => Partial<Ticket>): Ticket | undefined {
    const posicao = this.tickets.findIndex((t) => t.id === id);
    if (posicao === -1) return undefined;
    this.tickets[posicao] = { ...this.tickets[posicao], ...mudancas(this.tickets[posicao]) };
    return { ...this.tickets[posicao] };
  }
}