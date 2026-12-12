import { AppError } from "../../common/errors.js";
import { sedeDelPersonal } from "../../common/sede.js";
import { prisma } from "../../lib/prisma.js";
import { fechaADate, hoyLocal, limitesDelDia, partesLocales, sumarDias } from "../../lib/time.js";
import { aCsv } from "./csv.js";
import { calcularReporte, esperaDe, atencionDe } from "./reportes.calculo.js";
import { MAX_DIAS_REPORTE, type ReporteQuery } from "./reportes.dto.js";

// Tope de filas del CSV: evita que un pedido enorme agote la memoria del servidor.
const MAX_FILAS_CSV = 50_000;

const dia = (d: Date) => d.toISOString().slice(0, 10);

// Resuelve el rango (por defecto: los últimos 30 días, contando hoy) y lo "encierra" en la sede
// del usuario. Igual que en todos los módulos: el sedeId sale de la sesión, nunca del cliente.
async function contexto(query: ReporteQuery, actorId: string) {
  const { sedeId, tz } = await sedeDelPersonal(actorId);
  const hasta = query.hasta ?? hoyLocal(tz);
  const desde = query.desde ?? sumarDias(hasta, -29);

  // Si solo mandaron uno de los dos, el schema no pudo comparar: se valida aquí.
  if (hasta < desde) throw AppError.badRequest("«hasta» no puede ser anterior a «desde»");
  const dias =
    (Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000 + 1;
  if (dias > MAX_DIAS_REPORTE) {
    throw AppError.badRequest(`El rango máximo es de ${MAX_DIAS_REPORTE} días`);
  }

  const servicio = query.servicioId ? { servicioId: query.servicioId } : {};
  const fechas = { gte: fechaADate(desde), lte: fechaADate(hasta) }; // columnas @db.Date
  const instantes = { gte: limitesDelDia(desde, tz).desde, lt: limitesDelDia(hasta, tz).hasta };
  return { sedeId, tz, desde, hasta, servicio, fechas, instantes };
}

export const reportesService = {
  async resumen(query: ReporteQuery, actorId: string) {
    const c = await contexto(query, actorId);

    const [turnos, citas, fichas, servicios, ventanillas] = await Promise.all([
      prisma.turno.findMany({
        where: { sedeId: c.sedeId, fecha: c.fechas, ...c.servicio },
        select: {
          servicioId: true,
          ventanillaId: true,
          estado: true,
          fecha: true,
          creadoEn: true,
          llamadoEn: true,
          inicioAtencionEn: true,
          finAtencionEn: true,
        },
      }),
      prisma.cita.findMany({
        where: { sedeId: c.sedeId, inicio: c.instantes, ...c.servicio },
        select: { estado: true },
      }),
      prisma.ficha.findMany({
        where: { sedeId: c.sedeId, fecha: c.fechas, ...c.servicio },
        select: { estado: true },
      }),
      prisma.servicio.findMany({ where: { sedeId: c.sedeId }, select: { id: true, nombre: true } }),
      prisma.ventanilla.findMany({
        where: { sedeId: c.sedeId },
        select: { id: true, nombre: true },
      }),
    ]);

    return calcularReporte({
      desde: c.desde,
      hasta: c.hasta,
      tz: c.tz,
      turnos: turnos.map((t) => ({ ...t, fecha: dia(t.fecha) })),
      citas,
      fichas,
      nombres: {
        servicios: new Map(servicios.map((s) => [s.id, s.nombre])),
        ventanillas: new Map(ventanillas.map((v) => [v.id, v.nombre])),
      },
    });
  },

  // Detalle turno por turno, para analizar en Excel. A propósito NO incluye nombres ni CI de las
  // personas atendidas: un reporte de gestión no los necesita y así no circulan por correo.
  async turnosCsv(query: ReporteQuery, actorId: string) {
    const c = await contexto(query, actorId);

    const turnos = await prisma.turno.findMany({
      where: { sedeId: c.sedeId, fecha: c.fechas, ...c.servicio },
      orderBy: [{ fecha: "asc" }, { creadoEn: "asc" }],
      take: MAX_FILAS_CSV,
      select: {
        codigo: true,
        fecha: true,
        estado: true,
        prioridad: true,
        origen: true,
        creadoEn: true,
        llamadoEn: true,
        inicioAtencionEn: true,
        finAtencionEn: true,
        servicioId: true,
        ventanillaId: true,
        servicio: { select: { nombre: true } },
        ventanilla: { select: { nombre: true } },
        atendidoPor: { select: { nombre: true } },
      },
    });

    // "2026-12-09 14:05" en la hora de la sede (no en UTC)
    const local = (d: Date | null) => {
      if (!d) return "";
      const p = partesLocales(d, c.tz);
      const hh = String(Math.floor(p.min / 60)).padStart(2, "0");
      const mm = String(p.min % 60).padStart(2, "0");
      return `${p.fecha} ${hh}:${mm}`;
    };
    const min = (n: number | null) => (n === null ? "" : Math.round(n * 10) / 10);

    const csv = aCsv(
      [
        "Fecha",
        "Código",
        "Servicio",
        "Estado",
        "Prioridad",
        "Origen",
        "Ventanilla",
        "Atendido por",
        "Llegada",
        "Llamado",
        "Inicio atención",
        "Fin atención",
        "Espera (min)",
        "Atención (min)",
      ],
      turnos.map((t) => {
        const fila = { ...t, fecha: dia(t.fecha) };
        return [
          fila.fecha,
          t.codigo,
          t.servicio.nombre,
          t.estado,
          t.prioridad,
          t.origen,
          t.ventanilla?.nombre,
          t.atendidoPor?.nombre,
          local(t.creadoEn),
          local(t.llamadoEn),
          local(t.inicioAtencionEn),
          local(t.finAtencionEn),
          min(esperaDe(fila)),
          min(atencionDe(fila)),
        ];
      }),
    );
    return { csv, nombre: `turnos_${c.desde}_a_${c.hasta}.csv` };
  },
};
