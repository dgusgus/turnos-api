import { z } from "zod";
import { fechaSchema } from "../citas/citas.dto.js";
import { crearCitaSchema } from "../public/public.dto.js";

// Anotarse: los mismos datos que una cita, pero en vez de una HORA se pide el DÍA que quería.
// (Se reutiliza crearCitaSchema: así cada campo se valida y normaliza igual que al reservar.)
export const unirseSchema = crearCitaSchema.omit({ inicio: true }).extend({
  fecha: fechaSchema,
});

// El personal le ofrece una hora libre (la misma `inicio` que devuelve /public/disponibilidad).
export const asignarSchema = z.object({
  inicio: z.iso.datetime("Hora de inicio inválida"),
});

export const listaEsperaQuerySchema = z.object({
  estado: z.enum(["ESPERANDO", "ASIGNADA", "CANCELADA", "VENCIDA"]).default("ESPERANDO"),
  servicioId: z.uuid().optional(),
  fecha: fechaSchema.optional(),
});

export type UnirseInput = z.infer<typeof unirseSchema>;
export type ListaEsperaQuery = z.infer<typeof listaEsperaQuerySchema>;
