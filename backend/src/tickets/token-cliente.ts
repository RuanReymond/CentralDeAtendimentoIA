import { createHash, randomBytes } from "node:crypto";

// Chave de acesso do cliente ao SEU ticket. É gerada no servidor ao criar o ticket, devolvida uma única vez
// na resposta do POST /tickets e guardada só no navegador de quem abriu o atendimento. O banco guarda apenas
// o hash (SHA-256), então um vazamento do banco não entrega acesso aos tickets.
export const HEADER_TOKEN_CLIENTE = "x-token-cliente";

// 32 bytes aleatórios em base64url = 43 caracteres: impossível de adivinhar.
const FORMATO_TOKEN = /^[A-Za-z0-9_-]{43}$/;

export function gerarTokenCliente(): string {
  return randomBytes(32).toString("base64url");
}

export function formatoTokenValido(token: unknown): token is string {
  return typeof token === "string" && FORMATO_TOKEN.test(token);
}

export function hashTokenCliente(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
