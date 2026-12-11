//! Avaliador das guardas, que a DSL não modela e o spec preserva como texto.
//!
//! Não é um interpretador de JavaScript: reconhece exatamente as formas que o
//! validador do Bradesco usa e **recusa** o resto. Guarda não reconhecida faz a
//! regra ser reportada como não avaliada — nunca como aprovada.
//!
//! É o espelho de `tools/spec-extractor/src/runner/expressao.ts`. Os dois
//! precisam concordar sobre o mesmo corpus, e é isso que o teste de paridade
//! verifica; divergir aqui é divergir do validador oficial.

use std::collections::HashMap;
use std::fmt;

use crate::valor::{Valor, comparar, numero_js};

#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ExpressaoNaoSuportada(pub String);

impl fmt::Display for ExpressaoNaoSuportada {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}", self.0)
    }
}

impl std::error::Error for ExpressaoNaoSuportada {}

pub struct Contexto<'a> {
    /// Linhas do arquivo, sem quebra de linha.
    pub linhas: &'a [String],
    /// Índice 0-based da linha corrente (`i` no fonte).
    pub i: usize,
    /// Variáveis já resolvidas — o dígito calculado antes do `if`, por exemplo.
    pub variaveis: HashMap<String, Valor>,
}

impl<'a> Contexto<'a> {
    pub fn novo(linhas: &'a [String], i: usize) -> Self {
        Self {
            linhas,
            i,
            variaveis: HashMap::new(),
        }
    }

    /// A convenção do laço do fonte, num lugar só: `i` é a linha corrente, `j`
    /// vale `i + 1` (a seguinte, ou o número 1-based da corrente), e o resto são
    /// as variáveis numéricas já resolvidas. Quem lê `res[...]` e quem avalia a
    /// guarda passam por aqui, para as duas não poderem divergir.
    pub fn fluxo(&self, nome: &str) -> Option<i64> {
        match nome {
            "i" => Some(self.i as i64),
            "j" => Some(self.i as i64 + 1),
            outro => match self.variaveis.get(outro) {
                Some(Valor::Numero(n)) => Some(*n as i64),
                _ => None,
            },
        }
    }

    /// `res[k]` fora dos limites é texto vazio, não erro — o fonte não checa nada.
    pub fn linha(&self, indice: i64) -> &str {
        if indice < 0 {
            return "";
        }
        self.linhas.get(indice as usize).map_or("", String::as_str)
    }
}

/// Recorte por posição de caractere, como `String.substring` do JavaScript:
/// índice além do fim devolve o que houver, sem estourar.
pub fn substring(texto: &str, inicio: usize, fim: usize) -> String {
    let (inicio, fim) = if inicio > fim {
        (fim, inicio)
    } else {
        (inicio, fim)
    };
    texto
        .chars()
        .skip(inicio)
        .take(fim.saturating_sub(inicio))
        .collect()
}

