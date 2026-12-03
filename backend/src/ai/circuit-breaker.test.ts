import { beforeEach, describe, expect, it } from "vitest";
import { CircuitBreaker } from "./circuit-breaker";

let agora: number;
let mudancas: string[];
let cb: CircuitBreaker;

// Chama a IA "de mentira": pede permissão e registra o resultado.
const falhar = () => {
  expect(cb.permitir()).toBe(true);
  cb.registrarFalha();
};

beforeEach(() => {
  agora = 1_000_000;
  mudancas = [];
  cb = new CircuitBreaker({
    limiteFalhas: 3,
    esperaMs: 1000,
    agoraMs: () => agora,
    aoMudarEstado: (de, para) => mudancas.push(`${de}->${para}`),
  });
});

describe("CircuitBreaker", () => {
  it("começa fechado e deixa as chamadas passarem", () => {
    expect(cb.estado).toBe("fechado");
    expect(cb.permitir()).toBe(true);
  });

  it("abre depois de N falhas seguidas e passa a recusar chamadas", () => {
    falhar();
    falhar();
    expect(cb.estado).toBe("fechado");
    falhar();
    expect(cb.estado).toBe("aberto");
    expect(cb.permitir()).toBe(false);
    expect(mudancas).toEqual(["fechado->aberto"]);
  });

  it("um sucesso zera a contagem: falhas intercaladas não abrem o circuito", () => {
    falhar();
    falhar();
    cb.permitir();
    cb.registrarSucesso();
    falhar();
    falhar();
    expect(cb.estado).toBe("fechado");
    expect(cb.situacao().falhasSeguidas).toBe(2);
  });

  it("fica aberto durante o tempo de espera e depois vira 'meio aberto'", () => {
    falhar(); falhar(); falhar();
    agora += 999;
    expect(cb.estado).toBe("aberto");
    agora += 1;
    expect(cb.estado).toBe("meio_aberto");
  });

  it("no 'meio aberto' deixa passar só UMA chamada de teste por vez", () => {
    falhar(); falhar(); falhar();
    agora += 1000;
    expect(cb.permitir()).toBe(true);
    expect(cb.permitir()).toBe(false);
    expect(cb.permitir()).toBe(false);
  });

  it("teste bem-sucedido fecha o circuito", () => {
    falhar(); falhar(); falhar();
    agora += 1000;
    cb.permitir();
    cb.registrarSucesso();
    expect(cb.estado).toBe("fechado");
    expect(cb.permitir()).toBe(true);
    expect(cb.situacao().falhasSeguidas).toBe(0);
    expect(mudancas).toEqual(["fechado->aberto", "meio_aberto->fechado"]);
  });

  it("teste que falha reabre o circuito e o tempo de espera recomeça", () => {
    falhar(); falhar(); falhar();
    agora += 1000;
    cb.permitir();
    cb.registrarFalha();
    expect(cb.estado).toBe("aberto");
    expect(cb.reabreEm()).toBe(agora + 1000);
    agora += 1000;
    expect(cb.estado).toBe("meio_aberto");
    expect(cb.permitir()).toBe(true); // nova chamada de teste liberada
    expect(mudancas).toEqual(["fechado->aberto", "meio_aberto->aberto"]);
  });

  it("sucesso atrasado de uma chamada anterior à abertura não fecha o circuito", () => {
    cb.permitir(); // chamada lenta que ainda está em andamento
    falhar(); falhar(); falhar();
    expect(cb.estado).toBe("aberto");
    cb.registrarSucesso(); // a chamada lenta termina bem, tarde demais
    expect(cb.estado).toBe("aberto");
  });

  it("falhas registradas com o circuito já aberto não mudam nada", () => {
    falhar(); falhar(); falhar();
    const reabre = cb.reabreEm();
    cb.registrarFalha();
    expect(cb.reabreEm()).toBe(reabre);
    expect(mudancas).toEqual(["fechado->aberto"]);
  });

  it("informa quando reabre e a situação atual", () => {
    expect(cb.reabreEm()).toBeNull();
    expect(cb.situacao()).toEqual({ estado: "fechado", falhasSeguidas: 0, reabreEmSegundos: null });

    falhar(); falhar(); falhar();
    expect(cb.reabreEm()).toBe(1_001_000);
    expect(cb.situacao()).toEqual({ estado: "aberto", falhasSeguidas: 3, reabreEmSegundos: 1 });
    agora += 1000;
    expect(cb.situacao()).toMatchObject({ estado: "meio_aberto", reabreEmSegundos: null });
  });
});
