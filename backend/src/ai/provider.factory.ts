import { config } from "../config";
import type { AiProvider } from "./ai.provider";
import { GeminiProvider } from "./gemini.provider";
import { ehModoMock, MockProvider, MODOS_MOCK } from "./mock.provider";

export function criarProvider(): AiProvider {
  const { provider, mockModo, mockLatenciaMs, geminiApiKey, geminiModel } = config.ia;

  if (provider === "mock") {
    if (!ehModoMock(mockModo)) {
      throw new Error(`IA_MOCK_MODO inválido: "${mockModo}". Use um destes: ${MODOS_MOCK.join(", ")}`);
    }
    return new MockProvider({ modo: mockModo, latenciaMs: mockLatenciaMs });
  }

  if (provider === "gemini") {
    if (!geminiApiKey) throw new Error("GEMINI_API_KEY é obrigatória quando IA_PROVIDER=gemini.");
    if (!geminiModel) throw new Error("GEMINI_MODEL é obrigatória quando IA_PROVIDER=gemini.");
    return new GeminiProvider({ apiKey: geminiApiKey, model: geminiModel });
  }

  throw new Error(`IA_PROVIDER desconhecido: "${provider}". Use "mock" ou "gemini".`);
}
