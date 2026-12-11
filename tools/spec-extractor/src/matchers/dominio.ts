// Arquétipo `dominio`: o campo precisa ser (permitidos) ou não pode ser (proibidos) um dos
// valores listados.

import type { DslCondition, Posicao } from "../dsl-tipos.js";
import {
  splitConjuncaoProfunda,
  splitLogicalClauses,
  stripOuterParens,
} from "../texto-js.js";
import { type ComparacaoDePosicao, parseComparacaoDePosicao } from "./comparacao.js";

function normalizarClausula(clausula: string): string {
  return stripOuterParens(clausula).replace(/\s+/g, " ").trim();
}

export function clausulasDaGuarda(guarda: string | null): Set<string> {
  if (!guarda) return new Set();
  return new Set(splitConjuncaoProfunda(guarda).map(normalizarClausula));
}

/**
 * Conjunção de desigualdades sobre a mesma faixa: o campo tem que ser um dos
 * valores listados. Cláusulas que não pertencem ao domínio só são toleradas
 * quando são guardas do `if` externo — elas continuam publicadas em
 * `condicao_guarda`, e nenhuma delas pode tocar a faixa do domínio.
 */
export function inferirDominioPermitidos(
  condicao: string,
  guardas: Set<string>,
  posicoesProprias: Posicao[]
): DslCondition | null {
  // `a && b || c` é uma disjunção, não uma conjunção: dividir por && daria uma
  // leitura errada da expressão.
  if (splitLogicalClauses(condicao, "||").length > 1) return null;

  const clauses = splitConjuncaoProfunda(condicao);
  if (clauses.length < 2) return null;

  const parsed = clauses.map((texto) => ({ texto, cmp: parseComparacaoDePosicao(texto) }));

  const grupos = new Map<string, typeof parsed>();
  for (const item of parsed) {
    if (!item.cmp || item.cmp.operador !== "!=") continue;
    const chave = `${item.cmp.alvo}|${item.cmp.inicio0}|${item.cmp.fim0}`;
    grupos.set(chave, [...(grupos.get(chave) ?? []), item]);
  }

  const candidatos = [...grupos.entries()].filter(([, itens]) => itens.length >= 2);
  if (candidatos.length === 0) return null;

  // Com mais de uma cadeia na mesma conjunção, só a que cobre uma das faixas lidas
  // pela condição própria é a regra em questão; as outras pertencem a outra regra
  // do fonte. A condição própria pode ler mais de uma faixa — o fonte combina o
  // tipo de serviço com a forma de lançamento no mesmo `if`.
  const escolhido =
    candidatos.length === 1 && posicoesProprias.length === 0
      ? candidatos[0]
      : candidatos.find(([, itens]) => {
          const cmp = itens[0].cmp as ComparacaoDePosicao;
          return posicoesProprias.some(
            (posicao) => cmp.inicio0 === posicao.inicio0 && cmp.fim0 === posicao.fim0
          );
        });
  if (!escolhido) return null;

  const [, itens] = escolhido;
  const referencia = itens[0].cmp as ComparacaoDePosicao;
  const noGrupo = new Set(itens.map((i) => i.texto));

  for (const item of parsed) {
    if (noGrupo.has(item.texto)) continue;
    if (!guardas.has(normalizarClausula(item.texto))) return null;
    // Uma guarda sobre a mesma faixa mudaria o domínio publicado.
    if (
      item.cmp &&
      item.cmp.alvo === referencia.alvo &&
      item.cmp.inicio0 === referencia.inicio0 &&
      item.cmp.fim0 === referencia.fim0
    ) {
      return null;
    }
  }

  return {
    tipo: "dominio",
    alvo: referencia.alvo,
    posicao: { inicio0: referencia.inicio0, fim0: referencia.fim0 },
    valores: itens.map((i) => (i.cmp as ComparacaoDePosicao).valor),
    sentido: "permitidos",
    comparacao: itens.some((i) => (i.cmp as ComparacaoDePosicao).comparacao === "frouxa")
      ? "frouxa"
      : "estrita",
  };
}

/**
 * Disjunção de igualdades sobre a mesma faixa: bater com qualquer um dos valores
 * é o erro. É o domínio escrito ao contrário, e precisa do sentido registrado —
 * um motor que leia `valores` como lista de permitidos inverte a regra.
 */
export function inferirDominioProibidos(condicao: string): DslCondition | null {
  const clauses = splitLogicalClauses(condicao, "||");
  if (clauses.length < 2) return null;

  const cmps = clauses.map(parseComparacaoDePosicao);
  if (cmps.some((c) => c === null || c.operador !== "==")) return null;

  const validos = cmps as ComparacaoDePosicao[];
  const referencia = validos[0];
  const mesmaFaixa = validos.every(
    (c) =>
      c.alvo === referencia.alvo &&
      c.inicio0 === referencia.inicio0 &&
      c.fim0 === referencia.fim0
  );
  if (!mesmaFaixa) return null;

  return {
    tipo: "dominio",
    alvo: referencia.alvo,
    posicao: { inicio0: referencia.inicio0, fim0: referencia.fim0 },
    valores: validos.map((c) => c.valor),
    sentido: "proibidos",
    comparacao: validos.some((c) => c.comparacao === "frouxa") ? "frouxa" : "estrita",
  };
}
