// Vocabulário da DSL: o contrato que `tools/specs/` publica e que `cnab-specs` consome.
// Só tipos — nada aqui executa.

/**
 * Modo de comparação do fonte. O validador oficial compara o resultado de
 * `substring()` — sempre string — ora contra literal entre aspas, ora contra
 * literal numérico. No segundo caso o JavaScript coage os tipos, e um campo em
 * branco passa a valer zero. Um motor que compare bytes não reproduz isso, então
 * o modo precisa viajar no spec.
 */
export type ModoComparacao = "estrita" | "frouxa";

/**
 * O que o fonte exige da faixa nas condições construídas com `isNaN(...) || ...`.
 * As três formas usam o mesmo `isNaN` e divergem só no teste residual, mas pedem
 * coisas opostas: uma exige conteúdo numérico, a outra exige branco.
 */
export type ExigenciaNumericoBranco =
  /** `replace(/\d/g,'').length == 1` — sobra um caractere não numérico. */
  | "numerico"
  /** `replace(/\s/g,'').length == 0` — nada sobra depois de tirar os espaços. */
  | "numerico_preenchido"
  /** `replace(/\s/g,'').length != 0` — sobra conteúdo onde deveria haver branco. */
  | "branco";

/** Faixa de um registro, no formato do `substring(inicio0, fim0)` do fonte. */
export type Posicao = { inicio0: number; fim0: number };

/** Parcela do somatório ponderado de um dígito verificador. */
export type ParcelaBase = {
  alvo: string;
  inicio0: number;
  fim0: number;
  peso: number;
  /** Função aplicada à parcela antes de multiplicar, quando existe. */
  transformacao: string | null;
};

/** Dígito esperado para uma faixa de resto, na ordem em que o fonte decide. */
export type FaixaDeResto = {
  /** null quando a atribuição é incondicional — é o valor padrão do fonte. */
  operador: string | null;
  resto: number | null;
  /** Literal, quando o fonte atribui um literal. */
  valor: string | null;
  /** Expressão do fonte com a variável de resto renomeada para `resto`. */
  expressao: string;
};

