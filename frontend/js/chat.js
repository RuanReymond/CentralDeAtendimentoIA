const lista = document.getElementById("mensagens");
const form = document.getElementById("form-chat");
const campo = document.getElementById("texto");
const botao = form.querySelector("button");
const abas = document.getElementById("abas-atendimento");
const botaoNovaSessao = document.getElementById("nova-sessao");

const MENSAGEM_INICIAL = "Olá! Descreva o seu problema e vamos encaminhá-lo ao setor responsável.";

function criarSessao(id) {
  return {
    id,
    nome: `Atendimento ${id}`,
    mensagens: [{ texto: MENSAGEM_INICIAL, tipo: "sistema" }],
    texto: "",
    ticketId: null,
    enviando: false,
  };
}

const sessoes = [criarSessao(1)];
let sessaoAtiva = 1;
let proximoSessaoId = 2;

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
    li.textContent = mensagem.texto;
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
    selecionar.title = sessao.ticketId ? `${sessao.nome} · ${formatarProtocolo(sessao.ticketId)}` : sessao.nome;
    selecionar.textContent = sessao.nome;
    if (sessao.ticketId) {
      const protocolo = document.createElement("span");
      protocolo.className = "aba-protocolo";
      protocolo.textContent = formatarProtocolo(sessao.ticketId);
      selecionar.append(" ", protocolo);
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
}

function adicionarBalao(texto, tipo, sessaoId = sessaoAtiva) {
  const sessao = sessaoPorId(sessaoId);
  if (!sessao) return;
  sessao.mensagens.push({ texto, tipo });
  if (sessaoId === sessaoAtiva) renderMensagens();
  renderAbas();
}

function trocarSessao(id) {
  const atual = sessaoAtual();
  atual.texto = campo.value;
  if (atual.id === id) return;

  const proxima = sessaoPorId(id);
  if (!proxima) return;
  sessaoAtiva = id;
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
    campo.value = proxima.texto;
  }

  render();
}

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
  }
});

campo.addEventListener("input", () => {
  sessaoAtual().texto = campo.value;
});

campo.addEventListener("keydown", (e) => {
  if (e.key === "Enter" && !e.shiftKey) {
    e.preventDefault();
    form.requestSubmit();
  }
});

botaoNovaSessao.addEventListener("click", novaSessao);

render();
campo.value = sessaoAtual().texto;
