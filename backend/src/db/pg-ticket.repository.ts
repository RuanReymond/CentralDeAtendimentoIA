import type { Pool } from "pg";
import type { TicketRepository } from "../tickets/ticket.repository";
import type {
  Categoria,
  DadosClassificacao,
  FalhaClassificacao,
  NovoTicket,
  Prioridade,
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
  status: StatusTicket;
  criado_em: Date;
  tentativas_ia: number;
  erro_ia: string | null;
  resposta_bruta_ia: string | null;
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
    status: linha.status,
    criadoEm: linha.criado_em.toISOString(),
    tentativasIa: linha.tentativas_ia,
    erroIa: linha.erro_ia,
    respostaBrutaIa: linha.resposta_bruta_ia,
  };
}

export class PgTicketRepository implements TicketRepository {
  constructor(private readonly pool: Pool) {}

  async criar(dados: NovoTicket): Promise<Ticket> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "INSERT INTO tickets (mensagem) VALUES ($1) RETURNING *",
      [dados.mensagem],
    );
    return paraTicket(rows[0]);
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
              status = 'aguardando_revisao', tentativas_ia = $6,
              erro_ia = NULL, resposta_bruta_ia = NULL, atualizado_em = now()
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
              tentativas_ia = $4, atualizado_em = now()
        WHERE id = $1
        RETURNING *`,
      [id, falha.erro, falha.respostaBruta, falha.tentativas],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }

  async atualizarStatus(id: number, status: StatusTicket): Promise<Ticket | undefined> {
    const { rows } = await this.pool.query<LinhaTicket>(
      "UPDATE tickets SET status = $2, atualizado_em = now() WHERE id = $1 RETURNING *",
      [id, status],
    );
    return rows[0] ? paraTicket(rows[0]) : undefined;
  }
}