export type DslCondition =
  | {
      tipo: "literal_fixo";
      alvo: string;
      posicao: Posicao;
      /** Operador já resolvido: `!(a == b)` vira `!=`. */
      operador: string;
      valor: string;
      comparacao: ModoComparacao;
    }
  | {
      tipo: "numerico_branco";
      alvo: string;
      posicao: Posicao;
      exige: ExigenciaNumericoBranco;
      /** Teste residual literal do fonte, para reprodução byte a byte. */
      residuo: { padrao: string; operador: string; valor: number };
    }
  | {
      tipo: "dominio";
      alvo: string;
      posicao: Posicao;
      valores: string[];
      /**
       * `permitidos`: conjunção de desigualdades — erro quando o campo não é
       * nenhum dos valores. `proibidos`: disjunção de igualdades — erro quando é
       * algum deles.
       */
      sentido: "permitidos" | "proibidos";
      comparacao: ModoComparacao;
    }
  /**
   * Faixa comparada com um dígito que o fonte calcula: soma ponderada, resto da
   * divisão por `modulo`, e o valor esperado por faixa de resto.
   *
   * Cobre os dois algoritmos que o validador usa, e é `modulo` — com `dobra`,
   * quando existe — que diz qual: módulo 11 na agência, na conta e na inscrição;
   * módulo 10 com redução por parcela no código de barras do Segmento O.
   */
  | {
      tipo: "digito_verificador";
      alvo: string;
      /** Faixa do dígito informado no arquivo. */
      posicao: Posicao;
      /** Parcelas do somatório, na ordem do fonte. */
      base: ParcelaBase[];
      modulo: number;
      /**
       * Redução por parcela do somatório, antes de somar; `null` é a soma
       * ponderada direta.
       */
      dobra: Dobra | null;
      /**
       * Dígito esperado por faixa de resto, na ordem em que o fonte decide. O
       * fonte repete o bloco de cálculo por valor informado no dígito, então uma
       * mesma faixa de resto pode ter resultado diferente em cada ramo — a guarda
       * da regra diz qual ramo é este.
       */
      resultado: FaixaDeResto[];
      /** Função aplicada à faixa antes de comparar, quando existe. */
      transformacao: string | null;
      /** Nome da variável do fonte que carrega o dígito calculado. */
      variavel: string;
      documento: string;
    }
  | {
      tipo: "coerencia_registro";
      alvo: string;
      posicao: Posicao;
      operador: string;
      outro: string;
      posicao_outro: Posicao;
      /**
       * Deslocamento constante que o fonte soma a um dos lados antes de comparar:
       * `res[i].substring(8, 13) != res[j].substring(8, 13) - 1` é o sequencial
       * que deve avançar de um em um, e `substring(17, 23) - 2` é a quantidade de
       * registros do lote descontando header e trailer.
       *
       * **Presença de ajuste muda o tipo da comparação.** Sem ele o fonte compara
       * duas strings, byte a byte; com ele o `-` do JavaScript converte o lado
       * ajustado para número e o `==` coage o outro — `"00002" - 1` é `1`, e
       * `"00001"` passa. Faixa não numérica vira `NaN`, que difere de tudo: o
       * fonte reporta erro, e é isso que o motor precisa reproduzir.
       */
      ajuste: number | null;
      ajuste_outro: number | null;
    }
  /**
   * Faixa comparada com a **variável de fluxo do laço**, não com um literal nem
   * com outra faixa. É como o fonte confere a quantidade de registros do arquivo
   * (`qtde_reg != qtde_linha`, com `qtde_linha = j`) e o sequencial de registro
   * do CNAB 400 (`substring(394, 400) != j`).
   *
   * `j` vale `i + 1` no fonte, então é o número 1-based da linha corrente — o
   * mesmo valor que o trailer de arquivo tem de declarar. O motor resolve `fluxo`
   * pelo mesmo caminho que já resolve `res[j]`: a convenção do laço é uma só, e
   * duplicá-la aqui em forma de número abriria espaço para as duas divergirem.
   *
   * A comparação é numérica: o fonte compara texto com um número, e o `==` do
   * JavaScript coage a faixa.
   */
  | {
      tipo: "numero_da_linha";
      alvo: string;
      posicao: Posicao;
      operador: string;
      /** Expressão de fluxo a que o lado direito se resolve: `i`, `j`, `i + 1`. */
      fluxo: string;
      /**
       * Nome que a condição escreve, quando o fonte passa por uma variável
       * intermediária (`qtde_linha`). Igual a `fluxo` quando compara direto.
       */
      variavel: string;
    }
  | { tipo: "tamanho_linha"; alvo: string; operador: string; tamanho: number }
  /**
   * Comparação relacional contra literal: `>`, `>=`, `<`, `<=`. Vários limites
   * sobre a mesma faixa descrevem um intervalo (o fonte usa `>= 'a' && <= 'z'`
   * para rejeitar minúscula). Com literal numérico a comparação é numérica; com
   * literal entre aspas é lexicográfica — daí `comparacao` valer aqui também.
   */
  | {
      tipo: "intervalo";
      alvo: string;
      posicao: Posicao;
      limites: { operador: string; valor: string }[];
      comparacao: ModoComparacao;
    }
  /**
   * Disjunção do fonte: o validador encadeia com `||` vários testes sobre faixas
   * diferentes e emite uma única mensagem. Erro quando qualquer parte é verdadeira.
   * Só é publicada quando *todas* as partes têm arquétipo próprio — uma parte
   * `custom` derrubaria a regra inteira para `custom`, que é onde ela deve ficar.
   */
  | { tipo: "disjuncao"; alvo: string; partes: DslCondition[] }
  /**
   * Conjunção de testes sobre faixas diferentes com uma única mensagem — a
   * combinação proibida entre dois campos. Erro só quando todas as partes valem.
   */
  | { tipo: "conjuncao"; alvo: string; partes: DslCondition[] }
  | { tipo: "custom"; alvo: string };

