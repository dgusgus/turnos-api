import type { Request, Response } from "express";
import { z } from "zod";
import { AppError } from "../../common/errors.js";
import { prisma } from "../../lib/prisma.js";
import { fechaADate, hoyLocal } from "../../lib/time.js";
import { codigoTurno, ESTADOS_ACTIVOS, ORDEN_DE_ATENCION } from "../turnos/turnos.estados.js";
import { resolverSede } from "./pantalla.js";

// SEGUIR MI TURNO desde el celular. Sin login: el código del turno ("A-007") ya es público
// (está en la TV de la sala), así que basta con él. Solo se devuelve lo que la TV ya muestra más
// la posición en la fila: NUNCA nombres, estudiantes ni CI.

// "a7", "A 007", "a-007" → "A-007". Cualquier otra cosa (una cita "R-K7M2Q", una ficha) se rechaza.
export const codigoTurnoSchema = z
  .string()
  .trim()
  .transform((v) => v.replace(/[\s-]/g, "").toUpperCase())
  .pipe(z.string().regex(/^[A-Z]{1,2}\d{1,4}$/, "Escribe el código de tu turno, por ejemplo A-007"))
  .transform((s) => {
    const [, prefijo = "", numero = "0"] = /^([A-Z]{1,2})(\d+)$/.exec(s) ?? [];
    return codigoTurno(prefijo, Number(numero));
  });

const querySchema = z.object({ sedeId: z.uuid().optional() });

/** Cuántos turnos finalizados se usan para calcular cuánto tarda cada atención. */
const MUESTRA_PROMEDIO = 30;

export async function armarSeguimiento(codigoCrudo: string, sedeId?: string) {
  const codigo = codigoTurnoSchema.parse(codigoCrudo);
  const sede = await resolverSede(sedeId);
  const fecha = fechaADate(hoyLocal(sede.zonaHoraria));

  const turno = await prisma.turno.findFirst({
    where: { sedeId: sede.id, fecha, codigo },
    select: {
      id: true,
      codigo: true,
      estado: true,
      servicioId: true,
      llamadoEn: true,
      servicio: { select: { nombre: true, duracionMin: true } },
      ventanilla: { select: { nombre: true } },
    },
  });
  if (!turno) {
    throw AppError.notFound("No encontramos ese turno hoy. Revisa el código de tu ticket.");
  }

  // Los turnos "vivos" del MISMO servicio, en el orden en que se llamarán.
  const [activos, finalizados, ventanillas] = await Promise.all([
    prisma.turno.findMany({
      where: {
        sedeId: sede.id,
        fecha,
        servicioId: turno.servicioId,
        estado: { in: ESTADOS_ACTIVOS },
      },
      orderBy: [...ORDEN_DE_ATENCION],
      select: { id: true, codigo: true, estado: true, ventanilla: { select: { nombre: true } } },
    }),
    prisma.turno.findMany({
      where: {
        sedeId: sede.id,
        fecha,
        servicioId: turno.servicioId,
        estado: "FINALIZADO",
        inicioAtencionEn: { not: null },
        finAtencionEn: { not: null },
      },
      orderBy: { finAtencionEn: "desc" },
      take: MUESTRA_PROMEDIO,
      select: { inicioAtencionEn: true, finAtencionEn: true },
    }),
    prisma.ventanilla.count({
      where: {
        sedeId: sede.id,
        activa: true,
        servicios: { some: { servicioId: turno.servicioId } },
      },
    }),
  ]);

  type Activo = (typeof activos)[number];
  const esperando = activos.filter((t: Activo) => t.estado === "ESPERANDO");
  const posicion = esperando.findIndex((t: Activo) => t.id === turno.id);
  const delante = turno.estado === "ESPERANDO" && posicion >= 0 ? posicion : null;

  // Tiempo promedio de atención: el real de hoy; si todavía no hay datos, el del servicio.
  const duraciones = finalizados.map(
    (t: { inicioAtencionEn: Date | null; finAtencionEn: Date | null }) =>
      ((t.finAtencionEn as Date).getTime() - (t.inicioAtencionEn as Date).getTime()) / 60_000,
  );
  const promedioMin = duraciones.length
    ? duraciones.reduce((a: number, b: number) => a + b, 0) / duraciones.length
    : turno.servicio.duracionMin;

  // Estimación simple: las personas que van delante se reparten entre las ventanillas que atienden
  // este servicio. Es una referencia, no una promesa: se muestra como "aproximado".
  const esperaMin =
    delante !== null && delante > 0
      ? Math.max(1, Math.round((delante / Math.max(1, ventanillas)) * promedioMin))
      : null;

  return {
    codigo: turno.codigo,
    estado: turno.estado,
    servicio: turno.servicio.nombre,
    // A dónde ir (solo cuando ya lo llamaron o lo están atendiendo).
    ventanilla:
      turno.estado === "LLAMADO" || turno.estado === "ATENDIENDO"
        ? (turno.ventanilla?.nombre ?? null)
        : null,
    delante, // personas esperando antes que tú (null si ya no estás esperando)
    esperaMin,
    // Lo que se está atendiendo ahora en este servicio (como en la TV): da idea de cuánto falta.
    enAtencion: activos
      .filter((t: Activo) => t.estado === "LLAMADO" || t.estado === "ATENDIENDO")
      .map((t: Activo) => ({ codigo: t.codigo, ventanilla: t.ventanilla?.nombre ?? null })),
    llamadoEn: turno.llamadoEn ? turno.llamadoEn.toISOString() : null,
  };
}

export async function seguimientoTurno(req: Request, res: Response) {
  const { sedeId } = querySchema.parse(req.query);
  res.json({ data: await armarSeguimiento(String(req.params.codigo ?? ""), sedeId) });
}
