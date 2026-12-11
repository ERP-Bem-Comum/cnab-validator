// Dígito verificador: reconstrói, a partir do ambiente que o walker captura, o cálculo que o
// fonte faz antes do `if` (soma ponderada, resto, dígito esperado por faixa de resto).

import type { AtribuicaoFonte } from "./ast-walker.js";
import type {
  Dobra,
  DslCondition,
  FaixaDeResto,
  ParcelaBase,
  Posicao,
  VariavelDaGuarda,
} from "./dsl-tipos.js";
import { FAIXA, faixaDoMatch, IDENT, IDENTIFICADORES, LITERAL, OP_CMP } from "./padroes.js";
import { splitSoma, stripOuterParens } from "./texto-js.js";

const SO_IDENT = new RegExp(String.raw`^${IDENT}$`);
const SO_LITERAL = new RegExp(String.raw`^${LITERAL}$`);
/** Início do texto: a faixa embrulhada numa função (grupos 1-4) ou a faixa nua (5-7). */
const FAIXA_COM_FUNCAO = new RegExp(String.raw`^(?:(${IDENT})\(${FAIXA}\)|${FAIXA})`);
const DIFERENTE_DE_VARIAVEL = new RegExp(String.raw`^\s*(!==|!=)\s*(${IDENT})$`);
const VEZES_PESO = new RegExp(String.raw`^\s*\*\s*(\d+)$`);
const GUARDA_DE_RESTO = new RegExp(String.raw`^(${IDENT})\s*(${OP_CMP})\s*(\d+)$`);
const PRODUTO_DE_FAIXA = new RegExp(String.raw`^${FAIXA}\s*\*\s*(\d+)$`);
const PRODUTO_DE_FAIXA_REDUZIDO = new RegExp(
  String.raw`^\(${FAIXA}\s*\*\s*(\d+)\)\s*-\s*(\d+)$`
);
const EXCESSO_DO_PRODUTO = new RegExp(String.raw`^${FAIXA}\s*\*\s*(\d+)\s*>\s*(\d+)$`);

/**
 * Lê no começo do texto uma faixa, nua ou passada por uma função
 * (`res[0].substring(1, 2)` ou `fn(res[0].substring(1, 2))`), e devolve o que
 * sobra depois dela para o chamador conferir. O CNPJ alfanumérico é o caso da
 * função: ele passa cada posição por ela antes de comparar ou multiplicar.
 */
function lerFaixaComFuncao(texto: string): {
  transformacao: string | null;
  alvo: string;
  posicao: Posicao;
  resto: string;
} | null {
  const m = texto.match(FAIXA_COM_FUNCAO);
  if (!m) return null;
  const grupo = m[1] === undefined ? 5 : 2;
  return {
    transformacao: m[1] ?? null,
    alvo: m[grupo],
    posicao: faixaDoMatch(m, grupo + 1),
    resto: texto.slice(m[0].length),
  };
}

/**
 * O dígito que a variável carrega, com o cálculo inteiro: o dígito esperado por
 * faixa de resto e a soma ponderada que dá o resto. `null` quando qualquer das
 * duas metades não se resolve — publicar só uma inventaria o resto.
 */
function resolverDigitoCalculado(
  nome: string,
  ambiente: Record<string, AtribuicaoFonte[]>
): {
  faixas: FaixaDeResto[];
  base: ParcelaBase[];
  modulo: number;
  dobra: Dobra | null;
} | null {
  const resultado = resolverResultado(nome, ambiente);
  if (!resultado) return null;

  const calculo = resolverResto(resultado.varResto, ambiente);
  if (!calculo) return null;

  return { faixas: resultado.faixas, ...calculo };
}

/**
 * Resolve as variáveis que as guardas citam. Só publica o que se resolve
 * inteiro: variável de forma não reconhecida fica de fora, e a guarda que
 * depende dela continua não avaliável — que é o resultado honesto, em vez de um
 * cálculo inventado que aprovaria arquivo errado.
 */
