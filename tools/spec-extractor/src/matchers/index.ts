// Os arquétipos "simples" da DSL — os que se reconhecem olhando uma condição só, sem
// recursão em partes. A composta (`disjuncao`/`conjuncao`) vive em `rule-mapper.ts`
// porque chama de volta a classificação inteira.

import type { AtribuicaoFonte } from "../ast-walker.js";
import { inferirDigitoVerificador } from "../digito-calculo.js";
import type { DslCondition } from "../dsl-tipos.js";
import { stripOuterParens, todasAsFaixas } from "../texto-js.js";
import { parseComparacaoDePosicao } from "./comparacao.js";
import { clausulasDaGuarda, inferirDominioPermitidos, inferirDominioProibidos } from "./dominio.js";
import { inferirNumeroDaLinha, inferirTamanhoLinha, sinalDe } from "./coerencia.js";
import { inferirIntervalo, inferirNumericoBranco } from "./literal.js";

/** O que a classificação precisa saber além do texto da condição própria. */
export interface ContextoRegra {
  alvo: string;
  /** Conjunção completa (guardas + teste), onde a cadeia de domínio existe. */
  condicaoCompleta: string;
  condicaoGuarda: string | null;
  /** Variáveis do fonte que a condição referencia (dígito calculado, resto). */
  ambiente?: Record<string, AtribuicaoFonte[]>;
  mensagem: string;
}

export function inferirCondicaoSimples(
  condicaoPropria: string,
  ctx: ContextoRegra
): DslCondition {
  const { alvo, condicaoGuarda, ambiente, mensagem } = ctx;
  const condicao = stripOuterParens(condicaoPropria);
  const posicoesProprias = todasAsFaixas(condicao, alvo);

  // Fusão de cadeia: o fonte expressa domínio negado encadeando `if` aninhados sobre
  // a mesma posição, um valor por nível, com uma única mensagem no nível mais interno.
  // A cadeia só existe na conjunção completa; as cláusulas que sobram precisam ser
  // guardas conhecidas, senão fundir perderia parte do teste.
  const cadeia = inferirDominioPermitidos(
    stripOuterParens(ctx.condicaoCompleta),
    clausulasDaGuarda(condicaoGuarda),
    posicoesProprias
  );
  if (cadeia) return cadeia;

  // Dominio: cadeia de alvo.substring(a,b) != "valor" conectadas por && no mesmo `if`
  const dominio = inferirDominioPermitidos(condicao, new Set(), posicoesProprias);
  if (dominio) return dominio;

  // Domínio proibido: o fonte também escreve o inverso — uma disjunção de igualdades
  // sobre a mesma posição, onde bater com qualquer valor da lista é o erro.
  const dominioProibido = inferirDominioProibidos(condicao);
  if (dominioProibido) return dominioProibido;

  // Literal fixo: res[x].substring(a,b) (==|!=) "valor" ou número
  const literal = parseComparacaoDePosicao(condicao);
  if (literal && literal.valor !== null) {
    return {
      tipo: "literal_fixo",
      alvo: literal.alvo,
      posicao: { inicio0: literal.inicio0, fim0: literal.fim0 },
      operador: literal.operador,
      valor: literal.valor,
      comparacao: literal.comparacao,
    };
  }

  // Numerico/branco: isNaN(faixa) || <teste residual sobre a mesma faixa>
  const numerico = inferirNumericoBranco(condicao);
  if (numerico) return numerico;

  // Relacional: `faixa > "31"`, ou o par `>= 'a' && <= 'z'` que rejeita minúscula.
  const intervalo = inferirIntervalo(condicao);
  if (intervalo) return intervalo;

  // Dígito verificador: o fonte calcula o dígito numa variável, antes do `if`, e
  // aqui só compara a faixa com ela. Sem o ambiente capturado pelo walker a
  // condição é ilegível — é literalmente `res[0].substring(57, 58) != dva`.
  const digito = inferirDigitoVerificador(condicao, ambiente, mensagem);
  if (digito) return digito;

  // Coerência entre duas leituras: a mesma faixa em linhas distintas (`res[i]`
  // contra `res[j]` ou `res[i + 1]`), que sustenta "banco único por lote", ou
  // dois campos da mesma linha, que é como o fonte compara datas entre si. O
  // operador relacional faz parte: "data do desconto superior à do vencimento" é
  // exatamente uma comparação de faixa contra faixa.
  // O deslocamento (`- 1`, `- 2`) é opcional e pode estar de qualquer um dos
  // lados: o fonte escreve ora `a != b - 1` (sequencial que avança), ora
  // `a - 2 != b` (quantidade de registros descontando header e trailer).
  const coerencia = condicao.match(
    /^(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)(?:\s*([-+])\s*(\d+))?\s*(===|!==|==|!=|>=|<=|>|<)\s*(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)(?:\s*([-+])\s*(\d+))?$/
  );
  if (coerencia) {
    const [, alvoA, a1, b1, sinalA, deltaA, operador, alvoB, a2, b2, sinalB, deltaB] =
      coerencia;
    const ajuste = deltaA === undefined ? null : sinalDe(sinalA, deltaA);
    const ajusteOutro = deltaB === undefined ? null : sinalDe(sinalB, deltaB);
    // Faixa comparada consigo mesma não é regra; é sempre verdadeira ou sempre
    // falsa. Com deslocamento ela volta a ser regra: `a != a - 1` é sempre erro,
    // mas `a >= a - 1` não, e nenhum dos dois é o teste degenerado.
    const mesmaLeitura =
      alvoA === alvoB &&
      a1 === a2 &&
      b1 === b2 &&
      ajuste === null &&
      ajusteOutro === null;
    if (!mesmaLeitura) {
      return {
        tipo: "coerencia_registro",
        alvo: alvoA,
        posicao: { inicio0: parseInt(a1, 10), fim0: parseInt(b1, 10) },
        operador,
        outro: alvoB,
        posicao_outro: { inicio0: parseInt(a2, 10), fim0: parseInt(b2, 10) },
        ajuste,
        ajuste_outro: ajusteOutro,
      };
    }
  }

  // Quantidade de registros e sequencial de linha: o fonte compara a faixa com a
  // variável do laço, direto ou por um nome intermediário que o ambiente resolve.
  const numeroDaLinha = inferirNumeroDaLinha(condicao, ambiente);
  if (numeroDaLinha) return numeroDaLinha;

  // Tamanho da linha: `res[x].length != 240`, eventualmente acompanhado de uma
  // guarda de índice (`i > 0 && res[i].length != 400`). Não lê faixa de colunas —
  // valida o registro inteiro —, por isso é arquétipo próprio e não regra sem posição.
  const tamanhoLinha = inferirTamanhoLinha(condicao);
  if (tamanhoLinha) return tamanhoLinha;

  return { tipo: "custom", alvo };
}
