// Arquétipos que comparam a faixa com algo que não é literal: com o fluxo do laço
// (`numero_da_linha`) e com o comprimento da linha (`tamanho_linha`). A coerência entre
// duas faixas entra aqui na etapa seguinte.

import type { AtribuicaoFonte } from "../ast-walker.js";
import { ultimaExpressao } from "../digito-calculo.js";
import type { DslCondition } from "../dsl-tipos.js";
import { splitLogicalClauses, stripOuterParens } from "../texto-js.js";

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

  const faixa = expr.match(/^(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)$/);
  if (faixa) {
    return {
      tipo: "faixa",
      alvo: faixa[1],
      inicio0: parseInt(faixa[2], 10),
      fim0: parseInt(faixa[3], 10),
    };
  }

  if (VARIAVEIS_DE_FLUXO.has(expr)) return { tipo: "fluxo", fluxo: expr };

  if (/^[A-Za-z_$][\w$]*$/.test(expr)) {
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

  const comparacao = condicao.match(
    /^([^<>=!]+?)\s*(===|!==|==|!=|>=|<=|>|<)\s*([^<>=!]+)$/
  );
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
export function sinalDe(sinal: string | undefined, valor: string): number {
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
