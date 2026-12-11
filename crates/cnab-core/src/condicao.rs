//! Avaliação dos arquétipos da DSL sobre o arquivo.
//!
//! `None` significa **não avaliável** — é o que acontece com `custom` e com o que
//! depende de algo que o spec não carrega. Nunca devolver `Some(false)` nesses
//! casos é deliberado: regra silenciosamente aprovada cria falsa confiança.

use cnab_specs::{
    Calculo, Condicao, Limite, ModoComparacao, Operador, Posicao, Residuo, SentidoDominio,
    VariavelDaGuarda,
};

use crate::expressao::{Contexto, aplicar_replace, substring};
use crate::valor::{Valor, comparar, numero_js};

pub fn avaliar_condicao(condicao: &Condicao, ctx: &Contexto) -> Option<bool> {
    match condicao {
        Condicao::LiteralFixo {
            alvo,
            posicao,
            operador,
            valor,
            comparacao,
        } => avaliar_literal_fixo(alvo, posicao, *operador, valor, *comparacao, ctx),
        Condicao::Dominio {
            alvo,
            posicao,
            valores,
            sentido,
            comparacao,
        } => avaliar_dominio(alvo, posicao, valores, *sentido, *comparacao, ctx),
        Condicao::Intervalo {
            alvo,
            posicao,
            limites,
            comparacao,
        } => avaliar_intervalo(alvo, posicao, limites, *comparacao, ctx),
        Condicao::NumericoBranco {
            alvo,
            posicao,
            residuo,
            ..
        } => avaliar_numerico_branco(alvo, posicao, residuo, ctx),
        Condicao::CoerenciaRegistro {
            alvo,
            posicao,
            operador,
            outro,
            posicao_outro,
            ajuste,
            ajuste_outro,
        } => {
            let campo = ler_faixa(alvo, posicao, ctx)?;
            let outro = ler_faixa(outro, posicao_outro, ctx)?;
            Some(comparar(
                *operador,
                &deslocar(campo, *ajuste),
                &deslocar(outro, *ajuste_outro),
            ))
        }
        Condicao::NumeroDaLinha {
            alvo,
            posicao,
            operador,
            fluxo,
            ..
        } => avaliar_numero_da_linha(alvo, posicao, *operador, fluxo, ctx),
        Condicao::TamanhoLinha {
            alvo,
            operador,
            tamanho,
        } => avaliar_tamanho_linha(alvo, *operador, *tamanho, ctx),
        Condicao::DigitoVerificador {
            alvo,
            posicao,
            transformacao,
            ..
        } => avaliar_digito_verificador(
            alvo,
            posicao,
            transformacao.is_some(),
            &condicao.calculo()?,
            ctx,
        ),
        Condicao::Disjuncao { partes, .. } => {
            let mut algum = false;
            for parte in partes {
                algum |= avaliar_condicao(parte, ctx)?;
            }
            Some(algum)
        }
        Condicao::Conjuncao { partes, .. } => {
            let mut todos = true;
            for parte in partes {
                todos &= avaliar_condicao(parte, ctx)?;
            }
            Some(todos)
        }
        Condicao::Custom { .. } => None,
    }
}

fn avaliar_literal_fixo(
    alvo: &str,
    posicao: &Posicao,
    operador: Operador,
    valor: &str,
    comparacao: ModoComparacao,
    ctx: &Contexto,
) -> Option<bool> {
    let campo = ler_faixa(alvo, posicao, ctx)?;
    Some(comparar_literal(operador, &campo, valor, comparacao))
}

fn avaliar_dominio(
    alvo: &str,
    posicao: &Posicao,
    valores: &[String],
    sentido: SentidoDominio,
    comparacao: ModoComparacao,
    ctx: &Contexto,
) -> Option<bool> {
    let campo = ler_faixa(alvo, posicao, ctx)?;
    let mut casa_algum = false;
    for valor in valores {
        casa_algum |= comparar_literal(Operador::Igual, &campo, valor, comparacao);
    }
    // `permitidos` vem de conjunção de desigualdades: o erro é não casar
    // nenhum. `proibidos` vem de disjunção de igualdades: o erro é casar.
    Some(match sentido {
        SentidoDominio::Permitidos => !casa_algum,
        SentidoDominio::Proibidos => casa_algum,
    })
}

fn avaliar_intervalo(
    alvo: &str,
    posicao: &Posicao,
    limites: &[Limite],
    comparacao: ModoComparacao,
    ctx: &Contexto,
) -> Option<bool> {
    let campo = ler_faixa(alvo, posicao, ctx)?;
    let mut todos = true;
    for limite in limites {
        todos &= comparar_literal(limite.operador, &campo, &limite.valor, comparacao);
    }
    Some(todos)
}

