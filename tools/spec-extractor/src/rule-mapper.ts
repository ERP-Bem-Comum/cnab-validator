import type { AtribuicaoFonte, RawRule } from "./ast-walker.js";
import type {
  Dobra,
  DslCondition,
  DslRule,
  ExigenciaNumericoBranco,
  FaixaDeResto,
  ModoComparacao,
  ParcelaBase,
  Posicao,
  VariavelDaGuarda,
} from "./dsl-tipos.js";
import { inferirDigitoVerificador, resolverVariaveisDaGuarda, ultimaExpressao } from "./digito-calculo.js";
import {
  extrairPosicoesDaCondicao,
  splitConjuncaoProfunda,
  splitLogicalClauses,
  splitSoma,
  stripOuterParens,
  todasAsFaixas,
} from "./texto-js.js";

export { extrairPosicoesDaCondicao };

// Os tipos moraram aqui; quem importa de `rule-mapper` continua achando.
export type {
  CondicaoDe,
  Dobra,
  DslCondition,
  DslRule,
  ExigenciaNumericoBranco,
  FaixaDeResto,
  ModoComparacao,
  ParcelaBase,
  Posicao,
  VariavelDaGuarda,
} from "./dsl-tipos.js";

export interface Logger {
  warn: (message: string) => void;
}

const noopLogger: Logger = { warn: () => {} };

/** Faixa que o arquétipo validou, quando ele tem uma só. */
function posicaoDoArquetipo(
  condicao: DslCondition
): Posicao | null {
  switch (condicao.tipo) {
    case "literal_fixo":
    case "numerico_branco":
    case "dominio":
    case "intervalo":
    case "digito_verificador":
    case "coerencia_registro":
    case "numero_da_linha":
      return condicao.posicao;
    default:
      return null;
  }
}

export function mapToDsl(
  raw: RawRule,
  layout: string,
  logger: Logger = noopLogger
): DslRule {
  const alvo = raw.alvo ?? "res[0]";

  // A condição própria é o teste do `if` que emite a mensagem. Classificar e posicionar
  // pela conjunção completa faria a guarda mais externa ditar as colunas da regra.
  const condicaoPropria = raw.condicao_propria ?? raw.condicao_original;
  const condicao = inferirCondicao(condicaoPropria, {
    alvo,
    condicaoCompleta: raw.condicao_original,
    condicaoGuarda: raw.condicao_guarda ?? null,
    // Os dois ambientes, com o da regra por cima. O da guarda alcança o que foi
    // calculado antes de o `if` de ramo abrir — as parcelas do somatório do
    // código de barras, cada uma sob o seu próprio `if` de redução, estão só
    // nele. O da regra é o mais específico e precisa vencer onde os dois
    // definem a mesma variável, que é o caso do bloco repetido por dígito.
    ambiente: { ...raw.ambiente_guarda, ...raw.ambiente },
    mensagem: raw.mensagem,
  });

  let colunas: [number, number];
  let inicio0: number;
  let fim0: number;

  // Em condição composta cada parte lê a sua própria faixa: publicar só a
  // primeira esconderia metade do que a regra testa.
  const faixasCompostas =
    condicao.tipo === "disjuncao" || condicao.tipo === "conjuncao"
      ? faixasDaCondicao(condicao)
      : [];
  // O envelope de `colunas` só pode somar faixas do registro que a regra reprova.
  // Uma parte que lê `res[i + 2]` é sobre outra linha do arquivo: misturar as duas
  // produziria uma faixa que não existe em registro nenhum.
  const faixasDoAlvo = faixasCompostas.filter((f) => f.alvo === alvo);
  // A posição do arquétipo é mais confiável que a primeira `substring` do texto:
  // numa condição que lê duas faixas, a que a regra valida é a que o arquétipo
  // classificou.
  const posicoesCondicao =
    posicaoDoArquetipo(condicao) ?? extrairPosicoesDaCondicao(condicaoPropria, alvo);
  // Sem faixa na condição e sem faixa na mensagem, a regra não é sobre uma posição
  // (comprimento da linha, coerência entre linhas). Publicar uma posição inventada
  // faria um motor de validação ler a coluna errada.
  const semPosicao = faixasCompostas.length === 0 && !posicoesCondicao && !raw.colunas;
  if (faixasDoAlvo.length > 0) {
    inicio0 = Math.min(...faixasDoAlvo.map((f) => f.inicio0));
    fim0 = Math.max(...faixasDoAlvo.map((f) => f.fim0));
    colunas = [inicio0 + 1, fim0];
  } else if (posicoesCondicao) {
    inicio0 = posicoesCondicao.inicio0;
    fim0 = posicoesCondicao.fim0;

    if (fim0 < inicio0) {
      logger.warn(
        `[${layout}:${raw.funcao_origem}:${raw.linha_fonte}] Posições invertidas na condição: ${condicaoPropria}`
      );
      const temp = inicio0;
      inicio0 = fim0;
      fim0 = temp;
    }

    colunas = [inicio0 + 1, fim0];
  } else {
    colunas = raw.colunas ?? [0, 0];
    inicio0 = colunas[0] > 0 ? colunas[0] - 1 : 0;
    fim0 = colunas[1] > 0 ? colunas[1] : inicio0 + 1;

    if (fim0 < inicio0) {
      logger.warn(
        `[${layout}:${raw.funcao_origem}:${raw.linha_fonte}] Colunas invertidas: [${colunas[0]}, ${colunas[1]}]`
      );
      const temp = inicio0;
      inicio0 = fim0;
      fim0 = temp;
    }
  }

  return {
    id: `${layout}:${raw.funcao_origem}:${raw.linha_fonte}`,
    funcao_origem: raw.funcao_origem,
    linha_fonte: raw.linha_fonte,
    registro: raw.registro ?? "nao-classificado",
    registro_referenciado: raw.registro_referenciado ?? null,
    registro_origem: raw.registro_origem ?? null,
    registro_alvo: [alvo],
    colunas,
    colunas_mensagem:
      raw.colunas && (raw.colunas[0] !== colunas[0] || raw.colunas[1] !== colunas[1])
        ? raw.colunas
        : null,
    posicoes: semPosicao
      ? []
      : faixasCompostas.length > 0
        ? faixasCompostas.map((f) => ({
            alvo: f.alvo,
            inicio0: f.inicio0,
            fim0: f.fim0,
            colunas: [f.inicio0 + 1, f.fim0] as [number, number],
            tamanho: f.fim0 - f.inicio0,
          }))
        : [
            {
              alvo,
              inicio0,
              fim0,
              colunas,
              tamanho: fim0 - inicio0,
            },
          ],
    condicao,
    condicao_original: raw.condicao_original,
    condicao_guarda: raw.condicao_guarda ?? null,
    variaveis_guarda: resolverVariaveisDaGuarda(
      raw.condicao_guarda,
      raw.ambiente_guarda
    ),
    descricao: raw.mensagem.replace(/<br>/g, "").trim(),
    mensagem: raw.mensagem.replace(/<br>/g, "").trim(),
    natureza: "validacao-estrutural",
    severidade: "erro",
  };
}

