import { AppError } from "../../common/errors.js";
import { sedeDelPersonal } from "../../common/sede.js";
import { env } from "../../config/env.js";
import { prisma } from "../../lib/prisma.js";
import { fechaADate } from "../../lib/time.js";
import { liberarPendientesVencidas } from "../citas/citas.vencimiento.js";
import {
  cargarServicioParaCitas,
  franjasConEstado,
  publicService,
  validarRango,
} from "../public/public.service.js";
import type { ListaEsperaQuery, UnirseInput } from "./lista-espera.dto.js";

// LISTA DE ESPERA.
//
// ¿Para qué? Cuando un día se llena, la persona normalmente se rinde y esa gente se pierde. Y si
// después alguien cancela, la hora queda vacía aunque haya quien la quería. La lista junta las dos
// puntas: la persona se anota para ESE día; si se libera una hora, el personal la ve, le ofrece
// la hora y con un clic se convierte en cita.
//
// Aún no hay avisos automáticos (WhatsApp/SMS): el personal contacta a la persona por teléfono.
// Cuando existan notificaciones, solo hay que llamarlas desde aquí.

const esConflictoUnico = (e: unknown) =>
  typeof e === "object" && e !== null && "code" in e && e.code === "P2002";

const dia = (d: Date) => d.toISOString().slice(0, 10);