fn avaliar_numerico_branco(
    alvo: &str,
    posicao: &Posicao,
    residuo: &Residuo,
    ctx: &Contexto,
) -> Option<bool> {
    let campo = ler_faixa(alvo, posicao, ctx)?;
    let resto = aplicar_replace(&campo, &residuo.padrao, "").ok()?;
    let residual = Valor::Numero(resto.chars().count() as f64);
    let numerico_invalido = Valor::texto(&campo).como_numero().is_nan();
    let residual_falha = comparar(
        residuo.operador,
        &residual,
        &Valor::Numero(residuo.valor as f64),
    );
    Some(numerico_invalido || residual_falha)
}

fn avaliar_numero_da_linha(
    alvo: &str,
    posicao: &Posicao,
    operador: Operador,
    fluxo: &str,
    ctx: &Contexto,
) -> Option<bool> {
    let campo = ler_faixa(alvo, posicao, ctx)?;
    let numero = indice_de(fluxo, ctx)?;
    // O fonte compara texto com número, e o `==` do JavaScript coage a
    // faixa: `"000006"` passa como 6.
    Some(comparar(
        operador,
        &Valor::Texto(campo),
        &Valor::Numero(numero as f64),
    ))
}

fn avaliar_tamanho_linha(
    alvo: &str,
    operador: Operador,
    tamanho: usize,
    ctx: &Contexto,
) -> Option<bool> {
    let indice = resolver_indice(alvo, ctx)?;
    let comprimento = ctx.linha(indice).chars().count();
    Some(comparar(
        operador,
        &Valor::Numero(comprimento as f64),
        &Valor::Numero(tamanho as f64),
    ))
}

fn avaliar_digito_verificador(
    alvo: &str,
    posicao: &Posicao,
    tem_transformacao: bool,
    calculo: &Calculo,
    ctx: &Contexto,
) -> Option<bool> {
    // A função que o fonte aplica à faixa antes de comparar não está no
    // spec — sem ela, calcular seria inventar um resultado.
    if tem_transformacao {
        return None;
    }
    let esperado = calcular_digito(calculo, ctx)?;
    let digito = ler_faixa(alvo, posicao, ctx)?;
    // O fonte compara sem aspas contra número e com aspas contra letra;
    // `==` cobre os dois com a mesma coerção que ele usa.
    Some(!crate::valor::igual_js(&Valor::Texto(digito), &esperado))
}

fn comparar_literal(
    operador: Operador,
    campo: &str,
    valor: &str,
    comparacao: ModoComparacao,
) -> bool {
    // Comparação frouxa é a do fonte contra literal sem aspas: o JavaScript
    // converte a faixa lida para número antes de comparar, e é isso que faz
    // `" 1"` passar como `01` e o campo em branco valer zero.
    let direita = match comparacao {
        ModoComparacao::Frouxa => Valor::Numero(crate::valor::numero_js(valor)),
        ModoComparacao::Estrita => Valor::texto(valor),
    };
    comparar(operador, &Valor::texto(campo), &direita)
}

/// Resto da soma ponderada, primeira metade do cálculo do dígito. O fonte também
/// o compara direto, sem virar dígito, para escolher qual regra aplicar.
pub fn calcular_resto(calculo: &Calculo, ctx: &Contexto) -> Option<f64> {
    let Calculo {
        base,
        modulo,
        dobra,
        ..
    } = *calculo;
    if modulo == 0 {
        return None;
    }
    // A função que o fonte aplica a cada parcela do CNPJ alfanumérico não está no
    // spec — sem ela, calcular seria inventar um resultado.
    if base.iter().any(|p| p.transformacao.is_some()) {
        return None;
    }

    let mut soma = 0.0;
    for parcela in base {
        let campo = ler_faixa(&parcela.alvo, &parcela.posicao(), ctx)?;
        let produto = Valor::texto(campo).como_numero() * parcela.peso as f64;
        // O fonte reduz parcela a parcela, antes de somar: reduzir o total daria
        // outro número.
        soma += match dobra {
            Some(d) if produto > d.limite as f64 => produto - d.subtrai as f64,
            _ => produto,
        };
    }
    if soma.is_nan() {
        return None;
    }

    Some(soma % modulo as f64)
}

pub fn calcular_digito(calculo: &Calculo, ctx: &Contexto) -> Option<Valor> {
    let resto = calcular_resto(calculo, ctx)?;

    // A ordem do fonte é a ordem de avaliação: a última atribuição que casa vence.
    let mut esperado: Option<Valor> = None;
    for faixa in calculo.resultado {
        let casa = match (faixa.operador, faixa.resto) {
            (Some(operador), Some(valor)) => comparar(
                operador,
                &Valor::Numero(resto),
                &Valor::Numero(valor as f64),
            ),
            _ => true,
        };
        if !casa {
            continue;
        }

        if let Some(valor) = &faixa.valor {
            esperado = Some(Valor::texto(valor));
            continue;
        }
        esperado = Some(avaliar_valor(&faixa.expressao, resto)?);
    }

    esperado
}

