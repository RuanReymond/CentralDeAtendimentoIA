// Espera crescente (backoff exponencial) com um pouco de aleatoriedade:
// base, 2x, 4x, 8x... até um teto. A parte aleatória ("jitter") evita que vários tickets que
// falharam juntos tentem de novo exatamente no mesmo instante e sobrecarreguem a IA quando ela volta.
//
// indice 0 = primeira espera. O resultado fica entre metade do valor e o valor inteiro:
// com base 500 ms, a 1ª espera é de 250 a 500 ms, a 2ª de 500 a 1000 ms, a 3ª de 1 a 2 s...
export function calcularEspera(
  indice: number,
  baseMs: number,
  maxMs: number,
  aleatorio: () => number = Math.random,
): number {
  const teto = Math.min(maxMs, baseMs * 2 ** indice);
  return Math.round(teto / 2 + (aleatorio() * teto) / 2);
}

export function dormir(ms: number): Promise<void> {
  return new Promise((resolver) => setTimeout(resolver, ms));
}
