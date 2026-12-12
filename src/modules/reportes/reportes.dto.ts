import { z } from "zod";
import { fechaSchema } from "../citas/citas.dto.js";

// Máximo de días por consulta: protege a la base de datos de pedidos gigantes.
export const MAX_DIAS_REPORTE = 92;

const diasEntre = (desde: string, hasta: string) =>
  (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000 + 1;

// `desde` y `hasta` son opcionales: sin ellos el service usa «los últimos 30 días» (necesita la
// zona horaria de la sede para saber qué día es hoy, y eso no se sabe aquí).
export const reporteQuerySchema = z
  .object({
    desde: fechaSchema.optional(),
    hasta: fechaSchema.optional(),
    servicioId: z.uuid().optional(),
  })
  .refine((q) => !q.desde || !q.hasta || q.hasta >= q.desde, {
    message: "«hasta» no puede ser anterior a «desde»",
    path: ["hasta"],
  })
  .refine((q) => !q.desde || !q.hasta || diasEntre(q.desde, q.hasta) <= MAX_DIAS_REPORTE, {
    message: `El rango máximo es de ${MAX_DIAS_REPORTE} días`,
    path: ["hasta"],
  });

export type ReporteQuery = z.infer<typeof reporteQuerySchema>;
