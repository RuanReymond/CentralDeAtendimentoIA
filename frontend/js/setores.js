const quadro = document.getElementById("kanban-setores");
const statusAtualizacao = document.getElementById("atualizacao-setores");
const vazio = document.getElementById("vazio-setores");

const INTERVALO_SETORES_MS = 5000;
const editando = new Map(); // id -> resposta em edição

let tickets = [];
let atualizando = false;
let temporizador = null;
const abertos = new Set(); // ids dos atendimentos expandidos

function criar(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

function botaoRevisao(texto, classe, aoClicar) {
  const botao = criar("button", classe, texto);
  botao.type = "button";
  botao.addEventListener("click", aoClicar);
  return botao;
}

function sincronizarRascunhos() {
  document.querySelectorAll("[data-review-editor]").forEach((editor) => {
    const id = editor.dataset.reviewEditor;
    if (id && editando.has(id)) editando.set(id, editor.value);
  });
}

function renderMensagem(texto, erro = false) {
  statusAtualizacao.textContent = texto;
  statusAtualizacao.classList.toggle("erro", erro);
}

async function executarRevisao(id, revisao, chaveRevisao = String(id)) {
  try {
    await revisarSugestao(id, revisao);
    editando.delete(chaveRevisao);
    renderMensagem("Revisão registrada.", false);
    await atualizar();
  } catch (erro) {
    renderMensagem(erro.message, true);
  }
}

function renderRevisao(t) {
  const revisao = criar("div", "revisao-humana kanban-revisao");
  const chaveRevisao = String(t.id);

  if (t.revisaoAcao) revisao.append(criar("small", "nota", `Revisão: ${t.revisaoAcao}`));
  if (t.revisaoAcao === "descartado") revisao.append(criar("p", "nota", "Sugestão descartada; resposta original preservada."));

  if (t.status !== "aguardando_revisao" || !(t.respostaSugerida || "").trim()) return revisao;

  if (editando.has(chaveRevisao)) {
    const editor = criar("textarea", "revisao-editor", "");
    editor.value = editando.get(chaveRevisao) || "";
    editor.rows = 5;
    editor.maxLength = 1500;
    editor.dataset.reviewEditor = chaveRevisao;
    editor.setAttribute("aria-label", "Editar resposta sugerida");

    const salvar = botaoRevisao("Salvar edição", "botao-primario", async () => {
      const respostaFinal = editor.value.trim();
      if (!respostaFinal) { renderMensagem("A resposta editada não pode ser vazia.", true); return; }
      if (respostaFinal.length > 1500) { renderMensagem("A resposta editada pode ter no máximo 1500 caracteres.", true); return; }
      await executarRevisao(t.id, { acao: "editar", respostaFinal }, chaveRevisao);
    });
    const cancelar = botaoRevisao("Cancelar", "botao-secundario", () => {
      editando.delete(chaveRevisao);
      render();
    });

    const acoes = criar("div", "review-actions");
    acoes.append(salvar, cancelar);
    revisao.append(editor, acoes);
  } else {
    const acoes = criar("div", "review-actions kanban-acoes");
    acoes.append(
      botaoRevisao("Aprovar", "botao-primario", () => executarRevisao(t.id, { acao: "aprovar" }, chaveRevisao)),
      botaoRevisao("Editar", "botao-secundario", () => {
        sincronizarRascunhos();
        editando.set(chaveRevisao, t.respostaSugerida || "");
        render();
      }),
      botaoRevisao("Descartar", "botao-perigo", () => {
        if (!window.confirm("Descartar a resposta sugerida? O ticket será encaminhado para classificação manual.")) return;
        return executarRevisao(t.id, { acao: "descartar" }, chaveRevisao);
      }),
    );
    revisao.append(acoes);
  }

  return revisao;
}

function renderTicket(t) {
  const cartao = criar("article", "kanban-card");
  const id = t.id;
  const cabecalho = criar("div", "kanban-card-cabecalho");
  const protocolo = criar("span", "kanban-protocolo num", formatarProtocolo(t.id));
  const btn = criar("button", "linha-toggle", t.assunto || resumirTexto(t.mensagem));
  btn.type = "button";
  btn.setAttribute("aria-expanded", String(abertos.has(id)));
  btn.addEventListener("click", () => {
    if (abertos.has(id)) abertos.delete(id); else abertos.add(id);
    render();
  });
  cabecalho.append(protocolo, btn);
  cartao.appendChild(cabecalho);

  if (!abertos.has(id)) return cartao;

  const grade = criar("div", "detalhe-grade kanban-detalhe-grade");
  const a = criar("div");
  a.append(criar("h2", "", "Mensagem do cliente"), criar("p", "", t.mensagem));
  const b = criar("div");
  b.append(criar("h2", "", "Resposta sugerida"), criar("p", "", t.respostaSugerida || "Ainda não disponível."));
  if (t.respostaFinal) b.append(criar("h2", "", "Resposta final"), criar("p", "resposta-final", t.respostaFinal));
  b.append(renderRevisao(t));
  grade.append(a, b);
  cartao.appendChild(grade);

  const rodape = criar("div", "kanban-rodape");
  const meta = criar("small", "kanban-meta", `${PRIORIDADES[t.prioridade] || "Pendente"} · ${STATUS[t.status] || t.status}`);
  const abrir = criar("a", "kanban-abrir", "Abrir atendimento");
  abrir.href = `index.html?ticket=${encodeURIComponent(String(t.id))}`;
  rodape.append(meta, abrir);
  cartao.appendChild(rodape);

  return cartao;
}

function resumirTexto(texto, limite = 60) {
  const t = (texto || "").trim();
  return t.length > limite ? t.slice(0, limite - 3) + "..." : t;
}

function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function chaveSetor(t) {
  // Tickets sem categoria ficam na coluna "Sem categoria" (codigo "outros").
  return CATEGORIAS[t.categoria] ? t.categoria : "outros";
}

function render() {
  sincronizarRascunhos();
  quadro.replaceChildren();

  const setores = Object.entries(CATEGORIAS); // 5 setores: Financeiro, Suporte Técnico, Comercial, Entrega, Sem categoria
  for (const [chave, meta] of setores) {
    const coluna = criar("section", "kanban-setor");
    coluna.dataset.setor = chave;
    const titulo = criar("h2", "kanban-setor-titulo", meta.depto || meta.nome);
    titulo.append(criar("span", "kanban-contagem", String(0)));
    const lista = criar("div", "kanban-lista");

    const doSetor = tickets.filter((ticket) => chaveSetor(ticket) === chave);
    titulo.querySelector(".kanban-contagem").textContent = String(doSetor.length);
    if (doSetor.length) {
      for (const ticket of doSetor) lista.appendChild(renderTicket(ticket));
    } else {
      lista.appendChild(criar("p", "kanban-vazio", "Nenhum atendimento."));
    }

    coluna.append(titulo, lista);
    quadro.appendChild(coluna);
  }

  if (tickets.length) vazio.hidden = true;
  else {
    vazio.hidden = false;
    vazio.textContent = "Nenhum ticket classificado ainda.";
  }
}

async function atualizar() {
  if (atualizando) return;
  atualizando = true;
  try {
    tickets = await lerTickets();
    render();
    renderMensagem(`Atualizado às ${new Date().toLocaleTimeString("pt-BR")}.`, false);
  } catch (erro) {
    renderMensagem(erro.message, true);
    if (!tickets.length) {
      vazio.hidden = false;
      vazio.textContent = "Não foi possível carregar os atendimentos.";
    }
  } finally {
    atualizando = false;
  }
}

function agendar() {
  clearTimeout(temporizador);
  temporizador = setTimeout(async () => { await atualizar(); agendar(); }, INTERVALO_SETORES_MS);
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(temporizador);
  else { atualizar(); agendar(); }
});

render();
atualizar();
agendar();
