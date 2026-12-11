// Comparação de uma faixa contra literal, com as negações já resolvidas: a peça que
// `dominio` e `literal_fixo` compartilham.

import type { ModoComparacao } from "../dsl-tipos.js";
import { stripOuterParens } from "../texto-js.js";

/** Comparação de uma faixa contra um literal, já com as negações resolvidas. */
export interface ComparacaoDePosicao {
  alvo: string;
  inicio0: number;
  fim0: number;
  /** `==` ou `!=` — a negação externa (`!(a == b)`) já foi aplicada. */
  operador: "==" | "!=";
  valor: string;
  comparacao: ModoComparacao;
}

export function parseComparacaoDePosicao(clausula: string): ComparacaoDePosicao | null {
  let expr = stripOuterParens(clausula);
  let negada = false;

  // `!(...)`: o fonte nega a igualdade em vez de escrever a desigualdade.
  while (expr.startsWith("!") && !expr.startsWith("!=")) {
    const interno = expr.slice(1).trim();
    const semParens = stripOuterParens(interno);
    // `!x` sem parênteses não é comparação de faixa; deixa para outro matcher.
    if (semParens === interno) return null;
    expr = semParens;
    negada = !negada;
  }

  const m = expr.match(
    /^(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)\s*(===|!==|==|!=)\s*(?:"([^"]*)"|'([^']*)'|(\d+))$/
  );
  if (!m) return null;

  const [, alvo, inicio, fim, operadorFonte, aspasDuplas, aspasSimples, numerico] = m;
  const estrito = operadorFonte === "===" || operadorFonte === "!==";
  const igualdade = operadorFonte === "==" || operadorFonte === "===";
  const comAspas = aspasDuplas !== undefined || aspasSimples !== undefined;

  return {
    alvo,
    inicio0: parseInt(inicio, 10),
    fim0: parseInt(fim, 10),
    operador: igualdade !== negada ? "==" : "!=",
    valor: aspasDuplas ?? aspasSimples ?? numerico,
    // `substring()` devolve string: só há coerção quando o literal é numérico e o
    // operador não é estrito.
    comparacao: !comAspas && !estrito ? "frouxa" : "estrita",
  };
}
