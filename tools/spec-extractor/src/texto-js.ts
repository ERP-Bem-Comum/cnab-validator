// Leitura textual do fonte JavaScript do validador: divisão de cláusulas, parênteses e
// faixas `substring`. Funções puras sobre string, sem conhecer a DSL além de `Posicao`.
//
// Não é compartilhado com `runner/expressao.ts` de propósito: o runner é o oráculo e
// não pode depender do código que ele confere.

import type { Posicao } from "./dsl-tipos.js";

/** Todas as faixas que a condição lê do alvo, na ordem em que aparecem. */
export function todasAsFaixas(condicao: string, alvo: string): Posicao[] {
  const escaped = alvo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`${escaped}\\.substring\\((\\d+),\\s*(\\d+)\\)`, "g");
  const faixas: Posicao[] = [];
  for (const m of condicao.matchAll(regex)) {
    faixas.push({ inicio0: parseInt(m[1], 10), fim0: parseInt(m[2], 10) });
  }
  return faixas;
}

export function extrairPosicoesDaCondicao(
  condicao: string,
  alvo: string = "res[0]"
): Posicao | null {
  // Tenta extrair a posição da substring do alvo específico (ex: res[0].substring(a,b))
  // para evitar usar o primeiro .substring() da condição quando há múltiplos res[...].
  const escaped = alvo.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const specific = new RegExp(`${escaped}\\.substring\\((\\d+),\\s*(\\d+)\\)`);
  const specificMatch = condicao.match(specific);
  if (specificMatch) {
    return {
      inicio0: parseInt(specificMatch[1], 10),
      fim0: parseInt(specificMatch[2], 10),
    };
  }

  // Fallback: primeiro .substring() encontrado. Pode ser impreciso quando a
  // condição referencia mais de um res[...]; nesses casos o consumidor deve
  // tratar as colunas com cautela.
  const fallback = condicao.match(/\.substring\((\d+),\s*(\d+)\)/);
  if (!fallback) return null;
  return { inicio0: parseInt(fallback[1], 10), fim0: parseInt(fallback[2], 10) };
}

/**
 * Divide uma conjunção até o fim, entrando nos parênteses.
 *
 * O fonte agrupa a cadeia de desigualdades dentro de um `if` já parentizado, e o
 * split de um nível só devolve `(A && B)` como cláusula única — o que esconde a
 * cadeia do matcher de domínio.
 */
export function splitConjuncaoProfunda(expr: string): string[] {
  const partes = splitLogicalClauses(expr, "&&");
  if (partes.length === 1) return partes;
  return partes.flatMap((parte) =>
    // Uma parte que ainda é conjunção vira as suas próprias cláusulas.
    splitLogicalClauses(parte, "&&").length > 1 ? splitConjuncaoProfunda(parte) : [parte]
  );
}

export function splitLogicalClauses(expr: string, operador: "&&" | "||"): string[] {
  const base = stripOuterParens(expr);
  const char0 = operador[0];

  const parts: string[] = [];
  let current = "";
  let depth = 0;
  let inQuote = false;
  let quoteChar = "";

  for (let i = 0; i < base.length; i++) {
    const char = base[i];
    const prev = base[i - 1];

    if (inQuote) {
      current += char;
      if (char === quoteChar && prev !== "\\") inQuote = false;
      continue;
    }

    if (char === '"' || char === "'") {
      inQuote = true;
      quoteChar = char;
      current += char;
      continue;
    }

    if (char === "(") {
      depth++;
      current += char;
      continue;
    }

    if (char === ")") {
      depth--;
      current += char;
      continue;
    }

    if (char === char0 && base[i + 1] === char0 && depth === 0) {
      parts.push(stripOuterParens(current.trim()));
      current = "";
      i++;
      continue;
    }

    current += char;
  }

  if (current.trim()) parts.push(stripOuterParens(current.trim()));
  return parts;
}

export function stripOuterParens(s: string): string {
  let trimmed = s.trim();
  let stripped: string;
  while ((stripped = stripBalancedParens(trimmed)) !== trimmed) {
    trimmed = stripped;
  }
  return trimmed;
}

function stripBalancedParens(s: string): string {
  if (!s.startsWith("(") || !s.endsWith(")")) return s;
  let depth = 0;
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "(") depth++;
    else if (s[i] === ")") {
      depth--;
      if (depth === 0 && i < s.length - 1) return s;
    }
  }
  return s.slice(1, -1).trim();
}

/** Soma no nível de topo: `+` dentro de `res[i + 1]` ou de parênteses não separa parcela. */
export function splitSoma(expressao: string): string[] {
  const partes: string[] = [];
  let atual = "";
  let profundidade = 0;

  for (const char of stripOuterParens(expressao)) {
    if (char === "(" || char === "[") profundidade++;
    else if (char === ")" || char === "]") profundidade--;

    if (char === "+" && profundidade === 0) {
      partes.push(atual.trim());
      atual = "";
      continue;
    }
    atual += char;
  }
  if (atual.trim()) partes.push(atual.trim());
  return partes;
}
