import type { RawRule } from "./ast-walker.js";
import { resolverVariaveisDaGuarda } from "./digito-calculo.js";
import type { DslCondition, DslRule, Posicao } from "./dsl-tipos.js";
import { type ContextoRegra, inferirCondicaoSimples } from "./matchers/index.js";
import { extrairPosicoesDaCondicao, splitLogicalClauses, stripOuterParens } from "./texto-js.js";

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
function posicaoDoArquetipo(condicao: DslCondition): Posicao | null {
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

/**
 * Faixa invertida (`fim0 < inicio0`) é defeito do fonte ou da extração: avisa e
 * troca os extremos, em vez de publicar uma posição que um motor leria de trás.
 */
function normalizarFaixa(faixa: Posicao, aviso: string, logger: Logger): Posicao {
  if (faixa.fim0 >= faixa.inicio0) return faixa;
  logger.warn(aviso);
  return { inicio0: faixa.fim0, fim0: faixa.inicio0 };
}

/** Entrada de `posicoes` no spec. A ordem das chaves é a ordem do JSON publicado. */
function posicaoPublicada(
  alvo: string,
  inicio0: number,
  fim0: number,
  colunas: [number, number]
): DslRule["posicoes"][number] {
  return { alvo, inicio0, fim0, colunas, tamanho: fim0 - inicio0 };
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
  const origem = `[${layout}:${raw.funcao_origem}:${raw.linha_fonte}]`;
  if (faixasDoAlvo.length > 0) {
    inicio0 = Math.min(...faixasDoAlvo.map((f) => f.inicio0));
    fim0 = Math.max(...faixasDoAlvo.map((f) => f.fim0));
    colunas = [inicio0 + 1, fim0];
  } else if (posicoesCondicao) {
    ({ inicio0, fim0 } = normalizarFaixa(
      posicoesCondicao,
      `${origem} Posições invertidas na condição: ${condicaoPropria}`,
      logger
    ));
    colunas = [inicio0 + 1, fim0];
  } else {
    colunas = raw.colunas ?? [0, 0];
    const inicioDaMensagem = colunas[0] > 0 ? colunas[0] - 1 : 0;
    ({ inicio0, fim0 } = normalizarFaixa(
      {
        inicio0: inicioDaMensagem,
        fim0: colunas[1] > 0 ? colunas[1] : inicioDaMensagem + 1,
      },
      `${origem} Colunas invertidas: [${colunas[0]}, ${colunas[1]}]`,
      logger
    ));
  }

  const mensagemLimpa = raw.mensagem.replace(/<br>/g, "").trim();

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
        ? faixasCompostas.map((f) =>
            posicaoPublicada(f.alvo, f.inicio0, f.fim0, [f.inicio0 + 1, f.fim0])
          )
        : [posicaoPublicada(alvo, inicio0, fim0, colunas)],
    condicao,
    condicao_original: raw.condicao_original,
    condicao_guarda: raw.condicao_guarda ?? null,
    variaveis_guarda: resolverVariaveisDaGuarda(
      raw.condicao_guarda,
      raw.ambiente_guarda
    ),
    descricao: mensagemLimpa,
    mensagem: mensagemLimpa,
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