#[derive(Debug, Clone, PartialEq)]
enum Token {
    Numero(f64),
    Texto(String),
    Nome(String),
    Regex(String),
    Simbolo(&'static str),
}

/// Os símbolos que o fonte usa, **os mais longos primeiro**: `==` tem de ser
/// tentado antes de `=` e `<=` antes de `<`.
const SIMBOLOS: [&str; 21] = [
    "===", "!==", "==", "!=", "<=", ">=", "&&", "||", "(", ")", "[", "]", ".", ",", "+", "-", "*",
    "<", ">", "!", "%",
];

fn tokenizar(fonte: &str) -> Result<Vec<Token>, ExpressaoNaoSuportada> {
    let chars: Vec<char> = fonte.chars().collect();
    let mut tokens = Vec::new();
    let mut i = 0;

    while i < chars.len() {
        let c = chars[i];

        if c.is_whitespace() {
            i += 1;
        } else if c == '"' || c == '\'' {
            let (token, proximo) = ler_string(&chars, i)?;
            tokens.push(token);
            i = proximo;
        } else if c == '/' {
            let (token, proximo) = ler_regex(&chars, i)?;
            tokens.push(token);
            i = proximo;
        } else if c.is_ascii_digit() {
            let (token, proximo) = ler_numero(&chars, i);
            tokens.push(token);
            i = proximo;
        } else if c.is_ascii_alphabetic() || c == '_' || c == '$' {
            let (token, proximo) = ler_nome(&chars, i);
            tokens.push(token);
            i = proximo;
        } else if let Some(simbolo) = SIMBOLOS.iter().find(|s| comeca_com(&chars[i..], s)) {
            tokens.push(Token::Simbolo(simbolo));
            i += simbolo.chars().count();
        } else {
            return Err(ExpressaoNaoSuportada(format!(
                "caractere não suportado: {c}"
            )));
        }
    }

    Ok(tokens)
}

fn comeca_com(chars: &[char], simbolo: &str) -> bool {
    simbolo
        .chars()
        .enumerate()
        .all(|(k, c)| chars.get(k) == Some(&c))
}

/// Cada `ler_*` recebe a posição do primeiro caractere do token e devolve o
/// token com a posição seguinte.
fn ler_string(chars: &[char], inicio: usize) -> Result<(Token, usize), ExpressaoNaoSuportada> {
    let aspa = chars[inicio];
    let corpo = &chars[inicio + 1..];
    let Some(tamanho) = corpo.iter().position(|c| *c == aspa) else {
        return Err(ExpressaoNaoSuportada("string sem fechamento".into()));
    };
    let valor: String = corpo[..tamanho].iter().collect();
    Ok((Token::Texto(valor), inicio + 1 + tamanho + 1))
}

/// `/\s/g` e `/\d/g` do `replace`: só estes dois aparecem no fonte.
fn ler_regex(chars: &[char], inicio: usize) -> Result<(Token, usize), ExpressaoNaoSuportada> {
    let fim = (inicio + 1..chars.len()).find(|k| chars[*k] == '/');
    let Some(fim) = fim else {
        return Err(ExpressaoNaoSuportada("regex sem fechamento".into()));
    };
    let corpo: String = chars[inicio + 1..fim].iter().collect();
    // Os modificadores (`g`) não mudam nada aqui.
    let mut proximo = fim + 1;
    while proximo < chars.len() && chars[proximo].is_ascii_lowercase() {
        proximo += 1;
    }
    Ok((Token::Regex(corpo), proximo))
}

fn ler_numero(chars: &[char], inicio: usize) -> (Token, usize) {
    let tamanho = chars[inicio..]
        .iter()
        .take_while(|c| c.is_ascii_digit() || **c == '.')
        .count();
    let bruto: String = chars[inicio..inicio + tamanho].iter().collect();
    (Token::Numero(numero_js(&bruto)), inicio + tamanho)
}

fn ler_nome(chars: &[char], inicio: usize) -> (Token, usize) {
    let tamanho = chars[inicio..]
        .iter()
        .take_while(|c| c.is_ascii_alphanumeric() || **c == '_' || **c == '$')
        .count();
    let nome: String = chars[inicio..inicio + tamanho].iter().collect();
    (Token::Nome(nome), inicio + tamanho)
}

/// Variáveis que o fonte recalcula a cada linha e que aparecem nas guardas. São
/// **booleanas** sobre a linha corrente, não índices — o que explica a forma
/// `Header_arquivo < i > Trailer_arquivo`, cuja avaliação passa por duas
/// coerções.
fn contexto_de_linha(nome: &str, linha: &str) -> Option<bool> {
    match nome {
        "Header_arquivo" => Some(numero_js(&substring(linha, 3, 17)) == 0.0),
        "Trailer_arquivo" => Some(numero_js(&substring(linha, 3, 8)) == 99999.0),
        "Header_lote" => {
            Some(numero_js(&substring(linha, 7, 8)) == 1.0 && substring(linha, 8, 9) == "C")
        }
        "Trailer_lote" => Some(
            numero_js(&substring(linha, 7, 8)) == 5.0 && numero_js(&substring(linha, 8, 17)) == 0.0,
        ),
        _ => None,
    }
}

struct Parser<'a, 'ctx> {
    tokens: Vec<Token>,
    pos: usize,
    ctx: &'a Contexto<'ctx>,
}

impl Parser<'_, '_> {
    fn avaliar(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let valor = self.ou()?;
        if self.pos < self.tokens.len() {
            return Err(ExpressaoNaoSuportada(
                "sobrou token depois da expressão".into(),
            ));
        }
        Ok(valor)
    }

    /// `&&` e `||` têm curto-circuito, como no fonte. Não é detalhe de
    /// desempenho: a guarda começa identificando o registro e só depois compara o
    /// dígito, então numa linha que não é aquele registro o validador nunca chega
    /// à parte que depende do cálculo. Avaliar os dois lados faria a regra ser
    /// recusada em toda linha do arquivo por uma expressão que o fonte não olha.
    fn ou(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let mut esquerda = self.e()?;
        while self.consumir_simbolo("||") {
            if esquerda.verdadeiro() {
                self.pular_operando(&["||"]);
                continue;
            }
            esquerda = self.e()?;
        }
        Ok(esquerda)
    }

