import type { Ticket } from "../tickets/ticket.types";

export interface MetricasRevisao {
  sugestoesRevisadas: number;
  sugestoesAlteradas: number;
  sugestoesAprovadasSemAlteracao: number;
  sugestoesEditadas: number;
  sugestoesEditadasComMudanca: number;
  sugestoesDescartadas: number;
  percentualAlteradas: number;
  percentualEditadas: number;
  percentualDescartadas: number;
}

function percentual(quantidade: number, total: number): number {
  return total === 0 ? 0 : Math.round((quantidade / total) * 1000) / 10;
}

export function calcularMetricasRevisao(tickets: Ticket[]): MetricasRevisao {
  const revisadas = tickets.filter((ticket) => ticket.revisaoAcao !== null);
  const total = revisadas.length;
  const aprovadasSemAlteracao = revisadas.filter((ticket) => ticket.revisaoAcao === "aprovado" && !ticket.sugestaoAlterada).length;
  const editadas = revisadas.filter((ticket) => ticket.revisaoAcao === "editado").length;
  const editadasComMudanca = revisadas.filter((ticket) => ticket.revisaoAcao === "editado" && ticket.sugestaoAlterada).length;
  const descartadas = revisadas.filter((ticket) => ticket.revisaoAcao === "descartado").length;
  const alteradas = revisadas.filter((ticket) => ticket.sugestaoAlterada).length;

  return {
    sugestoesRevisadas: total,
    sugestoesAlteradas: alteradas,
    sugestoesAprovadasSemAlteracao: aprovadasSemAlteracao,
    sugestoesEditadas: editadas,
    sugestoesEditadasComMudanca: editadasComMudanca,
    sugestoesDescartadas: descartadas,
    percentualAlteradas: percentual(alteradas, total),
    percentualEditadas: percentual(editadas, total),
    percentualDescartadas: percentual(descartadas, total),
  };
}
