import { logger } from "../lib/logger.js";
import { prisma } from "../lib/prisma.js";
import { fechaADate, hoyLocal, limitesDelDia } from "../lib/time.js";

// CIERRE DEL DÍA: cierra lo que quedó "abierto" en días anteriores.
//
// ¿Para qué? Si un turno quedó ESPERANDO ayer, hoy sigue "vivo" para siempre: ensucia la cola,
// y los reportes (tiempos de espera, ausencias, atendidos por día) quedarían mentirosos.
//
// Reglas (todo en la zona horaria de CADA sede: "ayer" no es lo mismo en todos lados):
//   Turno ESPERANDO   de un día pasado → CANCELADO       (nunca lo llamaron)
//   Turno LLAMADO     de un día pasado → NO_SE_PRESENTO  (lo llamaron y no apareció)
//   Turno ATENDIENDO  de un día pasado → FINALIZADO      (se olvidaron de cerrarlo; sin hora de
//                                                         fin, y los reportes lo ignoran)
//   Cita/ficha EN_COLA cuyo turno no se atendió → NO_ASISTIO; si se atendió → ATENDIDA
//   Cita CONFIRMADA   de un día pasado → NO_ASISTIO      (nunca hizo check-in)
//   Ficha ACTIVA      de un día pasado → NO_ASISTIO
//   Lista de espera ESPERANDO de un día pasado → VENCIDA (ya no sirve esa fecha)
//
// IDEMPOTENTE: solo toca filas de días ANTERIORES a hoy y que siguen abiertas; correrla dos
// veces seguidas no cambia nada la segunda vez.
//
// Orden importante: primero se cierran las citas/fichas (mirando el estado del turno), y recién
// después los turnos. Si fuera al revés, ya no sabríamos cómo terminó cada turno.

export async function cierreDelDia(ahora = new Date()) {
  const sedes = await prisma.sede.findMany({
    where: { activa: true },
    select: { id: true, zonaHoraria: true },
  });

  const total = { citas: 0, fichas: 0, turnos: 0, listaEspera: 0 };

  for (const sede of sedes) {
    const hoy = hoyLocal(sede.zonaHoraria, ahora);
    const hoyFecha = fechaADate(hoy); // columnas @db.Date
    const inicioDeHoy = limitesDelDia(hoy, sede.zonaHoraria).desde; // instante UTC

    const turnoViejo = (estados: ("ESPERANDO" | "LLAMADO" | "ATENDIENDO")[]) => ({
      is: { sedeId: sede.id, fecha: { lt: hoyFecha }, estado: { in: estados } },
    });

    await prisma.$transaction(async (tx) => {
      // 1) Citas y fichas que hicieron check-in, según cómo terminó su turno
      const citasNoAtendidas = await tx.cita.updateMany({
        where: { estado: "EN_COLA", turno: turnoViejo(["ESPERANDO", "LLAMADO"]) },
        data: { estado: "NO_ASISTIO" },
      });
      const fichasNoAtendidas = await tx.ficha.updateMany({
        where: { estado: "EN_COLA", turno: turnoViejo(["ESPERANDO", "LLAMADO"]) },
        data: { estado: "NO_ASISTIO" },
      });
      await tx.cita.updateMany({
        where: { estado: "EN_COLA", turno: turnoViejo(["ATENDIENDO"]) },
        data: { estado: "ATENDIDA" },
      });
      await tx.ficha.updateMany({
        where: { estado: "EN_COLA", turno: turnoViejo(["ATENDIENDO"]) },
        data: { estado: "ATENDIDA" },
      });

      // 2) Citas y fichas que nunca hicieron check-in
      const citasAusentes = await tx.cita.updateMany({
        where: { sedeId: sede.id, estado: "CONFIRMADA", inicio: { lt: inicioDeHoy } },
        data: { estado: "NO_ASISTIO" },
      });
      const fichasAusentes = await tx.ficha.updateMany({
        where: { sedeId: sede.id, estado: "ACTIVA", fecha: { lt: hoyFecha } },
        data: { estado: "NO_ASISTIO" },
      });

      // 3) Los turnos viejos
      const base = { sedeId: sede.id, fecha: { lt: hoyFecha } };
      const a = await tx.turno.updateMany({
        where: { ...base, estado: "ESPERANDO" },
        data: { estado: "CANCELADO" },
      });
      const b = await tx.turno.updateMany({
        where: { ...base, estado: "LLAMADO" },
        data: { estado: "NO_SE_PRESENTO" },
      });
      const c = await tx.turno.updateMany({
        where: { ...base, estado: "ATENDIENDO" },
        data: { estado: "FINALIZADO" },
      });

      const espera = await tx.listaEspera.updateMany({
        where: { sedeId: sede.id, estado: "ESPERANDO", fecha: { lt: hoyFecha } },
        data: { estado: "VENCIDA", resueltaEn: ahora },
      });

      total.listaEspera += espera.count;
      total.citas += citasNoAtendidas.count + citasAusentes.count;
      total.fichas += fichasNoAtendidas.count + fichasAusentes.count;
      total.turnos += a.count + b.count + c.count;
    });
  }

  if (total.citas || total.fichas || total.turnos || total.listaEspera) {
    logger.info(total, "Cierre del día: registros cerrados");
  }
  return total;
}
