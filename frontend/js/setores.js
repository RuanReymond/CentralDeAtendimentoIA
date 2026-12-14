const quadro = document.getElementById("kanban-setores");
const statusAtualizacao = document.getElementById("atualizacao-setores");
const vazio = document.getElementById("vazio-setores");

const INTERVALO_SETORES_MS = 5000;
const SEM_SETOR = "sem_setor";
const REVISAO_LABELS = { aprovado: "Aprovado", editado: "Editado", descartado: "Descartado" };

// Seis colunas: os cinco setores e "Sem setor" (tickets que a IA ainda não classificou ou que foram para classificação manual).
const COLUNAS = [
  ...Object.entries(CATEGORIAS).map(([chave, meta]) => ({ chave, titulo: meta.depto || meta.nome, cor: meta.cor })),
  { chave: SEM_SETOR, titulo: "Sem setor", cor: null },
];

const editando = new Map(); // id do ticket -> rascunho da resposta em edição
const abertos = new Set();  // ids dos tickets com os detalhes abertos

let tickets = [];
let ultimaResposta = "";    // JSON da última resposta: só redesenha quando algo mudou
let renderPendente = false; // houve mudança enquanto alguém editava; redesenha quando terminar
let atualizando = false;
let revisando = false;      // evita enviar a mesma revisão duas vezes
let temporizador = null;

// ---------- utilitários ----------
function criar(tag, classe, texto) {
  const elemento = document.createElement(tag);
  if (classe) elemento.className = classe;
  if (texto !== undefined) elemento.textContent = texto;
  return elemento;
}

function botao(texto, classe, aoClicar) {
  const b = criar("button", classe, texto);
  b.type = "button";
  b.addEventListener("click", aoClicar);
  return b;
}

function resumirTexto(texto, limite = 60) {
  const t = (texto || "").trim();
  return t.length > limite ? t.slice(0, limite - 3) + "..." : t;
}

function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function mostrarStatus(texto, erro = false) {
  statusAtualizacao.textContent = texto;
  statusAtualizacao.classList.toggle("erro", erro);
}

function colunaDo(t) {
  return CATEGORIAS[t.categoria] ? t.categoria : SEM_SETOR;
}

// Em cada coluna, o que ainda está em aberto vem primeiro; os respondidos ficam no fim. Dentro de cada grupo, o mais recente primeiro.
function ordenar(lista) {
  const aberto = (t) => (t.status === "respondido" ? 1 : 0);
  return [...lista].sort((a, b) => aberto(a) - aberto(b) || new Date(b.criadoEm) - new Date(a.criadoEm) || b.id - a.id);
}

function editandoAgora() {
  const ativo = document.activeElement;
  return Boolean(ativo && ativo.matches && ativo.matches("[data-review-editor]"));
}

// ---------- ações ----------
async function executar(acao, mensagemOk) {
  if (revisando) return;
  revisando = true;
  try {
    await acao();
    mostrarStatus(mensagemOk);
    revisando = false;
    await atualizar(true);
  } catch (erro) {
    mostrarStatus(erro.message, true);
  } finally {
    revisando = false;
  }
}

function executarRevisao(id, revisao) {
  return executar(async () => {
    await revisarSugestao(id, revisao);
    editando.delete(String(id));
  }, "Revisão registrada.");
}

// ---------- desenho dos cartões ----------
function bloco(titulo, texto, classe) {
  const div = criar("div", "kanban-bloco");
  div.append(criar("h3", "", titulo), criar("p", classe || "", texto));
  return div;
}

function textoSemSugestao(t) {
  return t.status === "aguardando_cliente" ? "Sem sugestão: a IA não entendeu a mensagem." : "Ainda não disponível.";
}

function renderRevisao(t) {
  const revisao = criar("div", "revisao-humana kanban-revisao");
  const chave = String(t.id);

  if (t.revisaoAcao) revisao.append(criar("small", "nota", `Revisão: ${REVISAO_LABELS[t.revisaoAcao] || t.revisaoAcao}`));
  if (t.revisaoAcao === "descartado") {
    revisao.append(criar("p", "nota", "Sugestão descartada; a resposta original da IA fica preservada e o ticket segue para classificação manual."));
  }

  if (t.status !== "aguardando_revisao" || !(t.respostaSugerida || "").trim()) return revisao;

  const acoes = criar("div", "review-actions");
  if (editando.has(chave)) {
    const editor = criar("textarea", "revisao-editor");
    editor.value = editando.get(chave) || "";
    editor.rows = 5;
    editor.maxLength = 1500;
    editor.dataset.reviewEditor = chave;
    editor.setAttribute("aria-label", "Editar resposta sugerida");

    acoes.append(
      botao("Salvar edição", "botao-primario", async () => {
        const respostaFinal = editor.value.trim();
        if (!respostaFinal) return mostrarStatus("A resposta editada não pode ser vazia.", true);
        if (respostaFinal.length > 1500) return mostrarStatus("A resposta editada pode ter no máximo 1500 caracteres.", true);
        await executarRevisao(t.id, { acao: "editar", respostaFinal });
      }),
      botao("Cancelar", "botao-secundario", () => {
        editando.delete(chave);
        render();
      }),
    );
    revisao.append(editor, acoes);
  } else {
    acoes.append(
      botao("Aprovar", "botao-primario", () => executarRevisao(t.id, { acao: "aprovar" })),
      botao("Editar", "botao-secundario", () => {
        editando.set(chave, t.respostaSugerida || "");
        render();
        const editor = quadro.querySelector(`[data-review-editor="${chave}"]`);
        if (editor) editor.focus();
      }),
      botao("Descartar", "botao-perigo", () => {
        if (!window.confirm("Descartar a resposta sugerida? O ticket será encaminhado para classificação manual.")) return;
        return executarRevisao(t.id, { acao: "descartar" });
      }),
    );
    revisao.append(acoes);
  }
  return revisao;
}

