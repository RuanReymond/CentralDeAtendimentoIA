import { describe, expect, it } from "vitest";
import { formatoTokenValido, gerarTokenCliente, hashTokenCliente } from "./token-cliente";

describe("token do cliente", () => {
  it("tem 43 caracteres url-safe e nunca se repete", () => {
    const tokens = new Set(Array.from({ length: 200 }, gerarTokenCliente));
    expect(tokens.size).toBe(200);
    for (const token of tokens) expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it("o hash é determinístico, tem 64 caracteres hexadecimais e não revela o token", () => {
    const token = gerarTokenCliente();
    expect(hashTokenCliente(token)).toBe(hashTokenCliente(token));
    expect(hashTokenCliente(token)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashTokenCliente(token)).not.toContain(token);
    expect(hashTokenCliente(token)).not.toBe(hashTokenCliente(gerarTokenCliente()));
  });

  it.each([undefined, null, 123, "", "curto", "a".repeat(42), "a".repeat(44), "a".repeat(42) + "!", "a".repeat(42) + " "])(
    "formato inválido é recusado: %s",
    (valor) => expect(formatoTokenValido(valor)).toBe(false),
  );

  it("aceita um token gerado", () => expect(formatoTokenValido(gerarTokenCliente())).toBe(true));
});
