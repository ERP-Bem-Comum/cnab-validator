# Refatoração de legibilidade — Rust e TypeScript

**Objetivo:** deixar `crates/` e `tools/spec-extractor/src/` mais legíveis e com menos boilerplate **sem
mudar comportamento**. Specs byte a byte iguais, paridade intacta, todo comentário de *porquê* preservado.

**Ponto de partida (2026-12-11, `main` em `d0cfad8`):** `cargo test` verde (65 testes), `bun test` verde
(241, 4 pulados — `golden` sem corpus local), `typecheck`, `reproduce` e `paridade` sem diff.

## Fundamentos (acervo)

- **Refatorar é mudar estrutura sem mudar comportamento observável, em passos pequenos com testes
  verdes.** "If someone says their code was broken for a couple of days while they are refactoring,
  you can be pretty sure they were not refactoring." (Fowler, *Refactoring*, cap. 2, pp. 56-57;
  `refactoring/02-principles-in-refactoring#2`). Daí a regra deste plano: **um item = um commit**,
  com o gate inteiro verde antes do próximo.
- **Dois chapéus.** Enquanto refatora, não se acrescenta funcionalidade (Fowler, cap. 2, pp. 57-58;
  `#4`). Bug encontrado no caminho vira **commit separado** (`fix:`), nunca carona num `refactor:`.
- **Comentário não é cheiro; é cheiro quando é desodorante.** O que explica *por que* fica (Fowler,
  cap. 3, pp. 98-99; `refactoring/03-bad-smells-in-code#30`). Os comentários longos deste projeto são
  do segundo tipo e ficam.
- **Polimorfismo não é para todo condicional.** "I've come across people who argue that all examples
  of conditional logic should be replaced with polymorphism. I don't agree." (Fowler, cap. 10,
  pp. 301-303; `refactoring/10-simplifying-conditional-logic#12`). Shvets: com algoritmos sem estado,
  funções bastam no lugar de classes Strategy (*Mergulho nos Padrões de Projeto*, cap. "Strategy";
  `mergulho-nos-padroes-de-projeto/45-strategy#9`); Valente alerta contra a "paternite"
  (*Engenharia de Software Moderna*, cap. 6.13; `engenharia-de-software-moderna/06-padroes-de-projeto#36`).
  Por isso os matchers viram **lista ordenada de funções**, não hierarquia de classes, e os `match`
  de `Condicao` ficam.
- **Esconder a decisão que muda** (Parnas 1972; `on-the-criteria-to-be-used-in-decomposing-systems/01-…#21`).
  O JS do banco é essa decisão; o JSON dos specs é a fronteira. Nenhum item cruza a fronteira, e o
  runner TS continua sem código em comum com o extrator — a independência do oráculo é o ponto dele.
- **Descida recursiva: uma função por construção da gramática, com um helper de consumo de token**
  (Aho et al., *Compiladores*, 2.4.2, pp. 41-42; `compiladores/02-um-tradutor-simples-dirigido-por-sintaxe#41`).
  É o alvo do tokenizador/parser de `expressao.rs`.
- **Duplicação é o sintoma; dependência é o problema** (Beck, *TDD*, cap. 5, p. 28;
  `tdd-desenvolvimento-guiado-por-testes/05-dinheiro-multi-moeda#5`).

## Gate (rodar depois de cada item)

```bash
cargo fmt --all && cargo clippy --all-targets -- -D warnings && cargo test
cd tools/spec-extractor && bun run typecheck && bun test && bun run reproduce \
  && bun run paridade && git diff --exit-code ../paridade ../specs
```

## Fora do escopo (correção, commit `fix:` próprio)

- [x] `POST /retorno` cru declara `charset=iso-8859-1` e envia a `String` em UTF-8
  (`crates/cnab-validator-api/src/lib.rs:229`): acento na remessa vira 2 bytes e desloca as colunas
  seguintes do retorno. Codificar a saída de volta em latin-1, com teste de remessa acentuada.

## Rust (`crates/`)

Do mecânico ao estrutural.

- [x] **R1. Pequenos do clippy:** `map_or`, closures redundantes, `impl Parser<'_, '_>`,
  `Some(erro.0)` sem clone, `BTreeSet<&str>`, literais em teste.
- [x] **R2. Delimitador de linha** (`api/arquivo.rs:71-99`): contagem por `matches` no lugar do laço manual.
- [x] **R3. `aplicar_spec`** (`core/lib.rs`): `alvo_da_regra()` único; `linhas_da_regra` devolve `Range`.
- [x] **R4. API** (`api/lib.rs`): `Estado::layout()`; `Erro::novo()`; `tamanhos_linha` do próprio `Layout`
  (conferido igual ao índice nos 4 layouts); `validar` devolve `Json<Veredito>`.
- [x] **R5. `serde(default)` no container** de `Cenario` e `ParametrosRetorno`.
- [x] **R6. Retorno** (`retorno/lib.rs`): `gerar` quebrado em `validar_cenario` + `codigos_da_linha`
  (sem clones); `||` redundante; `conferir` com `zip`; `sobrescrever()` comum a `escrever` e
  `marcar_como_retorno`; `Posicao::largura()`; `TipoRegistro` local no lugar de `&'static str`.