/// Avalia uma expressão que devolve valor (não booleano), como `11 - resto`.
fn avaliar_valor(fonte: &str, resto: f64) -> Option<Valor> {
    let limpo = fonte.trim();

    if let Some(interno) = literal_entre_aspas(limpo) {
        return Some(Valor::texto(interno));
    }
    if let Ok(inteiro) = limpo.parse::<i64>() {
        return Some(Valor::Numero(inteiro as f64));
    }

    // `11 - resto`: a única forma de expressão que o fonte usa no dígito.
    let (esquerda, direita) = limpo.split_once('-')?;
    let base: f64 = esquerda.trim().parse().ok()?;
    if direita.trim() != "resto" {
        return None;
    }
    Some(Valor::Numero(base - resto))
}

fn literal_entre_aspas(s: &str) -> Option<&str> {
    let bytes = s.as_bytes();
    if bytes.len() >= 2
        && (bytes[0] == b'"' || bytes[0] == b'\'')
        && bytes[bytes.len() - 1] == bytes[0]
        && !s[1..s.len() - 1].contains(bytes[0] as char)
    {
        return Some(&s[1..s.len() - 1]);
    }
    None
}

/// Resolve as variáveis que a guarda referencia. Variável que não se calcula fica
/// de fora, e a guarda que a cita passa a ser recusada por identificador
/// desconhecido — nunca aprovada com um valor inventado.
pub fn resolver_variaveis(variaveis: &[VariavelDaGuarda], ctx: &Contexto) -> Vec<(String, Valor)> {
    let mut resolvidas = Vec::new();
    for variavel in variaveis {
        let calculo = variavel.calculo();
        let valor = match variavel {
            VariavelDaGuarda::DigitoVerificador { .. } => calcular_digito(&calculo, ctx),
            VariavelDaGuarda::Resto { .. } => calcular_resto(&calculo, ctx).map(Valor::Numero),
        };
        if let Some(valor) = valor {
            resolvidas.push((variavel.nome().to_string(), valor));
        }
    }
    resolvidas
}

/// Aplica o deslocamento do fonte a uma faixa. Sem deslocamento a faixa segue
/// texto, e a comparação é textual; com deslocamento o `-` do JavaScript já
/// converteu para número antes de o operador ver os dois lados — inclusive
/// quando a conversão dá `NaN`, que é como o fonte reprova faixa não numérica.
fn deslocar(campo: String, ajuste: Option<i64>) -> Valor {
    match ajuste {
        None => Valor::Texto(campo),
        Some(delta) => Valor::Numero(numero_js(&campo) + delta as f64),
    }
}

fn ler_faixa(alvo: &str, posicao: &Posicao, ctx: &Contexto) -> Option<String> {
    let indice = resolver_indice(alvo, ctx)?;
    Some(substring(ctx.linha(indice), posicao.inicio0, posicao.fim0))
}

/// `res[i]`, `res[0]`, `res[i + 2]`, `res[j]` — o índice pode ser aritmético.
pub fn resolver_indice(alvo: &str, ctx: &Contexto) -> Option<i64> {
    let dentro = alvo.strip_prefix("res[")?.strip_suffix(']')?;
    indice_de(dentro.trim(), ctx)
}

fn indice_de(expressao: &str, ctx: &Contexto) -> Option<i64> {
    if let Ok(numero) = expressao.parse::<i64>() {
        return Some(numero);
    }

    if let Some((nome, resto)) = expressao.split_once(['+', '-']) {
        let operador = expressao.as_bytes()[nome.len()];
        let base = ctx.fluxo(nome.trim())?;
        let passo: i64 = resto.trim().parse().ok()?;
        return Some(if operador == b'+' {
            base + passo
        } else {
            base - passo
        });
    }

    ctx.fluxo(expressao)
}

#[cfg(test)]
mod testes {
    use super::*;
    use cnab_specs::{Dobra, Parcela};

    fn coerencia(ajuste: Option<i64>, ajuste_outro: Option<i64>) -> Condicao {
        Condicao::CoerenciaRegistro {
            alvo: "res[0]".into(),
            posicao: Posicao {
                inicio0: 0,
                fim0: 6,
            },
            operador: Operador::Diferente,
            outro: "res[1]".into(),
            posicao_outro: Posicao {
                inicio0: 0,
                fim0: 5,
            },
            ajuste,
            ajuste_outro,
        }
    }

    fn linhas(a: &str, b: &str) -> Vec<String> {
        vec![a.to_string(), b.to_string()]
    }

