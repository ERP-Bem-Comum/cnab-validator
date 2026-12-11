// Arquétipos que comparam a faixa com algo que não é literal: com outra faixa
// (`coerencia_registro`), com o fluxo do laço (`numero_da_linha`) e com o comprimento
// da linha (`tamanho_linha`).

import type { AtribuicaoFonte } from "../ast-walker.js";
import { ultimaExpressao } from "../digito-calculo.js";
import type { DslCondition } from "../dsl-tipos.js";
import { FAIXA, faixaDoMatch, IDENT, OP_CMP } from "../padroes.js";
import { splitLogicalClauses, stripOuterParens } from "../texto-js.js";

const SO_FAIXA = new RegExp(String.raw`^${FAIXA}$`);
const SO_IDENT = new RegExp(String.raw`^${IDENT}$`);
const COMPARACAO_QUALQUER = new RegExp(String.raw`^([^<>=!]+?)\s*(${OP_CMP})\s*([^<>=!]+)$`);
const ENTRE_FAIXAS = new RegExp(
  String.raw`^${FAIXA}(?:\s*([-+])\s*(\d+))?\s*(${OP_CMP})\s*${FAIXA}(?:\s*([-+])\s*(\d+))?$`
);

/** Variáveis do laço no fonte: `i` é o índice 0-based, `j` é `i + 1`. */
const VARIAVEIS_DE_FLUXO = new Set(["i", "j"]);

/**
 * Resolve um lado da comparação até uma leitura de faixa ou até a variável do
 * laço, atravessando os nomes intermediários que o ambiente carrega.
 *
 * O fonte escreve `qtde_reg = res[i].substring(23, 29)` e `qtde_linha = j` antes
 * do `if`, e a condição fica só `qtde_reg != qtde_linha` — que sozinha não diz
 * nada. Sem o ambiente do walker essa regra não tem como ser publicada, e é por
 * isso que ela ficou fora do spec até aqui.
 */
function resolverLadoDaComparacao(
  expressao: string,
  ambiente: Record<string, AtribuicaoFonte[]> | undefined,
  profundidade = 0
):
  | { tipo: "faixa"; alvo: string; inicio0: number; fim0: number }
  | { tipo: "fluxo"; fluxo: string }
  | null {
  // Cadeia de nomes é curta no fonte; o limite existe só para não seguir um ciclo.
  if (profundidade > 4) return null;
  const expr = stripOuterParens(expressao).trim();

  const faixa = expr.match(SO_FAIXA);
  if (faixa) return { tipo: "faixa", alvo: faixa[1], ...faixaDoMatch(faixa, 2) };

  if (VARIAVEIS_DE_FLUXO.has(expr)) return { tipo: "fluxo", fluxo: expr };

  if (SO_IDENT.test(expr)) {
    const atribuida = ultimaExpressao(ambiente?.[expr]);
    if (!atribuida) return null;
    return resolverLadoDaComparacao(atribuida, ambiente, profundidade + 1);
  }

  return null;
}

/**
 * Faixa contra a variável do laço. Publicada só quando um lado resolve para uma
 * leitura e o outro para o fluxo — os dois lados em faixa já são
 * `coerencia_registro`, e os dois em fluxo não falam do arquivo.
 */
export function inferirNumeroDaLinha(
  condicao: string,
  ambiente: Record<string, AtribuicaoFonte[]> | undefined
): DslCondition | null {
  if (splitLogicalClauses(condicao, "&&").length > 1) return null;
  if (splitLogicalClauses(condicao, "||").length > 1) return null;

  const comparacao = condicao.match(COMPARACAO_QUALQUER);
  if (!comparacao) return null;

  const [, esquerdaFonte, operador, direitaFonte] = comparacao;
  const esquerda = resolverLadoDaComparacao(esquerdaFonte, ambiente);
  const direita = resolverLadoDaComparacao(direitaFonte, ambiente);
  if (!esquerda || !direita) return null;

  // Só o par (faixa, fluxo) é este arquétipo, e a faixa precisa ficar à esquerda
  // para o operador continuar valendo — inverter os lados inverteria um `<`.
  if (esquerda.tipo !== "faixa" || direita.tipo !== "fluxo") return null;

  return {
    tipo: "numero_da_linha",
    alvo: esquerda.alvo,
    posicao: { inicio0: esquerda.inicio0, fim0: esquerda.fim0 },
    operador,
    fluxo: direita.fluxo,
    variavel: stripOuterParens(direitaFonte).trim(),
  };
}

/** `- 2` vira `-2`; `+ 1` vira `1`. */
function sinalDe(sinal: string | undefined, valor: string): number {
  const magnitude = parseInt(valor, 10);
  return sinal === "-" ? -magnitude : magnitude;
}

export function inferirTamanhoLinha(condicao: string): DslCondition | null {
  const clauses = splitLogicalClauses(condicao, "&&");
  const regex = /^(res\[[^\]]+\])\.length\s*(===|!==|==|!=|<=|>=|<|>)\s*(\d+)$/;

  const casadas = clauses.map((c) => c.match(regex)).filter((m) => m !== null);
  if (casadas.length !== 1) return null;
  // Se alguma outra cláusula lê uma faixa, a regra não é apenas sobre o comprimento.
  if (clauses.some((c) => c.includes(".substring("))) return null;

  const [, alvo, operador, tamanho] = casadas[0] as RegExpMatchArray;
  return {
    tipo: "tamanho_linha",
    alvo,
    operador,
    tamanho: parseInt(tamanho, 10),
  };
}

/**
 * Coerência entre duas leituras: a mesma faixa em linhas distintas (`res[i]`
 * contra `res[j]` ou `res[i + 1]`), que sustenta "banco único por lote", ou
 * dois campos da mesma linha, que é como o fonte compara datas entre si. O
 * operador relacional faz parte: "data do desconto superior à do vencimento" é
 * exatamente uma comparação de faixa contra faixa.
 * O deslocamento (`- 1`, `- 2`) é opcional e pode estar de qualquer um dos
 * lados: o fonte escreve ora `a != b - 1` (sequencial que avança), ora
 * `a - 2 != b` (quantidade de registros descontando header e trailer).
 */
export function inferirCoerencia(condicao: string): DslCondition | null {
  const coerencia = condicao.match(ENTRE_FAIXAS);
  if (!coerencia) return null;

  const [, alvoA, a1, b1, sinalA, deltaA, operador, alvoB, a2, b2, sinalB, deltaB] =
    coerencia;
  const ajuste = deltaA === undefined ? null : sinalDe(sinalA, deltaA);
  const ajusteOutro = deltaB === undefined ? null : sinalDe(sinalB, deltaB);
  // Faixa comparada consigo mesma não é regra; é sempre verdadeira ou sempre
  // falsa. Com deslocamento ela volta a ser regra: `a != a - 1` é sempre erro,
  // mas `a >= a - 1` não, e nenhum dos dois é o teste degenerado.
  const mesmaLeitura =
    alvoA === alvoB && a1 === a2 && b1 === b2 && ajuste === null && ajusteOutro === null;
  if (mesmaLeitura) return null;

  return {
    tipo: "coerencia_registro",
    alvo: alvoA,
    posicao: faixaDoMatch(coerencia, 2),
    operador,
    outro: alvoB,
    posicao_outro: faixaDoMatch(coerencia, 8),
    ajuste,
    ajuste_outro: ajusteOutro,
  };
}
