// CSV para abrir en Excel / Google Sheets.
//
// Dos detalles que parecen menores y no lo son:
//  1) BOM (U+FEFF) al inicio: sin él, Excel lee el archivo como Windows-1252 y las tildes y la ñ
//     salen rotas («AtenciÃ³n»).
//  2) Inyección de fórmulas: si una celda de texto empieza con = + - @, Excel la EJECUTA como
//     fórmula. Alguien podría escribir un nombre como «=HYPERLINK(...)» y atacar a quien abra el
//     reporte. Se neutraliza anteponiendo una comilla simple.

export type Celda = string | number | null | undefined;

export function escaparCelda(valor: Celda): string {
  if (valor === null || valor === undefined) return "";
  let texto = String(valor);
  if (typeof valor === "string" && /^[=+\-@\t\r]/.test(texto)) texto = `'${texto}`;
  return /[",\n\r;]/.test(texto) ? `"${texto.replace(/"/g, '""')}"` : texto;
}

/** Filas → texto CSV (separador coma, saltos de línea \r\n como pide el estándar). */
export function aCsv(encabezados: string[], filas: Celda[][]): string {
  const lineas = [encabezados, ...filas].map((fila) => fila.map(escaparCelda).join(","));
  return `\uFEFF${lineas.join("\r\n")}\r\n`;
}