/** A variante da DSL com este `tipo`: evita repetir `Extract<DslCondition, ...>`. */
export type CondicaoDe<T extends DslCondition["tipo"]> = Extract<DslCondition, { tipo: T }>;

export interface DslRule {
  id: string;
  funcao_origem: string;
  linha_fonte: number;
  registro: string;
  /** Segundo registro citado na mensagem — alvo da comparação em regras de coerência. */
  registro_referenciado: string | null;
  /** "guarda" quando o tipo veio da estrutura do fonte, "mensagem" quando veio do texto. */
  registro_origem: "guarda" | "mensagem" | null;
  registro_alvo: string[];
  /** Faixa efetivamente lida pela condição — é o que um motor de validação deve usar. */
  colunas: [number, number];
  /**
   * Faixa que a mensagem declara, quando difere de `colunas`. O fonte costuma
   * reportar o campo inteiro (ex.: o CNPJ) enquanto testa só uma parte dele
   * (ex.: o dígito verificador); as duas informações são distintas e ambas úteis.
   */
  colunas_mensagem: [number, number] | null;
  posicoes: {
    alvo: string;
    inicio0: number;
    fim0: number;
    colunas: [number, number];
    tamanho: number;
  }[];
  condicao: DslCondition;
  condicao_original: string;
  /** Guardas dos `if` externos; null quando a regra está no nível raiz da função. */
  condicao_guarda: string | null;
  /**
   * Variáveis que a guarda referencia, com o cálculo que as define. Sem isto a
   * guarda do segundo dígito é ilegível — ela compara a faixa com o **primeiro**
   * dígito, que o fonte calculou antes do `if`.
   */
  variaveis_guarda: VariavelDaGuarda[] | null;
  descricao: string;
  mensagem: string;
  natureza: string;
  severidade: string;
}

/**
 * Variável do fonte que a guarda da regra referencia, resolvida como cálculo.
 *
 * A guarda `res[0].substring(30, 31) == dv1` não diz nada sozinha: `dv1` é o
 * dígito que o fonte calculou antes do `if`. Sem publicar o cálculo, a regra que
 * ela protege — a do segundo dígito — não é avaliável por motor nenhum.
 */
export type VariavelDaGuarda = {
  /** Nome no fonte, que é como a guarda a referencia. */
  nome: string;
  base: ParcelaBase[];
  modulo: number;
  dobra: Dobra | null;
} & (
  | {
      /** Dígito calculado: a guarda compara a faixa do arquivo com ele. */
      tipo: "digito_verificador";
      /** Mesma forma do arquétipo `digito_verificador`: última faixa que casa vence. */
      resultado: FaixaDeResto[];
    }
  | {
      /**
       * O resto da divisão, sem virar dígito. O fonte compara faixas de resto
       * entre si para escolher qual dígito exigir — é assim que ele decide o
       * cálculo do segmento O.
       */
      tipo: "resto";
    }
);

/**
 * Redução aplicada a cada parcela quando o produto passa do limite. É o módulo
 * 10 do código de barras: o fonte escreve um `if` por posição
 * (`if (faixa * 2 > 9) soma = (faixa * 2) - 9; else soma = faixa * 2`).
 *
 * Publicada com os números do fonte, não como um nome de algoritmo: o limite e o
 * valor subtraído coincidem em 9 aqui, e assumir isso esconderia a diferença se
 * o banco mudar um dos dois. `null` é a soma ponderada direta do módulo 11.
 *
 * A redução é **por parcela, antes de somar** — aplicá-la ao total daria outro
 * número. E só é publicada quando *todas* as parcelas têm a mesma: soma mista é
 * forma que o fonte não mostrou, e o cálculo fica sem publicar, o que deixa a
 * regra não avaliável em vez de avaliada por um algoritmo inventado.
 */
export interface Dobra {
  limite: number;
  subtrai: number;
}
