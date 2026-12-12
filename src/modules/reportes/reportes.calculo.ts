import { partesLocales, sumarDias } from "../../lib/time.js";

// CÁLCULO PURO de los reportes: recibe filas ya leídas de la BD y devuelve números.
//
// ¿Por qué separado del service? Porque aquí no hay base de datos ni HTTP: es una función que
// entra con datos y sale con resultados. Eso la hace fácil de probar (tests/reportes.test.ts) y
// de entender: toda la "matemática" del reporte vive en este archivo.
//
// Se calcula en JavaScript (y no con SQL) a propósito: es más fácil de leer y de ajustar a la
// zona horaria de la sede. Para un colegio o clínica (cientos de turnos al día, rango máximo de
// 92 días) sobra. Si algún cliente llegara a cientos de miles de filas: Nivel 2 = agregar en SQL.

export interface TurnoFila {
  servicioId: string;
  ventanillaId: string | null;
  estado: string;
  fecha: string; // "AAAA-MM-DD" (día operativo)
  creadoEn: Date;
  llamadoEn: Date | null;
  inicioAtencionEn: Date | null;
  finAtencionEn: Date | null;
}
export interface CitaFila {
  estado: string;
}
export interface FichaFila {
  estado: string;
}
export interface Nombres {
  servicios: Map<string, string>;
  ventanillas: Map<string, string>;
}

const MIN = 60_000;
const redondear = (n: number) => Math.round(n * 10) / 10;

/** Promedio en 1 decimal, o null si no hay datos (la pantalla muestra "—", no "0"). */
export function promedio(valores: number[]): number | null {
  if (valores.length === 0) return null;
  return redondear(valores.reduce((a, b) => a + b, 0) / valores.length);
}

/** Percentil por "rango más cercano". p90 = "el 90 % esperó este tiempo o menos". */
export function percentil(valores: number[], p: number): number | null {
  if (valores.length === 0) return null;
  const orden = [...valores].sort((a, b) => a - b);
  const idx = Math.min(orden.length - 1, Math.max(0, Math.ceil((p / 100) * orden.length) - 1));
  return redondear(orden[idx] as number);
}

/** Minutos entre dos instantes; null si falta alguno o el resultado no tiene sentido. */
export function minutosEntre(desde: Date | null, hasta: Date | null): number | null {
  if (!desde || !hasta) return null;
  const m = (hasta.getTime() - desde.getTime()) / MIN;
  return m >= 0 ? m : null;
}

// ESPERA = desde que el turno nace (llegó / hizo check-in) hasta que lo llaman.
export const esperaDe = (t: TurnoFila) => minutosEntre(t.creadoEn, t.llamadoEn);
// ATENCIÓN = desde que empieza hasta que termina. Los turnos que se cerraron solos (cierre del
// día) no tienen hora de fin: se ignoran para no inventar tiempos.
export const atencionDe = (t: TurnoFila) => minutosEntre(t.inicioAtencionEn, t.finAtencionEn);

const numeros = (xs: (number | null)[]) => xs.filter((x): x is number => x !== null);
const contar = (xs: { estado: string }[], estado: string) =>
  xs.filter((x) => x.estado === estado).length;

function resumenTurnos(turnos: TurnoFila[]) {
  const esperas = numeros(turnos.map(esperaDe));
  return {
    total: turnos.length,
    finalizados: contar(turnos, "FINALIZADO"),
    noSePresento: contar(turnos, "NO_SE_PRESENTO"),
    cancelados: contar(turnos, "CANCELADO"),
    esperaPromedioMin: promedio(esperas),
    esperaP90Min: percentil(esperas, 90),
    atencionPromedioMin: promedio(numeros(turnos.map(atencionDe))),
  };
}

/** Todas las fechas del rango, una por día (los días sin movimiento salen con 0, no se omiten). */
export function diasDelRango(desde: string, hasta: string): string[] {
  const out: string[] = [];
  for (let f = desde; f <= hasta; f = sumarDias(f, 1)) out.push(f);
  return out;
}

export function calcularReporte(input: {
  desde: string;
  hasta: string;
  tz: string;
  turnos: TurnoFila[];
  citas: CitaFila[];
  fichas: FichaFila[];
  nombres: Nombres;
}) {
  const { desde, hasta, tz, turnos, citas, fichas, nombres } = input;

  // Tasa de ausencia de citas: de las que YA se resolvieron (vino o no vino), ¿cuántas no vinieron?
  // Las pendientes, canceladas o rechazadas no cuentan: la persona avisó o aún no es el día.
  const atendidas = contar(citas, "ATENDIDA");
  const noAsistio = contar(citas, "NO_ASISTIO");
  const resueltas = atendidas + noAsistio;

  // Por día
  const porDiaMap = new Map(
    diasDelRango(desde, hasta).map((f) => [f, { turnos: 0, finalizados: 0, noSePresento: 0 }]),
  );
  for (const t of turnos) {
    const d = porDiaMap.get(t.fecha);
    if (!d) continue;
    d.turnos++;
    if (t.estado === "FINALIZADO") d.finalizados++;
    if (t.estado === "NO_SE_PRESENTO") d.noSePresento++;
  }

  // Por hora del día (HORAS PICO): a qué hora LOCAL llega la gente
  const porHora = Array.from({ length: 24 }, (_, hora) => ({ hora, turnos: 0 }));
  for (const t of turnos) {
    const hora = Math.floor(partesLocales(t.creadoEn, tz).min / 60);
    (porHora[hora] as { turnos: number }).turnos++;
  }

  // Por servicio y por ventanilla
  const agrupar = <K extends string>(clave: (t: TurnoFila) => K | null) => {
    const grupos = new Map<K, TurnoFila[]>();
    for (const t of turnos) {
      const k = clave(t);
      if (k === null) continue;
      grupos.set(k, [...(grupos.get(k) ?? []), t]);
    }
    return grupos;
  };

  const porServicio = [...agrupar((t) => t.servicioId)]
    .map(([id, ts]) => ({
      servicioId: id,
      nombre: nombres.servicios.get(id) ?? "(eliminado)",
      ...resumenTurnos(ts),
    }))
    .sort((a, b) => b.total - a.total);

  const porVentanilla = [...agrupar((t) => t.ventanillaId)]
    .map(([id, ts]) => {
      const r = resumenTurnos(ts);
      return {
        ventanillaId: id,
        nombre: nombres.ventanillas.get(id) ?? "(eliminada)",
        atendidos: r.finalizados,
        atencionPromedioMin: r.atencionPromedioMin,
      };
    })
    .sort((a, b) => b.atendidos - a.atendidos);

  return {
    rango: { desde, hasta },
    turnos: resumenTurnos(turnos),
    citas: {
      total: citas.length,
      atendidas,
      noAsistio,
      canceladas: contar(citas, "CANCELADA"),
      rechazadas: contar(citas, "RECHAZADA"),
      tasaAusenciaPct: resueltas === 0 ? null : redondear((noAsistio / resueltas) * 100),
    },
    fichas: {
      total: fichas.length,
      atendidas: contar(fichas, "ATENDIDA"),
      noAsistio: contar(fichas, "NO_ASISTIO"),
    },
    porDia: [...porDiaMap].map(([fecha, v]) => ({ fecha, ...v })),
    porHora,
    porServicio,
    porVentanilla,
  };
}

export type Reporte = ReturnType<typeof calcularReporte>;