// Ticket que foi para classificação manual: a equipe escolhe o setor, e o cartão muda de coluna.
function renderAtribuirSetor(t) {
  const linha = criar("div", "kanban-atribuir");
  const idCampo = `setor-ticket-${t.id}`;
  const rotulo = criar("label", "", "Enviar para o setor");
  rotulo.htmlFor = idCampo;

  const seletor = criar("select");
  seletor.id = idCampo;
  for (const [chave, meta] of Object.entries(CATEGORIAS)) {
    const opcao = criar("option", "", meta.depto || meta.nome);
    opcao.value = chave;
    seletor.appendChild(opcao);
  }

  linha.append(
    rotulo,
    seletor,
    botao("Enviar", "botao-secundario", () => executar(() => alterarCategoria(t.id, seletor.value), "Setor atualizado.")),
  );
  return linha;
}

function renderDetalhe(t) {
  const detalhe = criar("div", "kanban-detalhe");
  detalhe.id = `detalhe-ticket-${t.id}`;

  detalhe.append(bloco("Mensagem do cliente", t.mensagem));
  detalhe.append(bloco("Resposta sugerida", t.respostaSugerida || textoSemSugestao(t)));
  if (t.respostaFinal) detalhe.append(bloco("Resposta final", t.respostaFinal, "resposta-final"));
  if (t.status === "classificacao_manual" && !CATEGORIAS[t.categoria]) detalhe.append(renderAtribuirSetor(t));
  detalhe.append(renderRevisao(t));

  const rodape = criar("div", "kanban-rodape");
  const meta = `${PRIORIDADES[t.prioridade] || "Prioridade pendente"} · ${STATUS[t.status] || t.status} · ${formatarData(t.criadoEm)}`;
  const abrir = criar("a", "kanban-abrir", "Abrir atendimento");
  abrir.href = `index.html?ticket=${encodeURIComponent(String(t.id))}`;
  rodape.append(criar("small", "kanban-meta", meta), abrir);
  detalhe.append(rodape);
  return detalhe;
}

// Fechado, o cartão mostra só o protocolo e o assunto; ao clicar no assunto, abrem os detalhes.
function renderTicket(t) {
  const aberto = abertos.has(t.id);
  const cartao = criar("article", "kanban-card" + (t.status === "respondido" ? " respondido" : ""));

  const topo = criar("div", "kanban-card-topo");
  const assunto = criar("button", "linha-toggle", t.assunto || resumirTexto(t.mensagem));
  assunto.type = "button";
  assunto.setAttribute("aria-expanded", String(aberto));
  assunto.setAttribute("aria-controls", `detalhe-ticket-${t.id}`);
  assunto.addEventListener("click", () => {
    if (abertos.has(t.id)) abertos.delete(t.id); else abertos.add(t.id);
    render();
  });
  topo.append(criar("span", "kanban-protocolo", formatarProtocolo(t.id)), assunto);
  cartao.appendChild(topo);

  if (aberto) cartao.appendChild(renderDetalhe(t));
  return cartao;
}

function render() {
  quadro.replaceChildren();

  for (const coluna of COLUNAS) {
    const doSetor = ordenar(tickets.filter((t) => colunaDo(t) === coluna.chave));

    const secao = criar("section", "kanban-setor");
    secao.dataset.setor = coluna.chave;
    secao.style.setProperty("--cor-setor", coluna.cor || "#9AA5B1");

    const titulo = criar("h2", "kanban-setor-titulo", coluna.titulo);
    const contagem = criar("span", "kanban-contagem", String(doSetor.length));
    contagem.title = `${doSetor.length} ${doSetor.length === 1 ? "atendimento" : "atendimentos"}`;
    titulo.append(contagem);

    const lista = criar("div", "kanban-lista");
    if (doSetor.length) doSetor.forEach((t) => lista.appendChild(renderTicket(t)));
    else lista.appendChild(criar("p", "kanban-vazio", "Nenhum atendimento."));

    secao.append(titulo, lista);
    quadro.appendChild(secao);
  }

  vazio.hidden = tickets.length > 0;
  if (!tickets.length) vazio.textContent = "Nenhum ticket ainda. Envie uma mensagem pelo chat.";
}

// ---------- atualização periódica ----------
async function atualizar(forcar = false) {
  if (atualizando) return;
  atualizando = true;
  try {
    const dados = await lerTickets();
    const json = JSON.stringify(dados);
    if (forcar || json !== ultimaResposta || renderPendente) {
      ultimaResposta = json;
      tickets = dados;
      // Não redesenha com alguém digitando: o texto e o cursor se perderiam. Fica pendente para o próximo ciclo.
      if (editandoAgora()) renderPendente = true;
      else { renderPendente = false; render(); }
    }
    mostrarStatus(`Atualizado às ${new Date().toLocaleTimeString("pt-BR")}.`);
  } catch (erro) {
    mostrarStatus(erro.message, true);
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
  if (document.hidden) return;
  temporizador = setTimeout(async () => { await atualizar(); agendar(); }, INTERVALO_SETORES_MS);
}

// O rascunho é guardado a cada tecla, para sobreviver a qualquer redesenho.
quadro.addEventListener("input", (e) => {
  const editor = e.target.closest && e.target.closest("[data-review-editor]");
  if (editor) editando.set(editor.dataset.reviewEditor, editor.value);
});

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(temporizador);
  else { atualizar(); agendar(); }
});

render();
atualizar().then(agendar);