export function resolverVariaveisDaGuarda(
  condicaoGuarda: string | null | undefined,
  ambiente: Record<string, AtribuicaoFonte[]> | undefined
): VariavelDaGuarda[] | null {
  if (!condicaoGuarda || !ambiente) return null;

  const citadas = new Set(condicaoGuarda.match(IDENTIFICADORES) ?? []);
  const variaveis: VariavelDaGuarda[] = [];

  for (const nome of citadas) {
    if (!(nome in ambiente)) continue;

    const digito = resolverDigitoCalculado(nome, ambiente);
    if (digito) {
      variaveis.push({
        nome,
        tipo: "digito_verificador",
        base: digito.base,
        modulo: digito.modulo,
        dobra: digito.dobra,
        resultado: digito.faixas,
      });
      continue;
    }

    // A guarda também compara o resto direto, sem passar por dígito: é como o
    // fonte escolhe qual cálculo exigir no segmento O.
    const resto = resolverResto(nome, ambiente);
    if (resto) {
      variaveis.push({
        nome,
        tipo: "resto",
        base: resto.base,
        modulo: resto.modulo,
        dobra: resto.dobra,
      });
    }
  }

  // Ordem estável: o id da regra é determinístico e o spec inteiro precisa ser.
  variaveis.sort((a, b) => a.nome.localeCompare(b.nome));
  return variaveis.length > 0 ? variaveis : null;
}

/**
 * O fonte calcula o dígito verificador antes do `if` — soma ponderada, resto da
 * divisão, e um `if` por faixa de resto atribuindo o dígito esperado a uma
 * variável. A condição da regra só compara a faixa com essa variável, então o
 * arquétipo só se resolve com o ambiente que o walker capturou.
 */
export function inferirDigitoVerificador(
  condicao: string,
  ambiente: Record<string, AtribuicaoFonte[]> | undefined,
  mensagem: string
): DslCondition | null {
  if (!ambiente) return null;

  const leitura = lerFaixaComFuncao(condicao);
  const comparacao = leitura?.resto.match(DIFERENTE_DE_VARIAVEL);
  if (!leitura || !comparacao) return null;
  const variavel = comparacao[2];

  const digito = resolverDigitoCalculado(variavel, ambiente);
  if (!digito) return null;

  return {
    tipo: "digito_verificador",
    alvo: leitura.alvo,
    posicao: leitura.posicao,
    base: digito.base,
    modulo: digito.modulo,
    dobra: digito.dobra,
    resultado: digito.faixas,
    transformacao: leitura.transformacao,
    variavel,
    documento: inferirDocumento(`${condicao} ${mensagem}`),
  };
}

interface ResultadoDoDigito {
  varResto: string;
  faixas: FaixaDeResto[];
}

/**
 * O fonte escreve o dígito esperado em duas formas: um valor padrão
 * incondicional (`dv1 = 11 - resto1`) que os `if` seguintes sobrescrevem, e um
 * `if` por faixa de resto. A ordem é significativa — a última atribuição que
 * casa é a que vale —, então `faixas` preserva a ordem do fonte.
 */
