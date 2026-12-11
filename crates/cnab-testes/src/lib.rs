//! Apoio dos testes de integração: onde ficam os specs versionados e o corpus.
//!
//! Existe só para os quatro crates não repetirem `raiz()`, `catalogo()` e a
//! leitura do corpus. É dev-dependency de todos e não carrega lógica de produção:
//! a decodificação latin-1 que a API aplica ao corpo da requisição continua em
//! `cnab-validator-api`, e é ela que os testes de API exercitam.

use std::path::PathBuf;

use cnab_specs::Catalogo;

/// A raiz do repositório.
pub fn raiz() -> PathBuf {
    PathBuf::from(env!("CARGO_MANIFEST_DIR")).join("../..")
}

/// Os specs versionados em `tools/specs/`.
///
/// # Panics
/// Quando os specs não casam com o contrato: é o que os testes querem descobrir.
pub fn catalogo() -> Catalogo {
    Catalogo::carregar(raiz().join("tools/specs")).expect("specs versionados")
}

/// Um arquivo do corpus de fixture, em bytes: CNAB é posicional em bytes, e quem
/// decide como decodificá-los é o teste.
///
/// # Panics
/// Quando o arquivo não existe.
pub fn corpus(nome: &str) -> Vec<u8> {
    let caminho = raiz()
        .join("tools/spec-extractor/tests/fixtures/corpus")
        .join(nome);
    std::fs::read(&caminho).unwrap_or_else(|e| panic!("corpus {nome}: {e}"))
}
