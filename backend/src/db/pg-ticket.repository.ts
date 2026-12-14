import type { Pool } from "pg";
import type { TicketRepository } from "../tickets/ticket.repository";
import type {
  AgendamentoFila,
  Categoria,
  DadosClassificacao,
  FalhaClassificacao,
  NovoTicket,
  PedidoEsclarecimento,
  Prioridade,
  RegistrarRevisao,
  RevisaoAcao,
  StatusTicket,
  Ticket,
} from "../tickets/ticket.types";

interface LinhaTicket {
  id: number;
  mensagem: string;
  categoria: Categoria | null;
  prioridade: Prioridade | null;
  assunto: string | null;
  resposta_sugerida: string | null;
  resposta_final: string | null;
  revisao_acao: RevisaoAcao | null;
  revisado_em: Date | null;
  sugestao_alterada: boolean;
  status: StatusTicket;
  criado_em: Date;
  tentativas_ia: number;
  erro_ia: string | null;
  resposta_bruta_ia: string | null;
  tentativas_fila: number;
  proxima_tentativa_em: Date | null;
}

// Converte a linha do banco (snake_case) para o formato que a API devolve (camelCase).
function paraTicket(linha: LinhaTicket): Ticket {
  return {
    id: linha.id,
    mensagem: linha.mensagem,
    categoria: linha.categoria,
    prioridade: linha.prioridade,
    assunto: linha.assunto,
    respostaSugerida: linha.resposta_sugerida,
    respostaFinal: linha.resposta_final,
    revisaoAcao: linha.revisao_acao,
    revisadoEm: linha.revisado_em ? linha.revisado_em.toISOString() : null,
    sugestaoAlterada: linha.sugestao_alterada,
    status: linha.status,
    criadoEm: linha.criado_em.toISOString(),
    tentativasIa: linha.tentativas_ia,
    erroIa: linha.erro_ia,
    respostaBrutaIa: linha.resposta_bruta_ia,
    tentativasFila: linha.tentativas_fila,
    proximaTentativaEm: linha.proxima_tentativa_em ? linha.proxima_tentativa_em.toISOString() : null,
  };
}

export class PgTicketRepository implements TicketRepository {
  constructor(private readonly pool: Pool) {}

  async criar(dados: NovoTicket): Promise<Ticket> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "INSERT INTO tickets (mensagem, token_cliente_hash) VALUES ($1, $2) RETURNING *",
      [dados.mensagem, dados.tokenClienteHash ?? null],
    );
    return paraTicket(rows[0]);
  }

  async buscarPorToken(id: number, tokenHash: string): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "SELECT * FROM tickets WHERE id = $1 AND token_cliente_hash = $2",
      [id, tokenHash],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async listar(): Promise<Ticket[]> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "SELECT * FROM tickets ORDER BY criado_em DESC, id DESC",
    );
    return rows.map(paraTicket);
  }

  async buscarPorId(id: number): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>("SELECT * FROM tickets WHERE id = $1", [id]);
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async aplicarClassificacao(id: number, dados: DadosClassificacao, tentativas: number): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `UPDATE tickets
          SET categoria = $2, prioridade = $3, assunto = $4, resposta_sugerida = $5,
              resposta_final = NULL, revisao_acao = NULL, revisado_em = NULL, sugestao_alterada = false,
              status = 'aguardando_revisao', tentativas_ia = tentativas_ia + $6,
              erro_ia = NULL, resposta_bruta_ia = NULL, proxima_tentativa_em = NULL,
              atualizado_em = now()
        WHERE id = $1
        RETURNING *`,
      [id, dados.categoria, dados.prioridade, dados.assunto, dados.respostaSugerida, tentativas],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async enviarParaClassificacaoManual(id: number, falha: FalhaClassificacao): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `UPDATE tickets
          SET status = 'classificacao_manual', erro_ia = $2, resposta_bruta_ia = $3,
              resposta_final = NULL, revisao_acao = NULL, revisado_em = NULL, sugestao_alterada = false,
              tentativas_ia = tentativas_ia + $4, proxima_tentativa_em = NULL, atualizado_em = now()
        WHERE id = $1
        RETURNING *`,
      [id, falha.erro, falha.respostaBruta, falha.tentativas],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async pedirEsclarecimento(id: number, pedido: PedidoEsclarecimento): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `UPDATE tickets
          SET status = 'aguardando_cliente', categoria = NULL, prioridade = NULL, assunto = $2,
              resposta_sugerida = NULL, resposta_final = $3, revisao_acao = NULL, revisado_em = NULL,
              sugestao_alterada = false, tentativas_ia = tentativas_ia + $4,
              erro_ia = NULL, resposta_bruta_ia = NULL, proxima_tentativa_em = NULL, atualizado_em = now()
        WHERE id = $1
        RETURNING *`,
      [id, pedido.assunto, pedido.resposta, pedido.tentativas],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async enviarParaFila(id: number, agendamento: AgendamentoFila): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `UPDATE tickets
          SET status = 'aguardando_ia', erro_ia = $2, tentativas_ia = tentativas_ia + $3,
              tentativas_fila = $4, proxima_tentativa_em = $5, atualizado_em = now()
        WHERE id = $1
        RETURNING *`,
      [id, agendamento.erro, agendamento.chamadas, agendamento.tentativasFila, agendamento.proximaTentativaEm],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async listarParaProcessar(agora: Date, recebidoAntesDe: Date, limite: number): Promise<Ticket[]> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `SELECT * FROM tickets
        WHERE (status = 'aguardando_ia' AND proxima_tentativa_em <= $1)
           OR (status = 'recebido' AND criado_em <= $2)
        ORDER BY COALESCE(proxima_tentativa_em, criado_em), id
        LIMIT $3`,
      [agora, recebidoAntesDe, limite],
    );
    return rows.map(paraTicket);
  }

  async contarAguardandoIa(): Promise<number> {
    const { rows } = await this.pool.query<{ total: number }>(
      "SELECT COUNT(*)::int AS total FROM tickets WHERE status = 'aguardando_ia'",
    );
    return rows[0].total;
  }

  async atualizarStatus(id: number, status: StatusTicket): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "UPDATE tickets SET status = $2, atualizado_em = now() WHERE id = $1 RETURNING *",
      [id, status],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async atualizarCategoria(id: number, categoria: Categoria): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "UPDATE tickets SET categoria = $2, atualizado_em = now() WHERE id = $1 RETURNING *",
      [id, categoria],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async registrarRevisao(id: number, revisao: RegistrarRevisao): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      `UPDATE tickets
          SET resposta_final = $2, revisao_acao = $3, revisado_em = $4,
              sugestao_alterada = $5, status = $6, erro_ia = $7,
              resposta_bruta_ia = NULL, proxima_tentativa_em = NULL, atualizado_em = now()
        WHERE id = $1 AND status = 'aguardando_revisao'
        RETURNING *`,
      [
        id,
        revisao.respostaFinal,
        revisao.revisaoAcao,
        revisao.revisadoEm,
        revisao.sugestaoAlterada,
        revisao.status,
        revisao.erroIa,
      ],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }
}
