/**
 * Exporta un Excel por dashboard (datos/plantillas/<slug>.xlsx) con la estructura exacta que
 * espera el conector para actualizarlo:
 *   - Hoja "datos": mes (AAAA-MM) | segmento | una columna por medida.
 *   - Hoja "diccionario": qué significa cada columna (es/en), formato y cómo se agrega.
 *
 * Sirve como plantilla: se reemplazan o agregan filas y se pide a Claude
 * "actualiza el dashboard <slug> con datos/plantillas/<slug>.xlsx".
 *
 * Uso: npm run demo:excel
 */
import { mkdir, readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import writeXlsxFile from "write-excel-file/node";
import { CatalogSchema, extractSpec, hasTemplateSpec, measureDictionary, specToTable } from "@dashboards/core";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const outDir = join(root, "datos/plantillas");
await mkdir(outDir, { recursive: true });

const catalog = CatalogSchema.parse(JSON.parse(await readFile(join(root, "content/catalog.json"), "utf8")));
const bold = (value: string) => ({ value, fontWeight: "bold" as const });
let count = 0;
for (const d of catalog.dashboards) {
  const html = await readFile(join(root, "content/dashboards", `${d.slug}.html`), "utf8");
  if (!hasTemplateSpec(html)) {
    console.warn(`⚠ ${d.slug}: no usa la plantilla de datos; se omite.`);
    continue;
  }
  const spec = extractSpec(html);
  const table = specToTable(spec);
  const dict = measureDictionary(spec);
  await writeXlsxFile(
    [
      {
        sheet: "datos",
        stickyRowsCount: 1,
        columns: table.header.map((h, i) => ({ width: i === 1 ? 24 : Math.max(12, h.length + 4) })),
        data: [table.header.map(bold), ...table.rows.map((r) => r.map((v) => ({ value: v })))]
      },
      {
        sheet: "diccionario",
        columns: [{ width: 16 }, { width: 34 }, { width: 34 }, { width: 10 }, { width: 34 }],
        data: [
          ["columna", "significado (es)", "meaning (en)", "formato", "cómo se agrega"].map(bold),
          ...dict.map((r) => [r.column, r.es, r.en, r.format, r.agg].map((v) => ({ value: v }))),
          [],
          [{ value: `Dashboard: ${d.title} (${d.slug}) — cliente ${d.client}. Datos ficticios de demostración.` }],
          [{ value: "Reglas: una fila por mes y segmento; mes en formato AAAA-MM; valores numéricos sin texto; no cambies los nombres de las columnas." }]
        ]
      }
    ]
  ).toFile(join(outDir, `${d.slug}.xlsx`));
  count++;
}
console.log(`✔ ${count} plantillas Excel en datos/plantillas/`);