    fn e(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let mut esquerda = self.comparacao()?;
        while self.consumir_simbolo("&&") {
            if !esquerda.verdadeiro() {
                self.pular_operando(&["&&", "||"]);
                continue;
            }
            esquerda = self.comparacao()?;
        }
        Ok(esquerda)
    }

    /// Associatividade à esquerda: `a < b > c` é `(a < b) > c`, como no
    /// JavaScript — e o resultado booleano volta a ser comparado como número.
    fn comparacao(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let mut esquerda = self.unario()?;
        loop {
            let Some(operador) = self.espiar_simbolo() else {
                return Ok(esquerda);
            };
            if !matches!(
                operador,
                "===" | "!==" | "==" | "!=" | "<=" | ">=" | "<" | ">"
            ) {
                return Ok(esquerda);
            }
            self.pos += 1;
            let direita = self.unario()?;
            let resultado = comparar(operador, &esquerda, &direita).ok_or_else(|| {
                ExpressaoNaoSuportada(format!("operador não suportado: {operador}"))
            })?;
            esquerda = Valor::Booleano(resultado);
        }
    }

    fn unario(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        if self.consumir_simbolo("!") {
            return Ok(Valor::Booleano(!self.unario()?.verdadeiro()));
        }
        if self.consumir_simbolo("-") {
            return Ok(Valor::Numero(-self.unario()?.como_numero()));
        }
        let primario = self.primario()?;
        self.sufixos(primario)
    }

    fn primario(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let Some(token) = self.avancar() else {
            return Err(ExpressaoNaoSuportada("expressão incompleta".into()));
        };

        match &token {
            Token::Simbolo("(") => {
                let valor = self.ou()?;
                self.exigir_simbolo(")")?;
                Ok(valor)
            }
            // `[i + 3]` aparece como número de linha em mensagem; nas guardas, o
            // array literal de um elemento vale pelo elemento.
            Token::Simbolo("[") => {
                let valor = self.ou()?;
                self.exigir_simbolo("]")?;
                Ok(valor)
            }
            Token::Texto(t) => Ok(Valor::Texto(t.clone())),
            outro => self.atomo(outro).unwrap_or_else(|| {
                Err(ExpressaoNaoSuportada(format!(
                    "token inesperado: {outro:?}"
                )))
            }),
        }
    }

    /// O que `primario` e `termo_aritmetico` aceitam em comum: número e nome.
    /// `None` quando o token não é nenhum dos dois.
    fn atomo(&mut self, token: &Token) -> Option<Result<Valor, ExpressaoNaoSuportada>> {
        match token {
            Token::Numero(n) => Some(Ok(Valor::Numero(*n))),
            Token::Nome(nome) => Some(self.nome(nome)),
            _ => None,
        }
    }

    fn nome(&mut self, nome: &str) -> Result<Valor, ExpressaoNaoSuportada> {
        if nome == "res" {
            self.exigir_simbolo("[")?;
            let indice = self.aritmetica()?;
            self.exigir_simbolo("]")?;
            return Ok(Valor::texto(self.ctx.linha(indice as i64)));
        }

        if nome == "isNaN" {
            self.exigir_simbolo("(")?;
            let valor = self.ou()?;
            self.exigir_simbolo(")")?;
            return Ok(Valor::Booleano(valor.como_numero().is_nan()));
        }

        // `i` e `j` (que vale `i + 1` no fonte) vêm da convenção única do laço.
        if matches!(nome, "i" | "j") {
            if let Some(indice) = self.ctx.fluxo(nome) {
                return Ok(Valor::Numero(indice as f64));
            }
        }

        if let Some(booleano) = contexto_de_linha(nome, self.ctx.linha(self.ctx.i as i64)) {
            return Ok(Valor::Booleano(booleano));
        }

        if let Some(valor) = self.ctx.variaveis.get(nome) {
            return Ok(valor.clone());
        }

        // Chamada de função do fonte que o spec não modela — o CNPJ alfanumérico
        // é a que aparece aqui. Distinguir da variável não resolvida importa: uma
        // se fecha publicando o cálculo, a outra só extraindo a função.
        if self.espiar_simbolo() == Some("(") {
            return Err(ExpressaoNaoSuportada(format!(
                "função do fonte não modelada: {nome}"
            )));
        }

        Err(ExpressaoNaoSuportada(format!(
            "identificador desconhecido: {nome}"
        )))
    }