- [x] **R7. `relacional_js`** com `ordem<T: PartialOrd>`. **Não** tocar `numero_js`, `parece_decimal`,
  `formatar_numero`.
- [x] **R8. `avaliar_condicao`** (136 linhas): uma função por arquétipo; `Calculo<'a>` como visão
  emprestada de `base/modulo/dobra/resultado` (sem `serde(flatten)`, incompatível com
  `deny_unknown_fields`) — some com os acessores de `VariavelDaGuarda`.
- [x] **R9. Convenção `i`/`j`** num só lugar: `Contexto::fluxo()`, usado por `expressao.rs` e `condicao.rs`.
- [x] **R10. Tokenizador/parser** (`expressao.rs`): `ler_string/ler_regex/ler_numero/ler_nome`;
  `Token::Simbolo(&'static str)`; `espiar()`/`avancar()`; `atomo()` comum a `primario` e
  `termo_aritmetico`. **Não** tocar o curto-circuito nem `pular_operando`.
- [x] **R11 (decisão). Operador como enum** com `serde(try_from)`: `comparar` passa a ser total. Muda
  comportamento num caso: operador desconhecido no spec passa de *não avaliada* a **falha na carga**
  — mesma linha de `deny_unknown_fields`.
- [x] **R12 (decisão). `thiserror`** nos três tipos de erro manuais (~50 linhas). Única dependência nova.
- [x] **R13 (decisão). Crate dev-only `cnab-testes`** com `raiz()`, `catalogo()`, `corpus()` — hoje
  repetidos nos 4 `tests/`.

**Não mexer:** `Condicao::alvo()/tipo()` (o `match` é o contrato; macro esconderia), `flatten` em
qualquer struct, enums de uma variante para `natureza`/`severidade`, `Regra.registro` como enum (lista
aberta), a taxonomia de registro de `expressao::contexto_de_linha` (transcrição fiel do banco).

## TypeScript (`tools/spec-extractor/src/`)

- [x] **T1.** Apagar `posicaoPropria` morta (`rule-mapper.ts:648`) e o re-export sem uso de `runner/condicao.ts:293`.
- [x] **T2. Tipos nomeados:** `ParcelaBase`, `FaixaDeResto`, `Posicao` (data clump com 14 ocorrências),
  `CondicaoDe<T>` no lugar dos `Extract<…>` repetidos.
- [x] **T3. `ast-walker`:** apagar `visitWithGuard`; os três ramos do `alternate` viram um; `ordem: number`.
- [x] **T4. `inferirParte`** reaproveita `inferirCondicao`; inline de `inferirDisjuncao`.
- [x] **T5. Partir `rule-mapper.ts`** (1.536 linhas) por Move Function, com re-exports:
  `dsl-tipos.ts`, `texto-js.ts`, `digito-calculo.ts`, `matchers/`; o `rule-mapper.ts` fica com
  `mapToDsl` + `inferirCondicao` (~250 linhas).
- [x] **T6. `inferirCondicaoSimples`** vira lista ordenada `MATCHERS` (Chain of Responsibility como
  array de funções). Os dois primeiros itens preservam a **fusão de cadeia**; a ordem é o contrato.
- [x] **T7. `mapToDsl`:** `normalizarFaixa()` e `posicaoPublicada()` (recebendo `colunas`, preservando a
  ordem das chaves do JSON).
- [x] **T8. Regex:** `padroes.ts` com `FAIXA`, `IDENT`, `OP_CMP` e `faixaDoMatch()`; teste descartável
  comparando `.source` antes/depois.
- [x] **T9.** `lerFaixaComFuncao()` e `resolverDigitoCalculado()` (duplicações do cálculo de dígito).
- [x] **T10. I/O compartilhado:** `spec-io.ts` (`carregarRegras`, `escreverJson`, `metaDoLayout`) no
  lugar das cópias em `golden.ts`, `paridade.ts`, `spec-generator.ts`, `index.ts`.
- [x] **T11. Runner:** `naoSuportadoComoNull()`; `disjuncao`/`conjuncao` num case; `linhaRelatada` uma vez.
- [x] **T12. `runPipeline`:** `processarTabelas()`/`processarRegras()`; laço único em
  `buildFunctionIndex`. **Cuidado:** só o ramo `tabelas` faz `rulesByLayout[layout] ??= []`, e isso
  define a ordem dos layouts no `index.json`.
- [ ] **T13 (decisão — fora deste ciclo).** Cálculo de dígito comum entre `digito-verificador.ts` e o runner — hoje
  divergem em operador desconhecido (`false` × erro). Unificar exige escolher um; não pode morar no
  runner.

**Não mexer:** o avaliador de guardas do runner; unificar `splitLogicalClauses` com o parser do runner
(tiraria a independência do oráculo); a fusão de cadeia; `ambienteDaCondicao`/`visivelPara`;
classificação por regex → AST (muda o JSON); renomear inglês → português.

## Estimativa

~200-300 linhas a menos em cada lado (~5-7%). O ganho é estrutural: `rule-mapper.ts` de 1.536 para
~250 linhas, `avaliar_condicao` e `tokenizar` deixam de ser funções longas, `inferirCondicaoSimples`
vira uma lista legível de matchers nomeados.