interface Faixa {
  alvo: string;
  inicio0: number;
  fim0: number;
}

/**
 * Faixas que a condição lê, em ordem de posição e sem repetição. Só as próprias:
 * a faixa do outro registro numa coerência já viaja em `posicao_outro`.
 */
function faixasDaCondicao(condicao: DslCondition): Faixa[] {
  const faixas: Faixa[] = [];

  const coletar = (c: DslCondition): void => {
    switch (c.tipo) {
      case "literal_fixo":
      case "numerico_branco":
      case "dominio":
      case "digito_verificador":
      case "coerencia_registro":
      case "intervalo":
        faixas.push({ alvo: c.alvo, inicio0: c.posicao.inicio0, fim0: c.posicao.fim0 });
        return;
      case "disjuncao":
      case "conjuncao":
        for (const parte of c.partes) coletar(parte);
        return;
      default:
        return;
    }
  };
  coletar(condicao);

  const vistas = new Set<string>();
  return faixas
    .filter((f) => {
      const chave = `${f.alvo}|${f.inicio0}|${f.fim0}`;
      if (vistas.has(chave)) return false;
      vistas.add(chave);
      return true;
    })
    .sort((a, b) => a.inicio0 - b.inicio0 || a.fim0 - b.fim0);
}

/** O que a classificação precisa saber além do texto da condição própria. */
interface ContextoRegra {
  alvo: string;
  /** Conjunção completa (guardas + teste), onde a cadeia de domínio existe. */
  condicaoCompleta: string;
  condicaoGuarda: string | null;
  /** Variáveis do fonte que a condição referencia (dígito calculado, resto). */
  ambiente?: Record<string, AtribuicaoFonte[]>;
  mensagem: string;
}

function inferirCondicao(condicaoPropria: string, ctx: ContextoRegra): DslCondition {
  const simples = inferirCondicaoSimples(condicaoPropria, ctx);
  if (simples.tipo !== "custom") return simples;

  return inferirComposta(stripOuterParens(condicaoPropria), ctx) ?? simples;
}

/**
 * Condição que só se descreve como combinação de outras. Roda depois dos
 * arquétipos que já são combinações com nome próprio (`dominio`,
 * `numerico_branco`), que descrevem melhor os casos que cobrem — o que vale
 * também para a disjunção: ela só aparece depois de `numerico_branco` e do
 * `dominio` proibido, que também são disjunções.
 */
