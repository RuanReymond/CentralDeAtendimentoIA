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
const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/; // o token que o servidor entrega ao criar o ticket

function criarSessao(id) {
  return {
    id,
    nome: `Atendimento ${id}`,
    mensagens: [{ texto: MENSAGEM_INICIAL, tipo: "sistema" }],
    texto: "",
    ticketId: null,          // último ticket da aba (aparece no título da aba)
    ticketsPendentes: [],    // [{ id, token }] tickets desta aba que ainda esperam resposta; o token é a chave de acesso ao ticket
    todosTickets: [],        // ids de todos os tickets abertos nesta aba (para achar a aba certa pelo protocolo)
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
  // Só entra quem tem id e token válidos. Pendentes de versões antigas (só o número, sem token) são descartados:
  // sem token o servidor não entrega a resposta, e a mensagem original continua visível na aba.
  if (Array.isArray(bruta.ticketsPendentes)) {
    sessao.ticketsPendentes = bruta.ticketsPendentes
      .filter((p) => p && Number.isInteger(p.id) && typeof p.token === "string" && FORMATO_TOKEN.test(p.token))
      .map((p) => ({ id: p.id, token: p.token }));
  }
  if (Array.isArray(bruta.todosTickets)) sessao.todosTickets = bruta.todosTickets.filter(Number.isInteger);
  for (const id of [sessao.ticketId, ...sessao.ticketsPendentes.map((p) => p.id)]) {
    if (Number.isInteger(id) && !sessao.todosTickets.includes(id)) sessao.todosTickets.push(id);
  }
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

// Resposta que já pode ser mostrada ao cliente: a que o atendente aprovou/editou ("respondido") ou o pedido
// automático da IA para o cliente descrever o problema de novo ("aguardando_cliente").
function respostaDisponivel(acompanhamento) {
  return Boolean(acompanhamento.resposta) && (acompanhamento.status === "respondido" || acompanhamento.status === "aguardando_cliente");
}

function removerPendente(sessao, ticketId) {
  sessao.ticketsPendentes = sessao.ticketsPendentes.filter((pendente) => pendente.id !== ticketId);
}

function entregarResposta(sessao, acompanhamento) {
  removerPendente(sessao, acompanhamento.id);
  const estaAberta = sessao.id === sessaoAtiva;
  if (!estaAberta) sessao.novaResposta = true;
  const naoEntendeu = acompanhamento.status === "aguardando_cliente";
  adicionarBalao(
    acompanhamento.resposta,
    naoEntendeu ? "sistema" : "atendente",
    sessao.id,
    `${naoEntendeu ? "Assistente virtual" : "Atendente"} · ${formatarProtocolo(acompanhamento.id)}`,
  );
}

let buscandoRespostas = false;

// Pergunta ao servidor, ticket por ticket, se já há resposta. Cada consulta leva o token do ticket, então o servidor
// só responde sobre o que pertence a este navegador: o chat nunca recebe a lista com os tickets de outros clientes.
async function consultarPendente(sessao, pendente) {
  try {
    return { sessao, pendente, acompanhamento: await lerAcompanhamento(pendente.id, pendente.token) };
  } catch (erro) {
    return { sessao, pendente, erro };
  }
}

async function buscarRespostas() {
  if (buscandoRespostas) return;
  const consultas = sessoes.flatMap((sessao) => sessao.ticketsPendentes.map((pendente) => consultarPendente(sessao, pendente)));
  if (!consultas.length) return;

  buscandoRespostas = true;
  try {
    let mudou = false;
    for (const { sessao, pendente, acompanhamento, erro } of await Promise.all(consultas)) {
      if (!sessaoPorId(sessao.id) || !sessao.ticketsPendentes.includes(pendente)) continue; // a aba foi encerrada no meio da consulta

      if (erro) {
        // 401/404: o ticket não existe mais ou o token não vale; para de esperar. Qualquer outro erro (servidor fora do ar,
        // lento) é passageiro: tenta de novo na próxima rodada, sem incomodar o cliente.
        if (erro.status === 401 || erro.status === 404) { removerPendente(sessao, pendente.id); mudou = true; }
      } else if (respostaDisponivel(acompanhamento)) {
        entregarResposta(sessao, acompanhamento);
      } else if (acompanhamento.status === "respondido") {
        removerPendente(sessao, pendente.id);
        mudou = true;
      }
    }
    if (mudou) salvarEstado();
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
    sessao.todosTickets.push(ticket.id);
    // O token só vem na resposta da criação e fica guardado aqui: é a chave que permite acompanhar ESTE ticket.
    if (FORMATO_TOKEN.test(ticket.tokenCliente || "")) sessao.ticketsPendentes.push({ id: ticket.id, token: ticket.tokenCliente });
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

// "Abrir atendimento" (página Setores): index.html?ticket=12 leva à aba que tem esse ticket.
// Por segurança, o chat só conhece os tickets abertos neste navegador (cada um tem o seu token): para um ticket
// de outro cliente a aba não existe aqui, e o chat avisa em vez de montar uma aba vazia.
const ticketIdDaUrl = obterTicketIdDaUrl();
let ticketDeOutroNavegador = null;
if (ticketIdDaUrl !== null) {
  const sessaoComTicket = sessoes.find(
    (sessao) => sessao.ticketId === ticketIdDaUrl || sessao.todosTickets.includes(ticketIdDaUrl),
  );
  if (sessaoComTicket) {
    sessaoAtiva = sessaoComTicket.id;
    sessaoComTicket.novaResposta = false;
  } else {
    ticketDeOutroNavegador = ticketIdDaUrl;
  }
  try {
    history.replaceState(null, "", window.location.pathname); // recarregar a página não repete a abertura
  } catch {
    // sem acesso ao histórico: segue normalmente
  }
}

render();
campo.value = sessaoAtual().texto;
if (ticketDeOutroNavegador !== null) {
  adicionarBalao(
    `O atendimento ${formatarProtocolo(ticketDeOutroNavegador)} foi aberto em outro navegador ou dispositivo. ` +
      "Por segurança, o chat só mostra os atendimentos abertos neste navegador.",
    "sistema",
  );
}
buscarRespostas();
setInterval(buscarRespostas, INTERVALO_RESPOSTAS_MS);