function resolverResultado(
  variavel: string,
  ambiente: Record<string, AtribuicaoFonte[]>
): ResultadoDoDigito | null {
  const atribuicoes = ambiente[variavel];
  if (!atribuicoes || atribuicoes.length === 0) return null;

  let varResto: string | null = null;
  const brutas: {
    quando: string | null;
    /** A guarda de resto já casada, para não casar de novo no fim. */
    guarda: RegExpMatchArray | null;
    expressao: string;
  }[] = [];

  for (const a of atribuicoes) {
    if (a.operador !== "=") return null;

    if (!a.quando) {
      brutas.push({ quando: null, guarda: null, expressao: a.expressao });
      continue;
    }

    const guarda = stripOuterParens(a.quando).match(GUARDA_DE_RESTO);
    if (!guarda) return null;

    const [, nome] = guarda;
    if (varResto && varResto !== nome) return null;
    varResto = nome;
    brutas.push({ quando: a.quando, guarda, expressao: a.expressao });
  }

  // Sem nenhuma condicional, a variável de resto só pode vir do valor padrão.
  if (!varResto) {
    varResto =
      brutas
        .flatMap((b) => b.expressao.match(IDENTIFICADORES) ?? [])
        .find((nome) => ambiente[nome] !== undefined) ?? null;
  }
  if (!varResto || brutas.length === 0) return null;

  const nomeResto = varResto;
  const faixas = brutas.map((b) => {
    const { guarda } = b;
    const literal = b.expressao.match(SO_LITERAL);
    return {
      operador: guarda ? guarda[2] : null,
      resto: guarda ? parseInt(guarda[3], 10) : null,
      valor: literal ? (literal[1] ?? literal[2] ?? literal[3]) : null,
      // A expressão viaja com o nome canônico `resto`: um motor não conhece o
      // nome que a variável tem no fonte.
      expressao: b.expressao.replace(new RegExp(`\\b${nomeResto}\\b`, "g"), "resto"),
    };
  });

  return { varResto, faixas };
}

/**
 * Parcela guardada numa variável por um par `if`/`else`:
 *
 * ```js
 * if (res[i].substring(17, 18) * 2 > 9) soma1 = (res[i].substring(17, 18) * 2) - 9;
 * else                                  soma1 = res[i].substring(17, 18) * 2
 * ```
 *
 * As duas atribuições precisam falar da **mesma** faixa com o **mesmo** peso, e
 * as guardas precisam ser uma a negação da outra sobre o mesmo produto. Qualquer
 * folga aqui publicaria um cálculo que o fonte não faz.
 */
function resolverParcelaComDobra(
  nome: string,
  ambiente: Record<string, AtribuicaoFonte[]>
): { parcela: ParcelaBase; dobra: Dobra } | null {
  const atribuicoes = ambiente[nome];
  if (!atribuicoes || atribuicoes.length !== 2) return null;
  if (atribuicoes.some((a) => a.operador !== "=")) return null;

  // O ramo do excesso subtrai; o outro é o produto puro. A ordem no fonte é
  // sempre essa, mas quem decide qual é qual é a forma, não a posição.
  const reduzido = atribuicoes.find((a) => /\)\s*-\s*\d+$/.test(a.expressao.trim()));
  const direto = atribuicoes.find((a) => a !== reduzido);
  if (!reduzido || !direto) return null;

  const mDireto = stripOuterParens(direto.expressao).trim().match(PRODUTO_DE_FAIXA);
  const mReduzido = reduzido.expressao.trim().match(PRODUTO_DE_FAIXA_REDUZIDO);
  if (!mDireto || !mReduzido) return null;

  // Mesma faixa e mesmo peso nos dois ramos: senão não é a mesma parcela.
  for (let i = 1; i <= 4; i++) {
    if (mDireto[i] !== mReduzido[i]) return null;
  }

  const guardaExcesso = reduzido.quando
    ? stripOuterParens(reduzido.quando).trim().match(EXCESSO_DO_PRODUTO)
    : null;
  if (!guardaExcesso) return null;
  for (let i = 1; i <= 4; i++) {
    if (guardaExcesso[i] !== mDireto[i]) return null;
  }
  // O ramo direto tem de ser exatamente a negação do outro; sem isso a variável
  // pode ter uma terceira origem que o walker não mostrou.
  if (direto.quando !== `(!${reduzido.quando})`) return null;

  return {
    parcela: {
      alvo: mDireto[1],
      ...faixaDoMatch(mDireto, 2),
      peso: parseInt(mDireto[4], 10),
      transformacao: null,
    },
    dobra: {
      limite: parseInt(guardaExcesso[5], 10),
      subtrai: parseInt(mReduzido[5], 10),
    },
  };
}

/**
 * Soma cujas parcelas são nomes de variáveis, cada uma com a dobra do módulo 10.
 * Só devolve algo quando **todas** as parcelas têm a mesma redução: soma mista é
 * forma que o fonte não mostrou, e encaixá-la à força inventaria um algoritmo.
 */
