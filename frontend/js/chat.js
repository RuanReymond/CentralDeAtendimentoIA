const lista = document.getElementById("mensagens");
const form = document.getElementById("form-chat");
const campo = document.getElementById("texto");
const botao = form.querySelector("button");
const abas = document.getElementById("abas-atendimento");
const botaoNovaSessao = document.getElementById("nova-sessao");

const MENSAGEM_INICIAL = "Olá! Descreva o seu problema e vamos encaminhá-lo ao setor responsável.";
const CHAVE_ARMAZENAMENTO = "central-atendimento.sessoes.v1";
const INTERVALO_RESPOSTAS_MS = 4000; // de quanto em quanto tempo procura respostas aprovadas no backend
const TIPOS_MENSAGEM = ["cliente", "sistema", "atendente"];

function criarSessao(id) {
  return {
    id,
    nome: `Atendimento ${id}`,
    mensagens: [{ texto: MENSAGEM_INICIAL, tipo: "sistema" }],
    texto: "",
    ticketId: null,          // último ticket da aba (aparece no título da aba)
    ticketsPendentes: [],    // tickets desta aba que ainda esperam a resposta do atendente
    novaResposta: false,     // chegou resposta enquanto a aba não estava aberta
    enviando: false,
  };
}

// ---------- Guardar as abas no navegador (sobrevivem a F5) ----------

function restaurarSessao(bruta) {
  if (!bruta || !Number.isInteger(bruta.id) || bruta.id < 1) return null;
  const sessao = criarSessao(bruta.id);

  if (Array.isArray(bruta.mensagens)) {
    const mensagens = bruta.mensagens
      .filter((m) => m && typeof m.texto === "string" && TIPOS_MENSAGEM.includes(m.tipo))
      .map((m) => ({ texto: m.texto, tipo: m.tipo, rotulo: typeof m.rotulo === "string" ? m.rotulo : undefined }));
    if (mensagens.length) sessao.mensagens = mensagens;
  }
  if (typeof bruta.texto === "string") sessao.texto = bruta.texto;
  if (Number.isInteger(bruta.ticketId)) sessao.ticketId = bruta.ticketId;
  if (Array.isArray(bruta.ticketsPendentes)) sessao.ticketsPendentes = bruta.ticketsPendentes.filter(Number.isInteger);
  sessao.novaResposta = bruta.novaResposta === true;
  return sessao;
}

function carregarEstado() {
  try {
    const dados = JSON.parse(localStorage.getItem(CHAVE_ARMAZENAMENTO));
    if (!dados || !Array.isArray(dados.sessoes)) return null;
    const sessoes = dados.sessoes.map(restaurarSessao).filter(Boolean);
    if (!sessoes.length) return null;

    const maiorId = Math.max(...sessoes.map((s) => s.id));
    const ativa = sessoes.some((s) => s.id === dados.sessaoAtiva) ? dados.sessaoAtiva : sessoes[0].id;
    return { sessoes, sessaoAtiva: ativa, proximoSessaoId: Math.max(Number(dados.proximoSessaoId) || 0, maiorId + 1) };
  } catch {
    return null; // sem armazenamento ou dado corrompido: começa do zero
  }
}

function salvarEstado() {
  try {
    localStorage.setItem(CHAVE_ARMAZENAMENTO, JSON.stringify({ sessoes, sessaoAtiva, proximoSessaoId }));
  } catch {
    // armazenamento cheio ou bloqueado: o chat continua funcionando, só não lembra após recarregar
  }
}

const estadoSalvo = carregarEstado();
const sessoes = estadoSalvo ? estadoSalvo.sessoes : [criarSessao(1)];
let sessaoAtiva = estadoSalvo ? estadoSalvo.sessaoAtiva : 1;
let proximoSessaoId = estadoSalvo ? estadoSalvo.proximoSessaoId : 2;

function obterTicketIdDaUrl() {
  const valor = new URLSearchParams(window.location.search).get("ticket");
  const id = Number(valor);
  return valor !== null && Number.isInteger(id) && id >= 1 ? id : null;
}

// ---------- Sessões ----------

function sessaoPorId(id) {
  return sessoes.find((sessao) => sessao.id === id);
}

function sessaoAtual() {
  return sessaoPorId(sessaoAtiva) || sessoes[0];
}