    #[test]
    fn o_deslocamento_tira_a_comparacao_do_texto_e_a_leva_para_o_numero() {
        // `"000004" - 2` é 2, e o `!=` coage `"00002"` para 2: não é erro. Sem o
        // deslocamento o fonte compararia dois textos de larguras diferentes,
        // que nunca casariam.
        let com_ajuste = coerencia(Some(-2), None);
        let arquivo = linhas("000004", "00002");
        assert_eq!(
            avaliar_condicao(&com_ajuste, &Contexto::novo(&arquivo, 0)),
            Some(false)
        );

        let divergente = linhas("000005", "00002");
        assert_eq!(
            avaliar_condicao(&com_ajuste, &Contexto::novo(&divergente, 0)),
            Some(true)
        );
    }

    #[test]
    fn faixa_nao_numerica_com_deslocamento_difere_de_tudo() {
        // `NaN` não é igual nem a si mesmo: o fonte reprova, e aprovar em
        // silêncio seria o oposto do que ele faz.
        let com_ajuste = coerencia(Some(-2), None);
        let arquivo = linhas("00000X", "00002");
        assert_eq!(
            avaliar_condicao(&com_ajuste, &Contexto::novo(&arquivo, 0)),
            Some(true)
        );
    }

    #[test]
    fn a_faixa_e_comparada_com_o_numero_1_based_da_linha() {
        // `j` e `i + 1` no fonte: na sexta linha vale 6, e "000006" coage para
        // 6. E como o trailer de arquivo declara a quantidade de registros.
        let condicao = Condicao::NumeroDaLinha {
            alvo: "res[i]".into(),
            posicao: Posicao {
                inicio0: 0,
                fim0: 6,
            },
            operador: Operador::Diferente,
            fluxo: "j".into(),
            variavel: "qtde_linha".into(),
        };
        let arquivo: Vec<String> = ["", "", "", "", "", "000006"]
            .iter()
            .map(ToString::to_string)
            .collect();
        assert_eq!(
            avaliar_condicao(&condicao, &Contexto::novo(&arquivo, 5)),
            Some(false)
        );
        assert_eq!(
            avaliar_condicao(&condicao, &Contexto::novo(&arquivo, 4)),
            Some(true)
        );
    }

    #[test]
    fn resolve_o_indice_pela_convencao_do_laco() {
        let arquivo: Vec<String> = Vec::new();
        let mut ctx = Contexto::novo(&arquivo, 4);
        ctx.variaveis.insert("n".into(), Valor::Numero(7.0));
        ctx.variaveis.insert("t".into(), Valor::texto("7"));
        let casos = [
            ("res[0]", Some(0)),
            ("res[i]", Some(4)),
            ("res[j]", Some(5)),
            ("res[i + 2]", Some(6)),
            ("res[i+2]", Some(6)),
            ("res[j - 1]", Some(4)),
            ("res[ i ]", Some(4)),
            ("res[n]", Some(7)),
            ("res[-1]", Some(-1)),
            ("res[x]", None),
            ("res[t]", None),
            ("res[i + x]", None),
            ("res[i + 1 + 1]", None),
            ("res[]", None),
            ("i", None),
            ("res[i", None),
        ];
        for (alvo, esperado) in casos {
            assert_eq!(resolver_indice(alvo, &ctx), esperado, "{alvo}");
        }
    }

    #[test]
    fn a_reducao_e_aplicada_parcela_a_parcela_nao_ao_total() {
        // 9*2 = 18 passa de 9 e vira 9; 8*2 = 16 vira 7. Soma 16, resto 6. Sem a
        // reducao a soma seria 34 e o resto 4 — outro digito.
        let base = vec![
            Parcela {
                alvo: "res[0]".into(),
                inicio0: 0,
                fim0: 1,
                peso: 2,
                transformacao: None,
            },
            Parcela {
                alvo: "res[0]".into(),
                inicio0: 1,
                fim0: 2,
                peso: 2,
                transformacao: None,
            },
        ];
        let arquivo = vec!["98".to_string()];
        let ctx = Contexto::novo(&arquivo, 0);
        let dobra = Dobra {
            limite: 9,
            subtrai: 9,
        };
        let calculo = |dobra| Calculo {
            base: &base,
            modulo: 10,
            dobra,
            resultado: &[],
        };
        assert_eq!(calcular_resto(&calculo(Some(dobra)), &ctx), Some(6.0));
        assert_eq!(calcular_resto(&calculo(None), &ctx), Some(4.0));
    }

    #[test]
    fn sem_deslocamento_a_comparacao_segue_textual() {
        // As mesmas faixas, sem ajuste: `"000004"` contra `"00002"` são textos
        // diferentes, e o fonte acusa. É a regra de banco único por lote.
        let sem_ajuste = coerencia(None, None);
        let arquivo = linhas("000004", "00002");
        assert_eq!(
            avaliar_condicao(&sem_ajuste, &Contexto::novo(&arquivo, 0)),
            Some(true)
        );
    }
}