function parseSomaComDobra(
  expressao: string,
  ambiente: Record<string, AtribuicaoFonte[]>
): { base: ParcelaBase[]; dobra: Dobra } | null {
  const nomes = splitSoma(expressao).map((p) => p.trim());
  if (nomes.length < 2) return null;
  if (!nomes.every((n) => SO_IDENT.test(n))) return null;

  const base: ParcelaBase[] = [];
  let dobra: Dobra | null = null;
  for (const nome of nomes) {
    const resolvida = resolverParcelaComDobra(nome, ambiente);
    if (!resolvida) return null;
    if (dobra === null) {
      dobra = resolvida.dobra;
    } else if (
      dobra.limite !== resolvida.dobra.limite ||
      dobra.subtrai !== resolvida.dobra.subtrai
    ) {
      return null;
    }
    base.push(resolvida.parcela);
  }

  return dobra ? { base, dobra } : null;
}

function resolverResto(
  varResto: string,
  ambiente: Record<string, AtribuicaoFonte[]>
): { base: ParcelaBase[]; modulo: number; dobra: Dobra | null } | null {
  const atribuicoes = ambiente[varResto];
  if (!atribuicoes || atribuicoes.length === 0) return null;

  let fonte: string | null = null;
  let modulo: number | null = null;

  for (const a of atribuicoes) {
    if (a.operador === "=") {
      const comModulo = a.expressao.match(/^(.+?)\s*%\s*(\d+)$/);
      if (comModulo) {
        fonte = comModulo[1];
        modulo = parseInt(comModulo[2], 10);
      } else {
        fonte = a.expressao;
      }
      continue;
    }
    if (a.operador === "%=") {
      const valor = a.expressao.match(/^(\d+)$/);
      if (!valor) return null;
      modulo = parseInt(valor[1], 10);
      continue;
    }
    return null;
  }

  if (!fonte || modulo === null) return null;

  // A soma costuma estar numa variável intermediária (`sm`).
  const somaFonte = fonte.match(SO_IDENT)
    ? ultimaExpressao(ambiente[fonte])
    : fonte;
  if (!somaFonte) return null;

  const base = parseSomaPonderada(somaFonte);
  if (base) return { base, modulo, dobra: null };

  // Módulo 10: cada parcela vive numa variável própria, com a redução por
  // excesso escrita num `if`/`else` antes da soma.
  const comDobra = parseSomaComDobra(somaFonte, ambiente);
  if (comDobra) return { base: comDobra.base, modulo, dobra: comDobra.dobra };

  return null;
}

export function ultimaExpressao(atribuicoes: AtribuicaoFonte[] | undefined): string | null {
  if (!atribuicoes || atribuicoes.length === 0) return null;
  const ultima = atribuicoes[atribuicoes.length - 1];
  return ultima.operador === "=" ? ultima.expressao : null;
}

function parseSomaPonderada(expressao: string): ParcelaBase[] | null {
  const parcelas = splitSoma(expressao);
  if (parcelas.length < 2) return null;

  const base: ParcelaBase[] = [];
  // Cada parcela é `faixa * peso`, com a faixa possivelmente passada por uma função.
  for (const parcela of parcelas) {
    const leitura = lerFaixaComFuncao(parcela);
    const vezesPeso = leitura?.resto.match(VEZES_PESO);
    if (!leitura || !vezesPeso) return null;

    base.push({
      alvo: leitura.alvo,
      ...leitura.posicao,
      peso: parseInt(vezesPeso[1], 10),
      transformacao: leitura.transformacao,
    });
  }
  return base;
}

function inferirDocumento(texto: string): string {
  // A pista costuma estar na mensagem, que é escrita em português com acento.
  const normalizado = texto
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
  if (normalizado.includes("cnpj")) return "cnpj";
  if (normalizado.includes("cpf")) return "cpf";
  if (normalizado.includes("agencia")) return "agencia";
  if (normalizado.includes("conta")) return "conta";
  return "desconhecido";
}
