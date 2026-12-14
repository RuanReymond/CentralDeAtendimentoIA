import "dotenv/config";
import { randomUUID } from "node:crypto";
import { promises as fs } from "node:fs";
import path from "node:path";
import { Pool } from "pg";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { CATEGORIAS } from "../tickets/ticket.types";
import { migrar } from "./migrar";
import { PgTicketRepository } from "./pg-ticket.repository";

const url = process.env.DATABASE_URL;

// Sem DATABASE_URL configurada, estes testes são pulados.
describe.skipIf(!url)("PgTicketRepository (PostgreSQL real)", () => {
  const schema = `teste_${randomUUID().replace(/-/g, "")}`;
  let admin: Pool;
  let pool: Pool;
  let repo: PgTicketRepository;

  beforeAll(async () => {
    // Cada execução cria um schema próprio e o apaga no final.
    admin = new Pool({ connectionString: url });
    await admin.query(`CREATE SCHEMA ${schema}`);
    pool = new Pool({ connectionString: url, options: `-c search_path=${schema}` });
    await migrar(pool);
    repo = new PgTicketRepository(pool);
  });

  afterAll(async () => {
    await pool?.end();
    await admin?.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    await admin?.end();
  });

  it("aplica a migração uma única vez", async () => {
    expect(await migrar(pool)).toEqual([]);
  });

  it("os departamentos do banco batem com as categorias do código", async () => {
    const { rows } = await pool.query<{ codigo: string }>("SELECT codigo FROM departamentos");
    expect(rows.map((r) => r.codigo).sort()).toEqual([...CATEGORIAS].sort());
  });

  it("cria ticket 'recebido' sem classificação", async () => {
    const ticket = await repo.criar({ mensagem: "Fui cobrado duas vezes" });
    expect(ticket).toMatchObject({
      mensagem: "Fui cobrado duas vezes",
      status: "recebido",
      categoria: null,
      prioridade: null,
      assunto: null,
      respostaSugerida: null,
    });
    expect(new Date(ticket.criadoEm).toString()).not.toBe("Invalid Date");
  });

  it("lista do mais recente para o mais antigo e busca por id", async () => {
    const a = await repo.criar({ mensagem: "primeiro" });
    const b = await repo.criar({ mensagem: "segundo" });

    const lista = await repo.listar();
    expect(lista.findIndex((t) => t.id === b.id)).toBeLessThan(lista.findIndex((t) => t.id === a.id));
    expect((await repo.buscarPorId(a.id))?.mensagem).toBe("primeiro");
    expect(await repo.buscarPorId(999999)).toBeUndefined();
  });

  it("o banco recusa valores fora do contrato", async () => {
    await expect(pool.query("INSERT INTO tickets (mensagem, status) VALUES ('x', 'inventado')")).rejects.toThrow();
    await expect(pool.query("INSERT INTO tickets (mensagem, prioridade) VALUES ('x', 'critica')")).rejects.toThrow();
    await expect(pool.query("INSERT INTO tickets (mensagem, categoria) VALUES ('x', 'rh')")).rejects.toThrow();
    await expect(pool.query("INSERT INTO tickets (mensagem) VALUES ('')")).rejects.toThrow();
  });

  it("aplicarClassificacao grava os campos da IA e muda o status", async () => {
    const criado = await repo.criar({ mensagem: "Fui cobrado duas vezes" });
    const atualizado = await repo.aplicarClassificacao(
      criado.id,
      { categoria: "financeiro", prioridade: "urgente", assunto: "Cobrança duplicada", respostaSugerida: "Vamos verificar." },
      2,
    );
    expect(atualizado).toMatchObject({
      id: criado.id,
      categoria: "financeiro",
      prioridade: "urgente",
      assunto: "Cobrança duplicada",
      respostaSugerida: "Vamos verificar.",
      status: "aguardando_revisao",
      tentativasIa: 2,
      erroIa: null,
      respostaBrutaIa: null,
    });
    expect((await repo.buscarPorId(criado.id))?.categoria).toBe("financeiro");
  });

  it("atualizarStatus muda só o status; ids inexistentes devolvem undefined", async () => {
    const criado = await repo.criar({ mensagem: "teste de status" });
    const atualizado = await repo.atualizarStatus(criado.id, "classificacao_manual");
    expect(atualizado).toMatchObject({ status: "classificacao_manual", categoria: null });

    expect(await repo.atualizarStatus(999999, "respondido")).toBeUndefined();
    expect(
      await repo.aplicarClassificacao(999999, { categoria: "outros", prioridade: "baixa", assunto: "abc", respostaSugerida: "x" }, 1),
    ).toBeUndefined();
    expect(await repo.enviarParaClassificacaoManual(999999, { erro: "x", respostaBruta: null, tentativas: 1 })).toBeUndefined();
  });

  it("enviarParaClassificacaoManual guarda o motivo, a resposta bruta e as tentativas", async () => {
    const criado = await repo.criar({ mensagem: "ticket com falha" });
    const atualizado = await repo.enviarParaClassificacaoManual(criado.id, {
      erro: "json_invalido: a resposta não é um JSON válido",
      respostaBruta: '{"categoria": "finan',
      tentativas: 3,
    });
    expect(atualizado).toMatchObject({
      status: "classificacao_manual",
      categoria: null,
      tentativasIa: 3,
      erroIa: "json_invalido: a resposta não é um JSON válido",
      respostaBrutaIa: '{"categoria": "finan',
    });
    expect((await repo.buscarPorId(criado.id))?.respostaBrutaIa).toBe('{"categoria": "finan');
  });

  it("uma classificação bem-sucedida limpa o erro e a resposta bruta de uma falha anterior", async () => {
    const criado = await repo.criar({ mensagem: "falhou e depois foi classificado" });
    await repo.enviarParaClassificacaoManual(criado.id, { erro: "timeout", respostaBruta: "lixo", tentativas: 1 });
    const depois = await repo.aplicarClassificacao(
      criado.id,
      { categoria: "outros", prioridade: "baixa", assunto: "Assunto", respostaSugerida: "Resposta" },
      1,
    );
    expect(depois).toMatchObject({ status: "aguardando_revisao", erroIa: null, respostaBrutaIa: null });
  });

  it("aplica as migrações uma única vez e novos tickets começam com 0 tentativas", async () => {
    const { rows } = await pool.query<{ nome: string }>("SELECT nome FROM _migracoes ORDER BY nome");
    expect(rows.map((r) => r.nome)).toEqual(["001_inicial.sql", "002_resposta_bruta_ia.sql", "003_fila_ia.sql", "004_revisao_humana.sql", "005_aguardando_cliente.sql", "006_token_cliente.sql"]);
    expect((await repo.criar({ mensagem: "novo" })).tentativasIa).toBe(0);
  });

  it("atualizarCategoria troca categoria/setor sem apagar resposta nem revisão", async () => {
    const criado = await repo.criar({ mensagem: "categoria para revisar" });
    await repo.aplicarClassificacao(
      criado.id,
      { categoria: "outros", prioridade: "media", assunto: "Ajuda", respostaSugerida: "Resposta da IA" },
      1,
    );
    await repo.registrarRevisao(criado.id, {
      respostaFinal: "Resposta final",
      revisaoAcao: "editado",
      revisadoEm: new Date(),
      sugestaoAlterada: true,
      status: "respondido",
      erroIa: null,
    });

    const atualizado = await repo.atualizarCategoria(criado.id, "entrega");
    expect(atualizado).toMatchObject({
      categoria: "entrega",
      respostaSugerida: "Resposta da IA",
      respostaFinal: "Resposta final",
      revisaoAcao: "editado",
      sugestaoAlterada: true,
      status: "respondido",
    });
  });

  it("registrarRevisao guarda ação, resposta final, alteração e preserva sugestão original", async () => {
    const criado = await repo.criar({ mensagem: "resposta para revisar" });
    await repo.aplicarClassificacao(
      criado.id,
      { categoria: "suporte_tecnico", prioridade: "media", assunto: "Ajuda", respostaSugerida: "Resposta da IA" },
      1,
    );

    const revisado = await repo.registrarRevisao(criado.id, {
      respostaFinal: "Resposta alterada pelo funcionário",
      revisaoAcao: "editado",
      revisadoEm: new Date("2026-12-08T12:00:00.000Z"),
      sugestaoAlterada: true,
      status: "respondido",
      erroIa: null,
    });

    expect(revisado).toMatchObject({
      respostaSugerida: "Resposta da IA",
      respostaFinal: "Resposta alterada pelo funcionário",
      revisaoAcao: "editado",
      revisadoEm: "2026-12-08T12:00:00.000Z",
      sugestaoAlterada: true,
      status: "respondido",
    });
  });

  it("enviarParaFila coloca o ticket em 'aguardando_ia' e soma as chamadas feitas à IA", async () => {
    const criado = await repo.criar({ mensagem: "IA fora do ar" });
    const quando = new Date(Date.now() + 5000);
    const naFila = await repo.enviarParaFila(criado.id, { erro: "provedor_indisponivel: 503", chamadas: 2, tentativasFila: 1, proximaTentativaEm: quando });
    expect(naFila).toMatchObject({
      status: "aguardando_ia",
      categoria: null,
      tentativasIa: 2,
      tentativasFila: 1,
      erroIa: "provedor_indisponivel: 503",
      proximaTentativaEm: quando.toISOString(),
    });

    const outraVez = await repo.enviarParaFila(criado.id, { erro: "timeout: x", chamadas: 1, tentativasFila: 2, proximaTentativaEm: quando });
    expect(outraVez).toMatchObject({ tentativasIa: 3, tentativasFila: 2 });
    expect(await repo.enviarParaFila(999999, { erro: "x", chamadas: 1, tentativasFila: 1, proximaTentativaEm: quando })).toBeUndefined();
  });

  it("classificar um ticket da fila limpa a espera e mantém o histórico de tentativas", async () => {
    const criado = await repo.criar({ mensagem: "vai esperar e depois ser classificado" });
    await repo.enviarParaFila(criado.id, { erro: "timeout: x", chamadas: 2, tentativasFila: 1, proximaTentativaEm: new Date() });
    const depois = await repo.aplicarClassificacao(criado.id, { categoria: "entrega", prioridade: "alta", assunto: "Pedido", respostaSugerida: "Ok" }, 1);
    expect(depois).toMatchObject({ status: "aguardando_revisao", erroIa: null, proximaTentativaEm: null, tentativasIa: 3, tentativasFila: 1 });
  });

  it("listarParaProcessar devolve só o que já pode ser tentado, do mais antigo para o mais novo", async () => {
    const agora = new Date();
    const passado1 = new Date(agora.getTime() - 3000);
    const passado2 = new Date(agora.getTime() - 1000);
    const futuro = new Date(agora.getTime() + 60_000);

    const a = await repo.criar({ mensagem: "fila: pronto, mais novo" });
    const b = await repo.criar({ mensagem: "fila: pronto, mais antigo" });
    const c = await repo.criar({ mensagem: "fila: ainda não é hora" });
    const d = await repo.criar({ mensagem: "classificado: não entra" });
    await repo.enviarParaFila(a.id, { erro: "x", chamadas: 1, tentativasFila: 1, proximaTentativaEm: passado2 });
    await repo.enviarParaFila(b.id, { erro: "x", chamadas: 1, tentativasFila: 1, proximaTentativaEm: passado1 });
    await repo.enviarParaFila(c.id, { erro: "x", chamadas: 1, tentativasFila: 1, proximaTentativaEm: futuro });
    await repo.aplicarClassificacao(d.id, { categoria: "outros", prioridade: "baixa", assunto: "abc", respostaSugerida: "x" }, 1);

    // "recebidoAntesDe" no passado distante: nenhum ticket 'recebido' é considerado esquecido
    const prontos = await repo.listarParaProcessar(agora, new Date(0), 50);
    const ids = prontos.map((t) => t.id);
    expect(ids).toContain(a.id);
    expect(ids).toContain(b.id);
    expect(ids).not.toContain(c.id);
    expect(ids).not.toContain(d.id);
    expect(ids.indexOf(b.id)).toBeLessThan(ids.indexOf(a.id));
    expect((await repo.listarParaProcessar(agora, new Date(0), 1))).toHaveLength(1); // respeita o limite
  });

  it("listarParaProcessar também devolve tickets esquecidos em 'recebido'", async () => {
    const esquecido = await repo.criar({ mensagem: "ficou parado em recebido" });

    // "criado_em" é gravado com o relógio do SERVIDOR do banco. Se o relógio deste computador estiver
    // alguns segundos atrasado em relação a ele (comum com um banco na nuvem), comparar com Date.now()
    // faria o teste falhar sem haver erro no código. Por isso usamos a hora do próprio banco como referência.
    const { rows } = await pool.query<{ agora: Date }>("SELECT now() AS agora");
    const horaDoBanco = rows[0].agora;
    const depois = new Date(horaDoBanco.getTime() + 1000);

    expect((await repo.listarParaProcessar(horaDoBanco, depois, 50)).map((t) => t.id)).toContain(esquecido.id);
    expect((await repo.listarParaProcessar(horaDoBanco, new Date(0), 50)).map((t) => t.id)).not.toContain(esquecido.id);
  });

  it("contarAguardandoIa conta só os tickets na fila", async () => {
    const antes = await repo.contarAguardandoIa();
    const t = await repo.criar({ mensagem: "para contar" });
    expect(await repo.contarAguardandoIa()).toBe(antes);
    await repo.enviarParaFila(t.id, { erro: "x", chamadas: 1, tentativasFila: 1, proximaTentativaEm: new Date() });
    expect(await repo.contarAguardandoIa()).toBe(antes + 1);
    await repo.atualizarStatus(t.id, "classificacao_manual");
    expect(await repo.contarAguardandoIa()).toBe(antes);
  });

  it("pedirEsclarecimento deixa o ticket aguardando o cliente, com o pedido como resposta e sem categoria", async () => {
    const t = await repo.criar({ mensagem: "asdfgh" });
    const depois = await repo.pedirEsclarecimento(t.id, { assunto: "Mensagem não compreendida", resposta: "Pode descrever novamente?", tentativas: 1 });
    expect(depois).toMatchObject({
      status: "aguardando_cliente",
      categoria: null,
      prioridade: null,
      assunto: "Mensagem não compreendida",
      respostaSugerida: null,
      respostaFinal: "Pode descrever novamente?",
      revisaoAcao: null,
      tentativasIa: 1,
      erroIa: null,
    });
    expect(await repo.pedirEsclarecimento(999_999, { assunto: "x", resposta: "y", tentativas: 1 })).toBeUndefined();
  });

  it("o banco aceita o status aguardando_cliente e continua recusando status inventados", async () => {
    await expect(pool.query("INSERT INTO tickets (mensagem, status) VALUES ('x', 'aguardando_cliente')")).resolves.toBeDefined();
    await expect(pool.query("INSERT INTO tickets (mensagem, status) VALUES ('x', 'inventado')")).rejects.toThrow();
  });

  it("a migração 005 preserva tickets que já existiam em outros status", async () => {
    const outroSchema = `teste_${randomUUID().replace(/-/g, "")}`;
    await admin.query(`CREATE SCHEMA ${outroSchema}`);
    const outroPool = new Pool({ connectionString: url, options: `-c search_path=${outroSchema}` });
    try {
      // banco "antigo": só as migrações 001 a 004, com tickets em vários status
      const pasta = path.join(__dirname, "migrations");
      const antigas = (await fs.readdir(pasta)).filter((a) => a.endsWith(".sql") && a < "005").sort();
      for (const arquivo of antigas) await outroPool.query(await fs.readFile(path.join(pasta, arquivo), "utf8"));
      await outroPool.query("INSERT INTO tickets (mensagem, status) VALUES ('a', 'respondido'), ('b', 'aguardando_revisao'), ('c', 'classificacao_manual')");

      await outroPool.query(await fs.readFile(path.join(pasta, "005_aguardando_cliente.sql"), "utf8"));

      const { rows } = await outroPool.query<{ status: string }>("SELECT status FROM tickets ORDER BY id");
      expect(rows.map((r) => r.status)).toEqual(["respondido", "aguardando_revisao", "classificacao_manual"]);
      await expect(outroPool.query("INSERT INTO tickets (mensagem, status) VALUES ('d', 'aguardando_cliente')")).resolves.toBeDefined();
    } finally {
      await outroPool.end();
      await admin.query(`DROP SCHEMA IF EXISTS ${outroSchema} CASCADE`);
    }
  });

  it("guarda só o hash do token e só devolve o ticket para quem tem o hash certo", async () => {
    const t = await repo.criar({ mensagem: "oi", tokenClienteHash: "a".repeat(64) });
    expect(await repo.buscarPorToken(t.id, "a".repeat(64))).toMatchObject({ id: t.id, mensagem: "oi" });
    expect(await repo.buscarPorToken(t.id, "b".repeat(64))).toBeUndefined();
    expect(await repo.buscarPorToken(999_999, "a".repeat(64))).toBeUndefined();
    expect(JSON.stringify(t)).not.toContain("a".repeat(64)); // o hash nunca sai no ticket devolvido pela API
  });

  it("ticket sem token (criado antes da migração 006) não pode ser acessado pelo cliente", async () => {
    const t = await repo.criar({ mensagem: "antigo" });
    expect(await repo.buscarPorToken(t.id, "")).toBeUndefined();
    expect(await repo.buscarPorToken(t.id, "a".repeat(64))).toBeUndefined();
    await expect(pool.query("SELECT token_cliente_hash FROM tickets WHERE id = $1", [t.id])).resolves.toMatchObject({ rows: [{ token_cliente_hash: null }] });
  });
});