    /// Índice de `res[...]`: aceita `i`, `0`, `i + 2`, `i - 1`.
    fn aritmetica(&mut self) -> Result<f64, ExpressaoNaoSuportada> {
        let mut valor = self.termo_aritmetico()?.como_numero();
        loop {
            if self.consumir_simbolo("+") {
                valor += self.termo_aritmetico()?.como_numero();
                continue;
            }
            if self.consumir_simbolo("-") {
                valor -= self.termo_aritmetico()?.como_numero();
                continue;
            }
            return Ok(valor);
        }
    }

    fn termo_aritmetico(&mut self) -> Result<Valor, ExpressaoNaoSuportada> {
        let Some(token) = self.avancar() else {
            return Err(ExpressaoNaoSuportada("índice incompleto".into()));
        };
        self.atomo(&token)
            .unwrap_or_else(|| Err(ExpressaoNaoSuportada("índice não suportado".into())))
    }

    fn sufixos(&mut self, valor: Valor) -> Result<Valor, ExpressaoNaoSuportada> {
        let mut atual = valor;
        while self.consumir_simbolo(".") {
            let Some(Token::Nome(metodo)) = self.avancar() else {
                return Err(ExpressaoNaoSuportada(
                    "acesso a propriedade não suportado".into(),
                ));
            };

            match metodo.as_str() {
                "length" => {
                    atual = Valor::Numero(atual.como_texto().chars().count() as f64);
                }
                "substring" => {
                    self.exigir_simbolo("(")?;
                    let inicio = self.aritmetica()?;
                    self.exigir_simbolo(",")?;
                    let fim = self.aritmetica()?;
                    self.exigir_simbolo(")")?;
                    atual = Valor::Texto(substring(
                        &atual.como_texto(),
                        inicio.max(0.0) as usize,
                        fim.max(0.0) as usize,
                    ));
                }
                "replace" => {
                    self.exigir_simbolo("(")?;
                    let Some(Token::Regex(padrao)) = self.avancar() else {
                        return Err(ExpressaoNaoSuportada("replace sem padrão literal".into()));
                    };
                    self.exigir_simbolo(",")?;
                    let substituto = self.ou()?;
                    self.exigir_simbolo(")")?;
                    atual = Valor::Texto(aplicar_replace(
                        &atual.como_texto(),
                        &padrao,
                        &substituto.como_texto(),
                    )?);
                }
                outro => {
                    return Err(ExpressaoNaoSuportada(format!(
                        "método não suportado: {outro}"
                    )));
                }
            }
        }
        Ok(atual)
    }

    /// Consome o operando que não será avaliado. Para no primeiro dos `ate` que
    /// estiver no nível externo de parênteses — o que estiver dentro de um grupo
    /// pertence ao operando descartado.
    fn pular_operando(&mut self, ate: &[&str]) {
        let mut nivel = 0i32;
        while self.pos < self.tokens.len() {
            if let Token::Simbolo(s) = &self.tokens[self.pos] {
                match *s {
                    "(" | "[" => nivel += 1,
                    ")" | "]" => {
                        if nivel == 0 {
                            return;
                        }
                        nivel -= 1;
                    }
                    outro if nivel == 0 && ate.contains(&outro) => return,
                    _ => {}
                }
            }
            self.pos += 1;
        }
    }

    fn espiar(&self) -> Option<&Token> {
        self.tokens.get(self.pos)
    }

    /// Consome o token corrente e o devolve.
    fn avancar(&mut self) -> Option<Token> {
        let token = self.tokens.get(self.pos).cloned();
        if token.is_some() {
            self.pos += 1;
        }
        token
    }

    fn espiar_simbolo(&self) -> Option<&'static str> {
        match self.espiar() {
            Some(Token::Simbolo(s)) => Some(s),
            _ => None,
        }
    }

    fn consumir_simbolo(&mut self, simbolo: &str) -> bool {
        if self.espiar_simbolo() == Some(simbolo) {
            self.pos += 1;
            return true;
        }
        false
    }

    fn exigir_simbolo(&mut self, simbolo: &str) -> Result<(), ExpressaoNaoSuportada> {
        if self.consumir_simbolo(simbolo) {
            Ok(())
        } else {
            Err(ExpressaoNaoSuportada(format!("esperava {simbolo}")))
        }
    }
}

