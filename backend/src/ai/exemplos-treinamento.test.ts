import { describe, expect, it } from "vitest";
import { CATEGORIAS, PRIORIDADES } from "../tickets/ticket.types";
import { EXEMPLOS_TREINAMENTO } from "./exemplos-treinamento";

describe("EXEMPLOS_TREINAMENTO", () => {
  it("contém os 50 exemplos normalizados, numerados, sem perda de conteúdo", () => {
    expect(EXEMPLOS_TREINAMENTO).toHaveLength(50);
    expect(EXEMPLOS_TREINAMENTO.map((e) => e.numero)).toEqual(Array.from({ length: 50 }, (_, i) => i + 1));
    expect(new Set(EXEMPLOS_TREINAMENTO.map((e) => e.mensagem)).size).toBe(50);
    for (const exemplo of EXEMPLOS_TREINAMENTO) {
      expect(exemplo.assunto.trim().length).toBeGreaterThanOrEqual(3);
      expect(exemplo.assunto.length).toBeLessThanOrEqual(120);
      expect(exemplo.mensagem.trim().length).toBeGreaterThan(0);
    }
  });

  it("usa somente categorias e prioridades permitidas e preserva distribuição original", () => {
    const categorias = Object.fromEntries(CATEGORIAS.map((c) => [c, 0]));
    const prioridades = Object.fromEntries(PRIORIDADES.map((p) => [p, 0]));
    for (const exemplo of EXEMPLOS_TREINAMENTO) {
      expect(CATEGORIAS).toContain(exemplo.categoria);
      expect(PRIORIDADES).toContain(exemplo.prioridade);
      categorias[exemplo.categoria]++;
      prioridades[exemplo.prioridade]++;
    }
    expect(categorias).toEqual({ financeiro: 14, suporte_tecnico: 16, comercial: 10, entrega: 8, outros: 2 });
    expect(prioridades).toEqual({ urgente: 1, alta: 19, media: 19, baixa: 11 });
  });
});
