// Todas as chamadas ao backend ficam neste arquivo.
// Para apontar para outro servidor, defina window.API_URL antes de carregar este script.
const API_URL = window.API_URL || "http://localhost:3000";
const TEMPO_LIMITE_MS = 10000; // se o servidor não responder em 10s, desiste

class ErroApi extends Error {
  constructor(mensagem, { status = null, semConexao = false } = {}) {
    super(mensagem);
    this.status = status;
    this.semConexao = semConexao;
  }
}

function mensagemDeErro(dados, status) {
  if (dados && dados.detalhes && dados.detalhes[0] && dados.detalhes[0].mensagem) return dados.detalhes[0].mensagem;
  if (dados && dados.mensagem) return dados.mensagem;
  if (status === 503) return "Serviço temporariamente indisponível.";
  return `Erro inesperado no servidor (código ${status}).`;
}

async function requisicao(caminho, opcoes = {}) {
  const controle = new AbortController();
  const timer = setTimeout(() => controle.abort(), TEMPO_LIMITE_MS);
  let resposta;
  try {
    resposta = await fetch(`${API_URL}${caminho}`, { ...opcoes, signal: controle.signal });
  } catch (erro) {
    const demorou = erro.name === "AbortError";
    throw new ErroApi(
      demorou ? "O servidor demorou demais para responder." : "Não foi possível conectar ao servidor.",
      { semConexao: true }
    );
  } finally {
    clearTimeout(timer);
  }
  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok) throw new ErroApi(mensagemDeErro(dados, resposta.status), { status: resposta.status });
  return dados;
}

function lerTickets() {
  return requisicao("/tickets");
}

// Acompanhamento feito pelo CLIENTE: o servidor só devolve o ticket que pertence ao token (guardado no navegador
// de quem abriu o atendimento) e só a resposta já liberada, nunca os dados dos outros clientes.
function lerAcompanhamento(id, token) {
  return requisicao(`/tickets/${id}/acompanhamento`, { headers: { "X-Token-Cliente": token } });
}

// Situação da IA: circuit breaker e fila de tickets esperando.
function lerStatusIa() {
  return requisicao("/ia/status");
}

// Só funcionam com o provedor de IA simulado (o backend recusa nos demais).
function simularQueda(segundos) {
  return requisicao("/ia/simulacao/queda", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ segundos })
  });
}

function restaurarIa() {
  return requisicao("/ia/simulacao/queda", { method: "DELETE" });
}

function criarTicket(mensagem) {
  return requisicao("/tickets", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mensagem })
  });
}

// Revisão humana: ajustar categoria; aprovar, editar ou descartar resposta sugerida.
function alterarCategoria(id, categoria) {
  return requisicao(`/tickets/${id}/categoria`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ categoria })
  });
}

function revisarSugestao(id, revisao) {
  return requisicao(`/tickets/${id}/revisao`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(revisao)
  });
}
