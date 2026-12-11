// Fragmentos de regex que o extrator repete ao ler o fonte do validador. Cada um é um
// pedaço de padrão (string), não um RegExp: quem usa compõe com `new RegExp(String.raw...)`.
//
// Os grupos de captura são parte do contrato do fragmento, porque o código que lê o
// `match` depende deles por posição: `FAIXA` abre 3 grupos (alvo, inicio0, fim0).

import type { Posicao } from "./dsl-tipos.js";

/** Nome de variável JavaScript. Sem grupos. */
export const IDENT = String.raw`[A-Za-z_$][\w$]*`;

/**
 * Todos os nomes de variável de um texto. Só serve a `String.match`, que zera o
 * `lastIndex` de um regex global — com `.test` ou `.exec` ele guardaria estado.
 */
export const IDENTIFICADORES = new RegExp(IDENT, "g");

/** `.substring(a, b)`. Abre 2 grupos: início e fim. */
export const SUBSTRING = String.raw`\.substring\((\d+),\s*(\d+)\)`;

/** `res[...].substring(a, b)`. Abre 3 grupos: alvo, início e fim. */
export const FAIXA = String.raw`(res\[[^\]]+\])` + SUBSTRING;

/** Operadores de igualdade, estritos ou não. Sem grupos. */
export const OP_IGUALDADE = String.raw`===|!==|==|!=`;

/** Operadores relacionais. Sem grupos. */
export const OP_RELACIONAL = String.raw`>=|<=|>|<`;

/** Todos os operadores de comparação do fonte. Sem grupos. */
export const OP_CMP = `${OP_IGUALDADE}|${OP_RELACIONAL}`;

/** Literal entre aspas duplas, simples ou numérico. Abre 3 grupos, um por forma. */
export const LITERAL = String.raw`(?:"([^"]*)"|'([^']*)'|(\d+))`;

/** Lê da `m` os dois grupos numéricos de um `SUBSTRING` que começa no grupo `i`. */
export function faixaDoMatch(m: RegExpMatchArray, i: number): Posicao {
  return { inicio0: parseInt(m[i], 10), fim0: parseInt(m[i + 1], 10) };
}
