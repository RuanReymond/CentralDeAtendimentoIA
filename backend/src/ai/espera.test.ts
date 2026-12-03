import { describe, expect, it } from "vitest";
import { calcularEspera } from "./espera";

describe("calcularEspera (espera crescente)", () => {
  it("dobra a cada tentativa (sem sorteio: aleatorio = 1)", () => {
    const esperas = [0, 1, 2, 3, 4].map((i) => calcularEspera(i, 500, 60_000, () => 1));
    expect(esperas).toEqual([500, 1000, 2000, 4000, 8000]);
  });

  it("nunca passa do teto", () => {
    const esperas = [0, 1, 2, 3, 4].map((i) => calcularEspera(i, 500, 3000, () => 1));
    expect(esperas).toEqual([500, 1000, 2000, 3000, 3000]);
  });

  it("o sorteio só reduz o valor, até a metade", () => {
    expect(calcularEspera(0, 500, 60_000, () => 0)).toBe(250);
    expect(calcularEspera(2, 500, 60_000, () => 0)).toBe(1000);
    expect(calcularEspera(2, 500, 60_000, () => 0.5)).toBe(1500);
  });

  it("com sorteio de verdade, fica sempre entre metade e o valor inteiro", () => {
    for (let i = 0; i < 300; i++) {
      const espera = calcularEspera(3, 500, 60_000);
      expect(espera).toBeGreaterThanOrEqual(2000);
      expect(espera).toBeLessThanOrEqual(4000);
    }
  });
});