function inferirComposta(condicao: string, ctx: ContextoRegra): DslCondition | null {
  return (
    inferirComposicao(condicao, ctx, "||", "disjuncao") ??
    inferirComposicao(condicao, ctx, "&&", "conjuncao")
  );
}

function inferirComposicao(
  condicao: string,
  ctx: ContextoRegra,
  operador: "&&" | "||",
  tipo: "conjuncao" | "disjuncao"
): DslCondition | null {
  const partes = splitLogicalClauses(condicao, operador);
  if (partes.length < 2) return null;

  const modeladas: DslCondition[] = [];
  let i = 0;
  while (i < partes.length) {
    // `isNaN(faixa) || faixa.replace(...)` é um arquétipo só escrito em duas
    // cláusulas: sem juntar o par, cada metade isolada não significa nada. O par
    // é classificado só pelos arquétipos simples — tentar a composta aqui
    // reentraria nesta mesma expressão quando ela tem exatamente duas partes.
    const parTexto =
      operador === "||" && i + 1 < partes.length
        ? `${partes[i]} || ${partes[i + 1]}`
        : null;
    const par = parTexto
      ? inferirCondicaoSimples(parTexto, { ...ctx, condicaoCompleta: parTexto })
      : null;
    if (par && par.tipo !== "custom") {
      modeladas.push(par);
      i += 2;
      continue;
    }

    const isolada = inferirCondicao(partes[i], { ...ctx, condicaoCompleta: partes[i] });
    if (isolada.tipo === "custom") return null;
    modeladas.push(isolada);
    i += 1;
  }

  if (modeladas.length < 2) return null;
  return { tipo, alvo: ctx.alvo, partes: modeladas };
}

function inferirCondicaoSimples(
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
function inferirNumeroDaLinha(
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
function sinalDe(sinal: string | undefined, valor: string): number {
  const magnitude = parseInt(valor, 10);
  return sinal === "-" ? -magnitude : magnitude;
}

function inferirTamanhoLinha(condicao: string): DslCondition | null {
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

/** Comparação de uma faixa contra um literal, já com as negações resolvidas. */
interface ComparacaoDePosicao {
  alvo: string;
  inicio0: number;
  fim0: number;
  /** `==` ou `!=` — a negação externa (`!(a == b)`) já foi aplicada. */
  operador: "==" | "!=";
  valor: string;
  comparacao: ModoComparacao;
}

function parseComparacaoDePosicao(clausula: string): ComparacaoDePosicao | null {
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

function normalizarClausula(clausula: string): string {
  return stripOuterParens(clausula).replace(/\s+/g, " ").trim();
}

function clausulasDaGuarda(guarda: string | null): Set<string> {
  if (!guarda) return new Set();
  return new Set(splitConjuncaoProfunda(guarda).map(normalizarClausula));
}

/**
 * Conjunção de desigualdades sobre a mesma faixa: o campo tem que ser um dos
 * valores listados. Cláusulas que não pertencem ao domínio só são toleradas
 * quando são guardas do `if` externo — elas continuam publicadas em
 * `condicao_guarda`, e nenhuma delas pode tocar a faixa do domínio.
 */
function inferirDominioPermitidos(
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
function inferirDominioProibidos(condicao: string): DslCondition | null {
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

const RELACIONAIS = /^(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)\s*(>=|<=|>|<)\s*(?:"([^"]*)"|'([^']*)'|(\d+))$/;

function inferirIntervalo(condicao: string): DslCondition | null {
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
    posicao: { inicio0: parseInt(inicio, 10), fim0: parseInt(fim, 10) },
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
const EXIGENCIA_POR_RESIDUO: Record<string, ExigenciaNumericoBranco> = {
  "\\s|==|0": "numerico_preenchido",
  "\\s|!=|0": "branco",
  "\\d|==|1": "numerico",
};

function inferirNumericoBranco(condicao: string): DslCondition | null {
  const partes = splitLogicalClauses(condicao, "||");
  if (partes.length !== 2) return null;

  const isNaNMatch = stripOuterParens(partes[0]).match(
    /^isNaN\((res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)\)$/
  );
  if (!isNaNMatch) return null;

  const residuoMatch = stripOuterParens(partes[1]).match(
    /^(res\[[^\]]+\])\.substring\((\d+),\s*(\d+)\)\.replace\(\/(\\s|\\d)\/g,\s*(?:''|"")\)\.length\s*(===|!==|==|!=)\s*(\d+)$/
  );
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
    posicao: { inicio0: parseInt(inicio, 10), fim0: parseInt(fim, 10) },
    exige,
    residuo: { padrao, operador, valor: parseInt(valor, 10) },
  };
}