function renderMensagens() {
  lista.replaceChildren();
  for (const mensagem of sessaoAtual().mensagens) {
    const li = document.createElement("li");
    li.className = "balao " + mensagem.tipo;
    if (mensagem.rotulo) {
      const rotulo = document.createElement("span");
      rotulo.className = "balao-rotulo";
      rotulo.textContent = mensagem.rotulo;
      li.appendChild(rotulo);
    }
    li.append(mensagem.texto);
    lista.appendChild(li);
  }
  lista.scrollTop = lista.scrollHeight;
}

function renderAbas() {
  abas.replaceChildren();
  for (const sessao of sessoes) {
    const bloco = document.createElement("div");
    bloco.className = "aba-atendimento";
    bloco.setAttribute("aria-selected", String(sessao.id === sessaoAtiva));

    const selecionar = document.createElement("button");
    selecionar.type = "button";
    selecionar.className = "aba-atendimento-selecionar";
    selecionar.setAttribute("role", "tab");
    selecionar.id = `aba-${sessao.id}`;
    selecionar.setAttribute("aria-selected", String(sessao.id === sessaoAtiva));
    selecionar.setAttribute("aria-controls", "mensagens");
    const titulo = sessao.ticketId ? `${sessao.nome} · ${formatarProtocolo(sessao.ticketId)}` : sessao.nome;
    selecionar.title = sessao.novaResposta ? `${titulo} · nova resposta do atendente` : titulo;
    selecionar.textContent = sessao.nome;
    if (sessao.ticketId) {
      const protocolo = document.createElement("span");
      protocolo.className = "aba-protocolo";
      protocolo.textContent = formatarProtocolo(sessao.ticketId);
      selecionar.append(" ", protocolo);
    }
    if (sessao.novaResposta) {
      const aviso = document.createElement("span");
      aviso.className = "aba-nova";
      aviso.setAttribute("role", "img");
      aviso.setAttribute("aria-label", "nova resposta do atendente");
      selecionar.append(aviso);
    }
    selecionar.addEventListener("click", () => trocarSessao(sessao.id));

    const encerrar = document.createElement("button");
    encerrar.type = "button";
    encerrar.className = "aba-fechar";
    encerrar.title = `Encerrar atendimento ${sessao.nome}`;
    encerrar.setAttribute("aria-label", `Encerrar atendimento ${sessao.nome}`);
    encerrar.textContent = "×";
    encerrar.addEventListener("click", (e) => {
      e.stopPropagation();
      encerrarSessao(sessao.id);
    });

    bloco.append(selecionar, encerrar);
    abas.appendChild(bloco);
  }
}

function atualizarControles() {
  const atual = sessaoAtual();
  campo.disabled = atual.enviando;
  botao.disabled = atual.enviando;
}

function render() {
  renderAbas();
  renderMensagens();
  atualizarControles();
  salvarEstado();
}

function adicionarBalao(texto, tipo, sessaoId = sessaoAtiva, rotulo) {
  const sessao = sessaoPorId(sessaoId);
  if (!sessao) return;
  sessao.mensagens.push({ texto, tipo, rotulo });
  if (sessaoId === sessaoAtiva) renderMensagens();
  renderAbas();
  salvarEstado();
}

function trocarSessao(id) {
  const atual = sessaoAtual();
  atual.texto = campo.value;
  if (atual.id === id) return;

  const proxima = sessaoPorId(id);
  if (!proxima) return;
  sessaoAtiva = id;
  proxima.novaResposta = false; // abriu a aba: viu a resposta
  campo.value = proxima.texto;
  render();
}

function novaSessao() {
  sessaoAtual().texto = campo.value;
  const sessao = criarSessao(proximoSessaoId++);
  sessoes.push(sessao);
  trocarSessao(sessao.id);
  campo.focus();
}

function encerrarSessao(id) {
  const posicao = sessoes.findIndex((sessao) => sessao.id === id);
  if (posicao === -1) return;

  const eraAtiva = sessaoAtiva === id;
  if (eraAtiva) sessaoAtual().texto = campo.value;
  sessoes.splice(posicao, 1);

  if (!sessoes.length) {
    const sessao = criarSessao(proximoSessaoId++);
    sessoes.push(sessao);
    sessaoAtiva = sessao.id;
    campo.value = "";
  } else if (eraAtiva) {
    const proxima = sessoes[Math.max(0, posicao - 1)] || sessoes[0];
    sessaoAtiva = proxima.id;
    proxima.novaResposta = false;
    campo.value = proxima.texto;
  }

  render();
}

// ---------- Resposta do atendente chegando na aba do ticket ----------