/// Só as duas classes que o fonte usa. Padrão diferente é recusado em vez de
/// aproximado: `replace` errado muda o resultado do teste residual.
pub fn aplicar_replace(
    texto: &str,
    padrao: &str,
    substituto: &str,
) -> Result<String, ExpressaoNaoSuportada> {
    let manter: fn(char) -> bool = match padrao {
        r"\s" => |c: char| !c.is_whitespace(),
        r"\d" => |c: char| !c.is_ascii_digit(),
        outro => {
            return Err(ExpressaoNaoSuportada(format!(
                "padrão de replace não suportado: {outro}"
            )));
        }
    };

    let mut saida = String::with_capacity(texto.len());
    for c in texto.chars() {
        if manter(c) {
            saida.push(c);
        } else {
            saida.push_str(substituto);
        }
    }
    Ok(saida)
}

/// Avalia a expressão do fonte. Devolve erro no que não reconhece.
pub fn avaliar_expressao(fonte: &str, ctx: &Contexto) -> Result<bool, ExpressaoNaoSuportada> {
    let tokens = tokenizar(fonte)?;
    let mut parser = Parser {
        tokens,
        pos: 0,
        ctx,
    };
    Ok(parser.avaliar()?.verdadeiro())
}

#[cfg(test)]
mod testes {
    use super::*;

    fn linhas(v: &[&str]) -> Vec<String> {
        v.iter().map(ToString::to_string).collect()
    }

    #[test]
    fn le_fora_dos_limites_como_texto_vazio() {
        let l = linhas(&["237"]);
        let ctx = Contexto::novo(&l, 0);
        assert!(avaliar_expressao(r#"res[9].substring(0, 3) == """#, &ctx).unwrap());
    }

    #[test]
    fn curto_circuita_como_o_javascript() {
        let l = linhas(&["237000"]);
        let ctx = Contexto::novo(&l, 0);
        assert!(
            !avaliar_expressao(
                r#"res[0].substring(0, 3) == "999" && res[0].substring(0, 1) == dv1"#,
                &ctx
            )
            .unwrap()
        );
        assert!(
            avaliar_expressao(r#"res[0].substring(0, 3) == "237" || naoExiste == 1"#, &ctx)
                .unwrap()
        );
        // Com a esquerda verdadeira o lado direito volta a ser exigido: o
        // curto-circuito não pode virar desculpa para aprovar o que não se sabe.
        assert!(
            avaliar_expressao(r#"res[0].substring(0, 3) == "237" && naoExiste == 1"#, &ctx)
                .is_err()
        );
    }

    #[test]
    fn reproduz_a_comparacao_encadeada_de_posicionamento() {
        // `Header_arquivo < i > Trailer_arquivo` é `(bool < i) > bool`, com duas
        // coerções: as variáveis são booleanas sobre a linha corrente.
        let l = linhas(&[
            "23700000000000000",
            "23710000000000000",
            "23730000000000000",
            "237999990000000000",
        ]);
        let ctx0 = Contexto::novo(&l, 0);
        let ctx2 = Contexto::novo(&l, 2);
        assert!(!avaliar_expressao("Header_arquivo < i > Trailer_arquivo", &ctx0).unwrap());
        assert!(avaliar_expressao("Header_arquivo < i > Trailer_arquivo", &ctx2).unwrap());
    }

    #[test]
    fn recusa_o_que_nao_reconhece() {
        let l = linhas(&["237"]);
        let ctx = Contexto::novo(&l, 0);
        let erro = avaliar_expressao("funcaoDesconhecida(res[0]) == 1", &ctx).unwrap_err();
        assert!(erro.0.contains("função do fonte não modelada"));
    }

    #[test]
    fn resolve_variavel_fornecida() {
        let l = linhas(&["237"]);
        let mut ctx = Contexto::novo(&l, 0);
        ctx.variaveis.insert("banco".into(), Valor::Numero(237.0));
        assert!(avaliar_expressao("res[0].substring(0, 3) == banco", &ctx).unwrap());
    }

    #[test]
    fn replace_so_conhece_as_classes_do_fonte() {
        assert_eq!(aplicar_replace("  12  ", r"\s", "").unwrap(), "12");
        assert_eq!(aplicar_replace("a1b2", r"\d", "").unwrap(), "ab");
        assert!(aplicar_replace("x", r"\w", "").is_err());
    }
}
