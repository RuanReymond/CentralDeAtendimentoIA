import "dotenv/config";

// Lê um número inteiro >= 0 do ambiente; se estiver vazio ou inválido, usa o padrão.
function inteiroNaoNegativo(valor: string | undefined, padrao: number): number {
  const numero = Number(valor);
  return valor !== undefined && valor !== "" && Number.isInteger(numero) && numero >= 0 ? numero : padrao;
}

// Igual, mas exige >= 1 (limites e intervalos que não podem ser zero).
function inteiroPositivo(valor: string | undefined, padrao: number): number {
  const numero = inteiroNaoNegativo(valor, 0);
  return numero >= 1 ? numero : padrao;
}

export const config = {
  port: Number(process.env.PORT) || 3000,
  corsOrigins: (process.env.CORS_ORIGIN ?? "http://localhost:5500,http://127.0.0.1:5500")
    .split(",")
    .map((origem) => origem.trim())
    .filter(Boolean),
  // Sem DATABASE_URL o servidor usa o armazenamento em memória.
  databaseUrl: process.env.DATABASE_URL || undefined,
  ia: {
    provider: process.env.IA_PROVIDER || "mock",
    timeoutMs: Number(process.env.IA_TIMEOUT_MS) || 8000,
    maxRetentativas: inteiroNaoNegativo(process.env.IA_MAX_RETENTATIVAS, 2),
    // IA fora do ar: retentativas imediatas, circuit breaker e fila (etapa 7)
    retentativasRede: inteiroNaoNegativo(process.env.IA_RETENTATIVAS_REDE, 2),
    esperaBaseMs: inteiroPositivo(process.env.IA_ESPERA_BASE_MS, 500),
    cbLimiteFalhas: inteiroPositivo(process.env.IA_CB_LIMITE_FALHAS, 5),
    cbEsperaMs: inteiroPositivo(process.env.IA_CB_ESPERA_MS, 30_000),
    filaIntervaloMs: inteiroPositivo(process.env.IA_FILA_INTERVALO_MS, 2_000),
    filaEsperaBaseMs: inteiroPositivo(process.env.IA_FILA_ESPERA_BASE_MS, 5_000),
    filaEsperaMaxMs: inteiroPositivo(process.env.IA_FILA_ESPERA_MAX_MS, 60_000),
    filaMaxTentativas: inteiroPositivo(process.env.IA_FILA_MAX_TENTATIVAS, 8),
    filaIdadeMaxMs: inteiroPositivo(process.env.IA_FILA_IDADE_MAX_MS, 600_000),
    recuperarRecebidoAposMs: inteiroPositivo(process.env.IA_RECUPERAR_APOS_MS, 60_000),
    geminiApiKey: process.env.GEMINI_API_KEY?.trim() || undefined,
    geminiModel: process.env.GEMINI_MODEL?.trim() || "",
    mockModo: process.env.IA_MOCK_MODO || "normal",
    mockLatenciaMs: Number(process.env.IA_MOCK_LATENCIA_MS ?? 300),
  },
};