function entregarResposta(sessao, ticket) {
  sessao.ticketsPendentes = sessao.ticketsPendentes.filter((id) => id !== ticket.id);
  const estaAberta = sessao.id === sessaoAtiva;
  if (!estaAberta) sessao.novaResposta = true;
  adicionarBalao(ticket.respostaFinal, "atendente", sessao.id, `Atendente · ${formatarProtocolo(ticket.id)}`);
}

let buscandoRespostas = false;

// Uma única consulta por rodada: olha todos os tickets e entrega, em cada aba,
// a resposta aprovada ou editada do ticket que pertence àquela aba.
async function buscarRespostas() {
  if (buscandoRespostas) return;
  if (!sessoes.some((sessao) => sessao.ticketsPendentes.length)) return;

  buscandoRespostas = true;
  try {
    const tickets = await lerTickets();
    const porId = new Map(tickets.map((ticket) => [ticket.id, ticket]));
    let mudou = false;

    for (const sessao of [...sessoes]) {
      for (const ticketId of [...sessao.ticketsPendentes]) {
        const ticket = porId.get(ticketId);
        if (!ticket) {
          // o ticket não existe mais no backend: para de esperar por ele
          sessao.ticketsPendentes = sessao.ticketsPendentes.filter((id) => id !== ticketId);
          mudou = true;
        } else if (ticket.status === "respondido" && ticket.respostaFinal) {
          entregarResposta(sessao, ticket);
        } else if (ticket.status === "respondido") {
          sessao.ticketsPendentes = sessao.ticketsPendentes.filter((id) => id !== ticketId);
          mudou = true;
        }
      }
    }
    if (mudou) salvarEstado();
  } catch {
    // servidor fora do ar ou lento: tenta de novo na próxima rodada, sem incomodar o cliente
  } finally {
    buscandoRespostas = false;
  }
}

// ---------- Envio ----------

form.addEventListener("submit", async (e) => {
  e.preventDefault();
  const sessaoId = sessaoAtiva;
  const sessao = sessaoPorId(sessaoId);
  if (!sessao || sessao.enviando) return;

  const texto = campo.value.trim();
  if (!texto) return;

  adicionarBalao(texto, "cliente", sessaoId);
  sessao.texto = "";
  if (sessaoAtiva === sessaoId) campo.value = "";
  sessao.enviando = true;
  atualizarControles();
  renderAbas();

  try {
    const ticket = await criarTicket(texto);
    sessao.ticketId = ticket.id;
    sessao.ticketsPendentes.push(ticket.id);
    adicionarBalao(
      `Recebemos sua mensagem. Protocolo ${formatarProtocolo(ticket.id)}. Um atendente responde em breve.`,
      "sistema",
      sessaoId,
    );
  } catch (erro) {
    adicionarBalao(`Sua mensagem não foi enviada. ${erro.message} Tente novamente.`, "sistema", sessaoId);
    sessao.texto = texto; // devolve o texto para o cliente não precisar digitar de novo
    if (sessaoAtiva === sessaoId) campo.value = texto;
  } finally {
    sessao.enviando = false;
    if (sessaoAtiva === sessaoId) {
      atualizarControles();
      campo.focus();
    } else {
      atualizarControles();
    }
    renderAbas();
    salvarEstado();
  }
});

campo.addEventListener("input", () => {
  sessaoAtual().texto = campo.value;
  salvarEstado();
});

campo.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

botaoNovaSessao.addEventListener("click", novaSessao);

// Abas de outro navegador/janela também ficam em sincronia só ao recarregar; aqui basta o ciclo abaixo.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) buscarRespostas();
});

const ticketIdDaUrl = obterTicketIdDaUrl();
if (ticketIdDaUrl !== null) {
  const sessaoComTicket = sessoes.find((sessao) => sessao.ticketId === ticketIdDaUrl);
  if (sessaoComTicket) {
    sessaoAtiva = sessaoComTicket.id;
    sessaoComTicket.novaResposta = false;
  } else {
    const sessaoVazia = sessoes.find((sessao) => sessao.ticketId === null && sessao.mensagens.length === 1 && !sessao.enviando);
    if (sessaoVazia) {
      sessaoVazia.ticketId = ticketIdDaUrl;
      sessaoAtiva = sessaoVazia.id;
    } else {
      const sessao = criarSessao(proximoSessaoId++);
      sessao.ticketId = ticketIdDaUrl;
      sessoes.push(sessao);
      sessaoAtiva = sessao.id;
    }
  }
}

render();
campo.value = sessaoAtual().texto;
buscarRespostas();
setInterval(buscarRespostas, INTERVALO_RESPOSTAS_MS);