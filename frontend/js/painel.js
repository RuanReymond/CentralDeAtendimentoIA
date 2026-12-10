const el = (id) => document.getElementById(id);

const INTERVALO_MS = window.INTERVALO_PAINEL_MS || 5000; // de quanto em quanto tempo busca tickets novos
const INTERVALO_MAX_MS = 30000;                          // espera máxima quando o servidor está fora

let tickets = [];
let ultimaResposta = "";      // JSON da última resposta, para só redesenhar quando algo mudou
let carregouAlgumaVez = false;
let falhasSeguidas = 0;
let carregando = false;
let temporizador = null;
let filtroCategoria = "todas";
const abertos = new Set();
const editando = new Map(); // lista:id -> rascunho da resposta em edição
const REVISAO_LABELS = { aprovado: "Aprovado", editado: "Editado", descartado: "Descartado" };

// ---------- utilitários ----------
function criar(tag, classe, texto) {
  const n = document.createElement(tag);
  if (classe) n.className = classe;
  if (texto !== undefined) n.textContent = texto;
  return n;
}

function formatarData(iso) {
  return new Date(iso).toLocaleString("pt-BR", { day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
}

function formatarHora(data) {
  return data.toLocaleTimeString("pt-BR");
}

function resumir(texto, limite = 60) {
  const t = texto.trim();
  return t.length > limite ? t.slice(0, limite - 3) + "..." : t;
}

function ponto(cor) {
  const p = criar("span", "ponto");
  if (cor) p.style.background = cor;
  else p.classList.add("pendente");
  return p;
}

// Ticket sem categoria (ou com categoria desconhecida) fica em "Sem categoria".
function chaveCategoria(t) { return CATEGORIAS[t.categoria] ? t.categoria : "sem_categoria"; }
function metaCategoria(chave) { return CATEGORIAS[chave] || SEM_CATEGORIA; }

function mostrarStatus(texto, erro) {
  const p = el("atualizacao");
  p.textContent = texto;
  p.classList.toggle("erro", erro);
}

function mostrarVazio(texto) {
  const v = el("vazio");
  v.hidden = false;
  v.textContent = texto;
}

function sincronizarRascunhos() {
  document.querySelectorAll("[data-review-editor]").forEach((editor) => {
    const chaveRevisao = editor.dataset.reviewEditor;
    if (chaveRevisao && editando.has(chaveRevisao)) editando.set(chaveRevisao, editor.value);
  });
}

async function executarRevisao(id, revisao, chaveRevisao = String(id)) {
  try {
    await revisarSugestao(id, revisao);
    editando.delete(chaveRevisao);
    mostrarStatus("Revisão registrada.", false);
    await atualizar();
  } catch (erro) {
    mostrarStatus(erro.message, true);
  }
}

async function executarCategoria(id, categoria) {
  try {
    await alterarCategoria(id, categoria);
    mostrarStatus("Categoria atualizada.", false);
    await atualizar();
  } catch (erro) {
    mostrarStatus(erro.message, true);
  }
}

function botaoRevisao(texto, classe, aoClicar) {
  const botao = criar("button", classe, texto);
  botao.type = "button";
  botao.addEventListener("click", aoClicar);
  return botao;
}

function renderRevisaoCategoria(t, prefixo = "") {
  const bloco = criar("div", "revisao-categoria");
  const idCampo = `${prefixo}categoria-ticket-${t.id}`;
  const rotulo = criar("label", "", "Categoria");
  rotulo.htmlFor = idCampo;

  const seletor = criar("select", "categoria-select");
  seletor.id = idCampo;
  seletor.setAttribute("aria-label", "Categoria do ticket");

  if (!t.categoria) {
    const vazio = criar("option", "", "Sem categoria");
    vazio.value = "";
    seletor.appendChild(vazio);
  }

  Object.entries(CATEGORIAS).forEach(([chave, meta]) => {
    const opcao = criar("option", "", meta.nome);
    opcao.value = chave;
    seletor.appendChild(opcao);
  });
  seletor.value = t.categoria && CATEGORIAS[t.categoria] ? t.categoria : "";

  const salvar = botaoRevisao("Salvar categoria", "botao-secundario", async () => {
    if (!seletor.value || !CATEGORIAS[seletor.value]) {
      mostrarStatus("Escolha uma categoria válida.", true);
      return;
    }
    await executarCategoria(t.id, seletor.value);
  });

  const meta = CATEGORIAS[t.categoria];
  const setor = criar("small", "nota", meta ? `Setor: ${meta.depto}` : "Setor: ainda não definido");
  bloco.append(rotulo, seletor, salvar, setor);
  return bloco;
}

function renderRevisaoHumana(t, prefixo = "") {
  const revisao = criar("div", "revisao-humana");
  const chaveRevisao = `${prefixo}${t.id}`;

  revisao.append(renderRevisaoCategoria(t, prefixo));

  if (t.revisaoAcao) {
    revisao.append(criar("small", "nota", `Revisão: ${REVISAO_LABELS[t.revisaoAcao] || t.revisaoAcao}`));
  }

  if (t.revisaoAcao === "descartado") {
    revisao.append(criar("p", "nota", "Sugestão descartada. A resposta original da IA fica preservada acima para auditoria; encaminhe para classificação manual."));
  }

  if (t.status !== "aguardando_revisao") return revisao;
  if (!t.respostaSugerida) return revisao;

  if (editando.has(chaveRevisao)) {
    const editor = criar("textarea", "revisao-editor", "");
    editor.value = editando.get(chaveRevisao) || "";
    editor.rows = 5;
    editor.maxLength = 1500;
    editor.dataset.reviewEditor = chaveRevisao;
    editor.setAttribute("aria-label", "Editar resposta sugerida");

    const salvar = botaoRevisao("Salvar edição", "botao-primario", async () => {
      const respostaFinal = editor.value.trim();
      if (!respostaFinal) { mostrarStatus("A resposta editada não pode ser vazia.", true); return; }
      if (respostaFinal.length > 1500) { mostrarStatus("A resposta editada pode ter no máximo 1500 caracteres.", true); return; }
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
    const acoes = criar("div", "review-actions");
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

// ---------- desenho da tela ----------
function renderDistribuicao(todos) {
  const chaves = [...Object.keys(CATEGORIAS), "sem_categoria"];
  const contagem = Object.fromEntries(chaves.map((c) => [c, 0]));
  todos.forEach((t) => { contagem[chaveCategoria(t)]++; });

  const urgentes = todos.filter((t) => t.prioridade === "urgente").length;
  const aguardandoCliente = todos.filter((t) => t.status === "aguardando_cliente").length;
  const pendentes = todos.filter((t) => chaveCategoria(t) === "sem_categoria" && t.status !== "aguardando_cliente").length;
  el("resumo").textContent = todos.length
    ? `${todos.length} ${todos.length === 1 ? "ticket" : "tickets"}, ${urgentes} ${urgentes === 1 ? "urgente" : "urgentes"}` +
      (pendentes ? `, ${pendentes} sem categoria` : "") +
      (aguardandoCliente ? `, ${aguardandoCliente} aguardando o cliente` : "")
    : "Nenhum ticket ainda.";

  const barra = el("barra");
  barra.replaceChildren();
  chaves.forEach((chave) => {
    const qtd = contagem[chave];
    if (!qtd) return;
    const meta = metaCategoria(chave);
    const seg = criar("div", "segmento");
    seg.style.width = (qtd / todos.length * 100) + "%";
    if (meta.cor) seg.style.background = meta.cor;
    else seg.classList.add("pendente");
    seg.title = `${meta.nome}: ${qtd}`;
    barra.appendChild(seg);
  });

  const legenda = el("legenda");
  legenda.replaceChildren();
  const itens = [["todas", "Todas", "#17324D", todos.length],
    ...chaves.map((c) => [c, metaCategoria(c).nome, metaCategoria(c).cor, contagem[c]])];
  itens.forEach(([chave, nome, cor, qtd]) => {
    const b = criar("button");
    b.type = "button";
    b.setAttribute("aria-pressed", String(filtroCategoria === chave));
    b.append(ponto(cor), criar("span", "", nome), criar("span", "qtd", String(qtd)));
    b.addEventListener("click", () => { filtroCategoria = chave; render(); });
    legenda.appendChild(b);
  });
}

function renderTabela(filtrados, {
  corpoId = "corpo",
  vazioId = "vazio",
  prefixo = "",
  mensagemVazio = "Nenhum ticket ainda. Envie uma mensagem pelo chat ou carregue os exemplos.",
} = {}) {
  const corpo = el(corpoId);
  corpo.replaceChildren();

  filtrados.forEach((t) => {
    const cat = metaCategoria(chaveCategoria(t));
    const tr = criar("tr");
    tr.appendChild(criar("td", "num", formatarProtocolo(t.id)));

    // Enquanto a IA não gera o assunto, mostra o começo da mensagem do cliente.
    const tdAssunto = criar("td");
    const btn = criar("button", "linha-toggle", t.assunto || resumir(t.mensagem));
    btn.type = "button";
    btn.setAttribute("aria-expanded", String(abertos.has(t.id)));
    tdAssunto.appendChild(btn);
    tr.appendChild(tdAssunto);

    const tdCat = criar("td");
    const spanCat = criar("span", "cat");
    spanCat.append(ponto(cat.cor), criar("span", "", cat.nome));
    tdCat.appendChild(spanCat);
    tr.appendChild(tdCat);

    const tdPrio = criar("td");
    tdPrio.appendChild(criar("span", "prio " + (t.prioridade || "indefinida"), PRIORIDADES[t.prioridade] || "Pendente"));
    tr.appendChild(tdPrio);

    tr.appendChild(criar("td", "", STATUS[t.status] || t.status));
    tr.appendChild(criar("td", "num", formatarData(t.criadoEm)));

    const detalhe = criar("tr", "detalhe");
    detalhe.hidden = !abertos.has(t.id);
    const td = criar("td");
    td.colSpan = 6;
    const grade = criar("div", "detalhe-grade");
    const a = criar("div"); a.append(criar("h2", "", "Mensagem do cliente"), criar("p", "", t.mensagem));
    const b = criar("div"); b.append(criar("h2", "", "Resposta sugerida"), criar("p", "", t.respostaSugerida || (t.status === "aguardando_cliente" ? "Sem sugestão: a IA não entendeu a mensagem." : "Ainda não disponível.")));
    if (t.respostaFinal) {
      b.append(criar("h2", "", "Resposta final"), criar("p", "resposta-final", t.respostaFinal));
    }
    b.append(renderRevisaoHumana(t, prefixo));
    if (!t.erroIa && t.status !== "aguardando_ia") {
      if (t.tentativasFila > 0) {
        b.append(criar("small", "nota", `Esperou na fila ${t.tentativasFila} ${t.tentativasFila === 1 ? "vez" : "vezes"} até a IA voltar.`));
      } else if (t.tentativasIa > 1) {
        b.append(criar("small", "nota", `A IA acertou na tentativa ${t.tentativasIa}.`));
      }
    }
    grade.append(a, b);

    // A IA não entendeu a mensagem: explica o que aconteceu e o que o cliente recebeu.
    if (t.status === "aguardando_cliente") {
      const c = criar("div");
      c.append(
        criar("h2", "", "A IA não entendeu a mensagem"),
        criar("p", "", "O cliente recebeu um pedido para descrever o problema novamente. Quando ele responder, um novo ticket será criado.")
      );
      grade.append(c);
    }

    // Ticket na fila: mostra por que está esperando e quando será tentado de novo.
    if (t.status === "aguardando_ia") {
      const hora = t.proximaTentativaEm ? formatarHora(new Date(t.proximaTentativaEm)) : "em breve";
      const vezes = `${t.tentativasFila} ${t.tentativasFila === 1 ? "vez" : "vezes"}`;
      const c = criar("div");
      c.append(
        criar("h2", "", "Aguardando a IA voltar"),
        criar("p", "", `${t.erroIa || ""} Próxima tentativa às ${hora}. Já voltou para a fila ${vezes}.`)
      );
      grade.append(c);
    // Quando a IA falhou de vez, mostra por quê e o que ela respondeu (para investigar ou resolver na mão).
    } else if (t.erroIa && t.revisaoAcao !== "descartado") {
      const plural = t.tentativasIa === 1 ? "chamada" : "chamadas";
      const c = criar("div"); c.append(criar("h2", "", `Motivo da falha (${t.tentativasIa} ${plural} à IA)`), criar("p", "", t.erroIa));
      const d = criar("div"); d.append(criar("h2", "", "Última resposta bruta da IA"), criar("pre", "", t.respostaBrutaIa || "(a IA não chegou a responder)"));
      grade.append(c, d);
    }
    td.appendChild(grade);
    detalhe.appendChild(td);

    btn.addEventListener("click", () => {
      const abrir = detalhe.hidden;
      detalhe.hidden = !abrir;
      btn.setAttribute("aria-expanded", String(abrir));
      if (abrir) abertos.add(t.id); else abertos.delete(t.id);
    });

    corpo.append(tr, detalhe);
  });

  if (filtrados.length) {
    el(vazioId).hidden = true;
  } else {
    const vazio = el(vazioId);
    vazio.hidden = false;
    vazio.textContent = tickets.length
      ? mensagemVazio
      : "Nenhum ticket ainda. Envie uma mensagem pelo chat ou carregue os exemplos.";
  }
}

function temMensagemParaResponder(t) {
  return Boolean((t.respostaSugerida || "").trim() || (t.respostaFinal || "").trim());
}

function ticketPrecisaRevisao(t) {
  // A IA não entendeu e já pediu ao cliente que explique de novo: não há nada para a equipe revisar até ele responder.
  if (t.status === "aguardando_cliente") return false;
  return !t.categoria || t.categoria === "outros" || !temMensagemParaResponder(t);
}

function render() {
  sincronizarRascunhos();
  const prio = el("filtro-prioridade").value;
  const prioRevisados = el("filtro-prioridade-ia").value;
  const relevantes = tickets.filter(ticketPrecisaRevisao);
  const filtrados = relevantes.filter((t) =>
    (filtroCategoria === "todas" || chaveCategoria(t) === filtroCategoria) &&
    (prio === "todas" || t.prioridade === prio));
  const revisadosPelaIa = tickets.filter((t) => prioRevisados === "todas" || t.prioridade === prioRevisados);

  renderDistribuicao(tickets);
  renderTabela(filtrados, {
    corpoId: "corpo",
    vazioId: "vazio",
    prefixo: "revisao-",
    mensagemVazio: "Nenhum caso pendente nesta lista. Escolha outra categoria/prioridade ou remova filtros.",
  });
  renderTabela(revisadosPelaIa, {
    corpoId: "corpo-revisados",
    vazioId: "vazio-revisados",
    prefixo: "ia-",
    mensagemVazio: "Nenhum ticket com essa prioridade.",
  });
}

// ---------- situação da IA (circuit breaker e fila) ----------
function descreverStatusIa(s) {
  const fila = s.fila.aguardando;
  const naFila = fila ? ` ${fila} ${fila === 1 ? "ticket aguarda" : "tickets aguardam"} na fila.` : "";
  const queda = s.simulacao && s.simulacao.quedaRestanteSegundos > 0
    ? ` Queda simulada: ${s.simulacao.quedaRestanteSegundos}s restantes.` : "";

  if (s.circuito.estado === "aberto") {
    return { classe: "aberto", texto: `IA indisponível: o circuit breaker está aberto e testa de novo em ${s.circuito.reabreEmSegundos}s.${naFila}${queda}` };
  }
  if (s.circuito.estado === "meio_aberto") {
    return { classe: "meio_aberto", texto: `Testando se a IA voltou...${naFila}${queda}` };
  }
  if (fila || queda) {
    return { classe: "atencao", texto: `IA operando, com atenção.${naFila}${queda}` };
  }
  return { classe: "fechado", texto: "IA operando normalmente." };
}

async function atualizarStatusIa() {
  const bloco = el("status-ia");
  try {
    const s = await lerStatusIa();
    const { classe, texto } = descreverStatusIa(s);
    bloco.className = "status-ia " + classe;
    el("status-ia-texto").textContent = texto;
    el("acoes-ia").hidden = !s.simulavel;
    bloco.hidden = false;
  } catch (erro) {
    bloco.hidden = true; // servidor antigo ou fora do ar: o aviso principal já cobre
  }
}

// ---------- atualização periódica (polling) ----------
// Cada ciclo agenda o próximo só quando termina, então requisições nunca se sobrepõem.
// Com o servidor fora do ar a espera dobra (5s, 10s, 20s, 30s...) e volta ao normal ao reconectar.
function proximoIntervalo() {
  return Math.min(INTERVALO_MS * 2 ** falhasSeguidas, INTERVALO_MAX_MS);
}

function agendar() {
  clearTimeout(temporizador);
  if (document.hidden) return; // aba em segundo plano: não consulta o servidor
  temporizador = setTimeout(atualizar, proximoIntervalo());
}

async function atualizar() {
  if (carregando) return;
  carregando = true;
  clearTimeout(temporizador);
  try {
    const dados = await lerTickets();
    carregouAlgumaVez = true;
    falhasSeguidas = 0;
    const json = JSON.stringify(dados);
    if (json !== ultimaResposta) { // só redesenha se algo mudou
      ultimaResposta = json;
      tickets = [...dados].sort((x, y) => new Date(y.criadoEm) - new Date(x.criadoEm));
      render();
    }
    mostrarStatus(`Atualizado às ${formatarHora(new Date())}. Verificando novidades a cada ${INTERVALO_MS / 1000}s.`, false);
    await atualizarStatusIa();
  } catch (erro) {
    falhasSeguidas++;
    const espera = Math.round(proximoIntervalo() / 1000);
    if (carregouAlgumaVez) {
      mostrarStatus(`${erro.message} Mostrando os últimos dados recebidos. Nova tentativa em ${espera}s.`, true);
    } else {
      mostrarStatus(`${erro.message} Nova tentativa em ${espera}s.`, true);
      mostrarVazio("Não foi possível carregar os tickets. Confira se o backend está rodando.");
    }
  } finally {
    carregando = false;
    agendar();
  }
}

document.addEventListener("visibilitychange", () => {
  if (document.hidden) clearTimeout(temporizador);
  else atualizar(); // ao voltar para a aba, atualiza na hora
});

// ---------- eventos ----------
el("filtro-prioridade").addEventListener("change", render);
el("filtro-prioridade-ia").addEventListener("change", render);

el("btn-exemplos").addEventListener("click", async () => {
  if (!confirm(`Isso cria ${EXEMPLOS.length} tickets de exemplo no banco de dados. Continuar?`)) return;
  const botao = el("btn-exemplos");
  botao.disabled = true;
  try {
    for (const mensagem of EXEMPLOS) await criarTicket(mensagem); // em sequência, para manter a ordem
  } catch (erro) {
    mostrarStatus(erro.message, true);
  } finally {
    botao.disabled = false;
    atualizar();
  }
});

el("btn-queda").addEventListener("click", async () => {
  try { await simularQueda(30); } catch (erro) { mostrarStatus(erro.message, true); }
  atualizar();
});

el("btn-restaurar").addEventListener("click", async () => {
  try { await restaurarIa(); } catch (erro) { mostrarStatus(erro.message, true); }
  atualizar();
});

mostrarVazio("Carregando tickets...");
atualizar();