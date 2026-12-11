// Leitura e escrita dos specs versionados em `tools/specs/`: um lugar só para o formato
// em disco, que o reprodutor byte a byte (`bun run reproduce`) exige idêntico.

import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LAYOUTS, type LayoutMetadata, SPECS_DIR } from "./config.js";
import type { DslRule } from "./rule-mapper.js";

/** Regras de um layout, lidas do spec versionado. */
export function carregarRegras(layout: string, specsDir: string = SPECS_DIR): DslRule[] {
  const caminho = join(specsDir, "layouts", `${layout}.json`);
  return JSON.parse(readFileSync(caminho, "utf-8")).regras as DslRule[];
}

/** JSON com 2 espaços e quebra de linha final: o formato dos arquivos versionados. */
export function escreverJson(caminho: string, valor: unknown): void {
  writeFileSync(caminho, JSON.stringify(valor, null, 2) + "\n", "utf-8");
}

/** Metadados do layout, ou erro: layout fora de `LAYOUTS` nunca é ignorado em silêncio. */
export function metaDoLayout(layout: string): LayoutMetadata {
  const meta = (LAYOUTS as Record<string, LayoutMetadata | undefined>)[layout];
  if (!meta) throw new Error(`Unknown layout: ${layout}`);
  return meta;
}
