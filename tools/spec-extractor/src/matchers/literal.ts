// Arquétipos que comparam uma faixa com literal: `literal_fixo`, `intervalo` (relacional)
// e `numerico_branco` (`isNaN(faixa) || teste residual`).

import type { DslCondition, ExigenciaNumericoBranco } from "../dsl-tipos.js";
import { FAIXA, faixaDoMatch, LITERAL, OP_IGUALDADE, OP_RELACIONAL } from "../padroes.js";
import { splitLogicalClauses, stripOuterParens } from "../texto-js.js";
import { parseComparacaoDePosicao } from "./comparacao.js";

const RELACIONAIS = new RegExp(String.raw`^${FAIXA}\s*(${OP_RELACIONAL})\s*${LITERAL}$`);

export function inferirIntervalo(condicao: string): DslCondition | null {
  // Uma disjunção no topo não é um intervalo; deixa para o arquétipo composto.
  if (splitLogicalClauses(condicao, "||").length > 1) return null;

  const clauses = splitLogicalClauses(condicao, "&&");
  const casadas = clauses.map((c) => stripOuterParens(c).match(RELACIONAIS));
  if (casadas.some((m) => m === null)) return null;

  const validas = casadas as RegExpMatchArray[];
  const [, alvo, inicio, fim] = validas[0];
  const mesmaFaixa = validas.every(
    (m) => m[1] === alvo && m[2] === inicio && m[3] === fim
  );
  if (!mesmaFaixa) return null;

  return {
    tipo: "intervalo",
    alvo,
    posicao: faixaDoMatch(validas[0], 2),
    limites: validas.map((m) => ({
      operador: m[4],
      valor: m[5] ?? m[6] ?? m[7],
    })),
    // `substring()` devolve string: contra literal numérico o JavaScript coage e
    // compara números; entre aspas a comparação é lexicográfica.
    comparacao: validas.some((m) => m[5] === undefined && m[6] === undefined)
      ? "frouxa"
      : "estrita",
  };
}

/** Combinações de teste residual que o fonte usa, e o que cada uma exige da faixa. */
const ISNAN_DE_FAIXA = new RegExp(String.raw`^isNaN\(${FAIXA}\)$`);
const RESIDUO_DE_FAIXA = new RegExp(
  String.raw`^${FAIXA}\.replace\(\/(\\s|\\d)\/g,\s*(?:''|"")\)\.length\s*(${OP_IGUALDADE})\s*(\d+)$`
);

const EXIGENCIA_POR_RESIDUO: Record<string, ExigenciaNumericoBranco> = {
  "\\s|==|0": "numerico_preenchido",
  "\\s|!=|0": "branco",
  "\\d|==|1": "numerico",
};

export function inferirNumericoBranco(condicao: string): DslCondition | null {
  const partes = splitLogicalClauses(condicao, "||");
  if (partes.length !== 2) return null;

  const isNaNMatch = stripOuterParens(partes[0]).match(ISNAN_DE_FAIXA);
  if (!isNaNMatch) return null;

  const residuoMatch = stripOuterParens(partes[1]).match(RESIDUO_DE_FAIXA);
  if (!residuoMatch) return null;

  const [, alvo, inicio, fim] = isNaNMatch;
  const [, alvoResiduo, inicioResiduo, fimResiduo, padrao, operadorFonte, valor] = residuoMatch;

  // As duas metades precisam ler exatamente a mesma faixa; do contrário a condição
  // mistura campos e não é este arquétipo.
  if (alvo !== alvoResiduo || inicio !== inicioResiduo || fim !== fimResiduo) return null;

  const operador = operadorFonte === "===" || operadorFonte === "==" ? "==" : "!=";
  const exige = EXIGENCIA_POR_RESIDUO[`${padrao}|${operador}|${valor}`];
  // Combinação nova no fonte: cai em `custom` com a condição preservada, em vez de
  // ser encaixada à força numa exigência que ela não faz.
  if (!exige) return null;

  return {
    tipo: "numerico_branco",
    alvo,
    posicao: faixaDoMatch(isNaNMatch, 2),
    exige,
    residuo: { padrao, operador, valor: parseInt(valor, 10) },
  };
}

/** Faixa comparada com literal por igualdade: o `literal_fixo`. */
export function inferirLiteralFixo(condicao: string): DslCondition | null {
  const literal = parseComparacaoDePosicao(condicao);
  if (!literal || literal.valor === null) return null;
  return {
    tipo: "literal_fixo",
    alvo: literal.alvo,
    posicao: { inicio0: literal.inicio0, fim0: literal.fim0 },
    operador: literal.operador,
    valor: literal.valor,
    comparacao: literal.comparacao,
  };
}
