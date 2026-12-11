// Os arquétipos "simples" da DSL — os que se reconhecem olhando uma condição só, sem
// recursão em partes. A composta (`disjuncao`/`conjuncao`) vive em `rule-mapper.ts`
// porque chama de volta a classificação inteira.

import type { AtribuicaoFonte } from "../ast-walker.js";
import { inferirDigitoVerificador } from "../digito-calculo.js";
import type { DslCondition, Posicao } from "../dsl-tipos.js";
import { stripOuterParens, todasAsFaixas } from "../texto-js.js";
import { clausulasDaGuarda, inferirDominioPermitidos, inferirDominioProibidos } from "./dominio.js";
import { inferirCoerencia, inferirNumeroDaLinha, inferirTamanhoLinha } from "./coerencia.js";
import { inferirIntervalo, inferirLiteralFixo, inferirNumericoBranco } from "./literal.js";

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

/** O que cada matcher recebe: a condição já sem parênteses externos e o contexto da regra. */
interface Entrada {
  condicao: string;
  /** Faixas que a condição própria lê do alvo, para desempatar cadeias de domínio. */
  posicoesProprias: Posicao[];
  ctx: ContextoRegra;
}

/** Reconhece um arquétipo ou devolve `null` para o próximo da lista tentar. */
type Matcher = (entrada: Entrada) => DslCondition | null;

/**
 * Fusão de cadeia: o fonte expressa domínio negado encadeando `if` aninhados sobre
 * a mesma posição, um valor por nível, com uma única mensagem no nível mais interno.
 * A cadeia só existe na conjunção completa; as cláusulas que sobram precisam ser
 * guardas conhecidas, senão fundir perderia parte do teste.
 */
const fusaoDeCadeia: Matcher = ({ posicoesProprias, ctx }) =>
  inferirDominioPermitidos(
    stripOuterParens(ctx.condicaoCompleta),
    clausulasDaGuarda(ctx.condicaoGuarda),
    posicoesProprias
  );

/** Dominio: cadeia de alvo.substring(a,b) != "valor" conectadas por && no mesmo `if` */
const dominioPermitido: Matcher = ({ condicao, posicoesProprias }) =>
  inferirDominioPermitidos(condicao, new Set(), posicoesProprias);

/**
 * Domínio proibido: o fonte também escreve o inverso — uma disjunção de igualdades
 * sobre a mesma posição, onde bater com qualquer valor da lista é o erro.
 */
const dominioProibido: Matcher = ({ condicao }) => inferirDominioProibidos(condicao);

/** Literal fixo: res[x].substring(a,b) (==|!=) "valor" ou número */
const literalFixo: Matcher = ({ condicao }) => inferirLiteralFixo(condicao);

/** Numerico/branco: isNaN(faixa) || <teste residual sobre a mesma faixa> */
const numericoBranco: Matcher = ({ condicao }) => inferirNumericoBranco(condicao);

/** Relacional: `faixa > "31"`, ou o par `>= 'a' && <= 'z'` que rejeita minúscula. */
const intervalo: Matcher = ({ condicao }) => inferirIntervalo(condicao);

/**
 * Dígito verificador: o fonte calcula o dígito numa variável, antes do `if`, e
 * aqui só compara a faixa com ela. Sem o ambiente capturado pelo walker a
 * condição é ilegível — é literalmente `res[0].substring(57, 58) != dva`.
 */
const digitoVerificador: Matcher = ({ condicao, ctx }) =>
  inferirDigitoVerificador(condicao, ctx.ambiente, ctx.mensagem);

/** Coerência entre duas leituras de faixa (veja `inferirCoerencia`). */
const coerenciaRegistro: Matcher = ({ condicao }) => inferirCoerencia(condicao);

/**
 * Quantidade de registros e sequencial de linha: o fonte compara a faixa com a
 * variável do laço, direto ou por um nome intermediário que o ambiente resolve.
 */
const numeroDaLinha: Matcher = ({ condicao, ctx }) =>
  inferirNumeroDaLinha(condicao, ctx.ambiente);

/**
 * Tamanho da linha: `res[x].length != 240`, eventualmente acompanhado de uma
 * guarda de índice (`i > 0 && res[i].length != 400`). Não lê faixa de colunas —
 * valida o registro inteiro —, por isso é arquétipo próprio e não regra sem posição.
 */
const tamanhoLinha: Matcher = ({ condicao }) => inferirTamanhoLinha(condicao);

/**
 * Chain of Responsibility como lista: **a ordem é o contrato**. O primeiro que
 * reconhece vence, e os mais específicos vêm antes dos que aceitariam a mesma
 * condição por outro caminho — a fusão de cadeia precisa vir antes do domínio
 * simples, senão a cadeia vira um `literal_fixo` de um valor só e o domínio se perde.
 */
const MATCHERS: readonly Matcher[] = [
  fusaoDeCadeia,
  dominioPermitido,
  dominioProibido,
  literalFixo,
  numericoBranco,
  intervalo,
  digitoVerificador,
  coerenciaRegistro,
  numeroDaLinha,
  tamanhoLinha,
];

export function inferirCondicaoSimples(
  condicaoPropria: string,
  ctx: ContextoRegra
): DslCondition {
  const condicao = stripOuterParens(condicaoPropria);
  const entrada: Entrada = {
    condicao,
    posicoesProprias: todasAsFaixas(condicao, ctx.alvo),
    ctx,
  };

  for (const matcher of MATCHERS) {
    const reconhecida = matcher(entrada);
    if (reconhecida) return reconhecida;
  }
  return { tipo: "custom", alvo: ctx.alvo };
}
