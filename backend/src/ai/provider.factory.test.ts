import { afterEach, describe, expect, it } from "vitest";
import { config } from "../config";
import { GeminiProvider } from "./gemini.provider";
import { MockProvider } from "./mock.provider";
import { criarProvider } from "./provider.factory";

const original = { ...config.ia };

afterEach(() => {
  Object.assign(config.ia, original);
});

describe("criarProvider", () => {
  it("mantém o provedor simulado como padrão", () => {
    config.ia.provider = "mock";
    config.ia.mockModo = "normal";
    expect(criarProvider()).toBeInstanceOf(MockProvider);
  });

  it("seleciona Gemini pela mesma interface quando chave e modelo estão configurados", () => {
    config.ia.provider = "gemini";
    config.ia.geminiApiKey = "chave-de-teste";
    config.ia.geminiModel = "gemini-teste";

    const provider = criarProvider();

    expect(provider).toBeInstanceOf(GeminiProvider);
    expect(provider.nome).toBe("gemini");
  });

  it("falha com mensagem clara se GEMINI_API_KEY estiver ausente", () => {
    config.ia.provider = "gemini";
    config.ia.geminiApiKey = undefined;
    config.ia.geminiModel = "gemini-teste";
    expect(() => criarProvider()).toThrow("GEMINI_API_KEY");
  });

  it("falha com mensagem clara se GEMINI_MODEL estiver vazio", () => {
    config.ia.provider = "gemini";
    config.ia.geminiApiKey = "chave-de-teste";
    config.ia.geminiModel = "";
    expect(() => criarProvider()).toThrow("GEMINI_MODEL");
  });

  it("rejeita provedor desconhecido listando as opções", () => {
    config.ia.provider = "outro";
    expect(() => criarProvider()).toThrow('Use "mock" ou "gemini"');
  });
});