export const listaEsperaService = {
  // PÚBLICO. Reglas, en orden:
  //  1) Solo para un día que sí se puede reservar (rango y servicio válidos).
  //  2) Solo si el día está COMPLETO: si hay horas libres, que reserve (la lista no es un atajo).
  //  3) Tope de personas por servicio y día (frena que alguien llene la lista de datos falsos).
  //  4) Una persona (CI) no puede anotarse dos veces el mismo día (índice único parcial en la BD).
  async unirse(input: UnirseInput, ahora = new Date()) {
    await liberarPendientesVencidas(ahora);
    const servicio = await cargarServicioParaCitas(input.servicioId);
    validarRango(input.fecha, servicio.sede.zonaHoraria, ahora);

    const { franjas, cerrado, minimoMs } = await franjasConEstado(servicio, input.fecha, ahora);
    if (cerrado) throw AppError.badRequest(`${cerrado}. Elige otro día.`);
    // Si todas las franjas ya pasaron (ej. hoy a las 18:00), nada se podrá liberar: no tiene sentido.
    if (!franjas.some((f) => new Date(f.inicio).getTime() >= minimoMs)) {
      throw AppError.badRequest("Ya no quedan horarios por atender ese día. Elige otro día.");
    }
    if (franjas.some((f) => f.libre)) {
      throw AppError.conflict("Ese día aún tiene horarios libres: reserva uno directamente.");
    }

    const fecha = fechaADate(input.fecha);
    const enEspera = await prisma.listaEspera.count({
      where: { servicioId: servicio.id, fecha, estado: "ESPERANDO" },
    });
    if (enEspera >= env.LISTA_ESPERA_MAX_POR_DIA) {
      throw AppError.conflict("La lista de espera de ese día está llena. Prueba con otro día.");
    }

    try {
      const e = await prisma.listaEspera.create({
        data: {
          sedeId: servicio.sedeId,
          servicioId: servicio.id,
          fecha,
          documento: input.documento,
          nombres: input.nombres,
          apellidos: input.apellidos,
          telefono: input.telefono,
          estudianteNombre: input.estudianteNombre,
          estudianteCurso: input.estudianteCurso,
          motivo: input.motivo,
        },
      });
      // Su lugar en la fila (1 = el primero en recibir una hora que se libere)
      const posicion = await prisma.listaEspera.count({
        where: {
          servicioId: servicio.id,
          fecha,
          estado: "ESPERANDO",
          creadoEn: { lte: e.creadoEn },
        },
      });
      return { posicion, fecha: input.fecha, servicio: { nombre: servicio.nombre } };
    } catch (err) {
      if (esConflictoUnico(err)) {
        throw AppError.conflict("Ya estás en la lista de espera de ese día.");
      }
      throw err;
    }
  },

  // PERSONAL: la lista de su sede, con cuántas horas libres hay hoy para cada día pedido
  // (si hay >0, ya se puede ofrecer una hora).
  async list(query: ListaEsperaQuery, actorId: string, ahora = new Date()) {
    await liberarPendientesVencidas(ahora);
    const { sedeId } = await sedeDelPersonal(actorId);

    const items = await prisma.listaEspera.findMany({
      where: {
        sedeId,
        estado: query.estado,
        ...(query.servicioId && { servicioId: query.servicioId }),
        ...(query.fecha && { fecha: fechaADate(query.fecha) }),
      },
      orderBy: [{ fecha: "asc" }, { creadoEn: "asc" }],
      take: 300,
      include: { servicio: { select: { id: true, nombre: true } } },
    });

    // Una consulta de horas libres por cada (servicio, día) distinto, no por persona.
    const libresPor = new Map<string, number>();
    if (query.estado === "ESPERANDO") {
      for (const clave of new Set(items.map((i) => `${i.servicioId}|${dia(i.fecha)}`))) {
        const [servicioId, fecha] = clave.split("|") as [string, string];
        try {
          const servicio = await cargarServicioParaCitas(servicioId, sedeId);
          const { franjas } = await franjasConEstado(servicio, fecha, ahora);
          libresPor.set(clave, franjas.filter((f) => f.libre).length);
        } catch {
          libresPor.set(clave, 0); // servicio desactivado, etc.
        }
      }
    }

    return items.map((i) => ({
      id: i.id,
      estado: i.estado,
      fecha: dia(i.fecha),
      servicio: i.servicio,
      nombres: i.nombres,
      apellidos: i.apellidos,
      documento: i.documento,
      telefono: i.telefono,
      estudianteNombre: i.estudianteNombre,
      estudianteCurso: i.estudianteCurso,
      motivo: i.motivo,
      creadoEn: i.creadoEn.toISOString(),
      horariosLibres: libresPor.get(`${i.servicioId}|${dia(i.fecha)}`) ?? 0,
    }));
  },

  // PERSONAL: darle una hora → se crea la cita (confirmada) con los datos que ya dejó.
  //
  // Orden pensado para que dos operadores no la asignen a la vez ni quede a medias:
  //  1) "Reclamar": pasa de ESPERANDO a ASIGNADA con un UPDATE condicional. Solo uno gana.
  //  2) Crear la cita con las MISMAS reglas que cualquier reserva (hora válida y libre...).
  //  3) Si la cita falla (ej. la hora se ocupó), se DEVUELVE a ESPERANDO: no se pierde a nadie.
  async asignar(id: string, inicio: string, actorId: string, ahora = new Date()) {
    const { sedeId } = await sedeDelPersonal(actorId);
    const e = await prisma.listaEspera.findFirst({ where: { id, sedeId } });
    if (!e) throw AppError.notFound("Registro no encontrado");
    if (e.estado !== "ESPERANDO") {
      throw AppError.conflict("Esta persona ya fue atendida o descartada de la lista.");
    }

    const { count } = await prisma.listaEspera.updateMany({
      where: { id, estado: "ESPERANDO" },
      data: { estado: "ASIGNADA", resueltaPorId: actorId, resueltaEn: ahora },
    });
    if (count === 0) throw AppError.conflict("Otro operador acaba de atender a esta persona.");

    try {
      const r = await publicService.crear(
        {
          servicioId: e.servicioId,
          inicio,
          nombres: e.nombres,
          apellidos: e.apellidos,
          documento: e.documento,
          telefono: e.telefono,
          estudianteNombre: e.estudianteNombre,
          estudianteCurso: e.estudianteCurso,
          motivo: e.motivo,
        },
        ahora,
        { sedeId, actorId },
      );
      const cita = await prisma.cita.findUnique({
        where: { codigoPublico: r.cita.codigo },
        select: { id: true },
      });
      await prisma.listaEspera.update({ where: { id }, data: { citaId: cita?.id ?? null } });
      return r; // { token, cita }: el personal se los entrega a la persona
    } catch (err) {
      await prisma.listaEspera.updateMany({
        where: { id, estado: "ASIGNADA", citaId: null },
        data: { estado: "ESPERANDO", resueltaPorId: null, resueltaEn: null },
      });
      throw err;
    }
  },

  // PERSONAL: sacarla de la lista (no contestó, ya no la necesita...).
  async descartar(id: string, actorId: string, ahora = new Date()) {
    const { sedeId } = await sedeDelPersonal(actorId);
    const { count } = await prisma.listaEspera.updateMany({
      where: { id, sedeId, estado: "ESPERANDO" },
      data: { estado: "CANCELADA", resueltaPorId: actorId, resueltaEn: ahora },
    });
    if (count === 0) throw AppError.conflict("Este registro ya no está en espera.");
    return { id, estado: "CANCELADA" as const };
  },
};
