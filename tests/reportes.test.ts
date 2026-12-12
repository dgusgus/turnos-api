import { describe, expect, it } from "vitest";
import { aCsv, escaparCelda } from "../src/modules/reportes/csv.js";
import {
  calcularReporte,
  diasDelRango,
  minutosEntre,
  percentil,
  promedio,
  type TurnoFila,
} from "../src/modules/reportes/reportes.calculo.js";
import { reporteQuerySchema } from "../src/modules/reportes/reportes.dto.js";

// Estos tests NO usan base de datos: el cálculo es una función pura (datos → números).

const TZ = "America/La_Paz"; // UTC-4: las 12:00Z son las 08:00 locales
const utc = (iso: string) => new Date(iso);

const turno = (p: Partial<TurnoFila> = {}): TurnoFila => ({
  servicioId: "s1",
  ventanillaId: "v1",
  estado: "FINALIZADO",
  fecha: "2030-01-07",
  creadoEn: utc("2030-01-07T12:00:00Z"), // 08:00 local
  llamadoEn: utc("2030-01-07T12:10:00Z"), // espera 10 min
  inicioAtencionEn: utc("2030-01-07T12:10:00Z"),
  finAtencionEn: utc("2030-01-07T12:16:00Z"), // atención 6 min
  ...p,
});

const nombres = {
  servicios: new Map([
    ["s1", "Secretaría"],
    ["s2", "Dirección"],
  ]),
  ventanillas: new Map([["v1", "Ventanilla 1"]]),
};

const reporte = (
  turnos: TurnoFila[],
  citas: { estado: string }[] = [],
  fichas: { estado: string }[] = [],
) =>
  calcularReporte({
    desde: "2030-01-06",
    hasta: "2030-01-08",
    tz: TZ,
    turnos,
    citas,
    fichas,
    nombres,
  });

describe("helpers numéricos", () => {
  it("promedio: null sin datos (la pantalla muestra «—», no 0)", () => {
    expect(promedio([])).toBeNull();
    expect(promedio([10, 20, 15])).toBe(15);
    expect(promedio([1, 2])).toBe(1.5);
  });

  it("percentil por rango más cercano", () => {
    const xs = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
    expect(percentil(xs, 90)).toBe(9);
    expect(percentil(xs, 50)).toBe(5);
    expect(percentil([7], 90)).toBe(7);
    expect(percentil([], 90)).toBeNull();
  });

  it("minutosEntre ignora datos faltantes o con orden imposible", () => {
    expect(minutosEntre(utc("2030-01-07T12:00:00Z"), utc("2030-01-07T12:05:30Z"))).toBe(5.5);
    expect(minutosEntre(null, utc("2030-01-07T12:00:00Z"))).toBeNull();
    expect(minutosEntre(utc("2030-01-07T13:00:00Z"), utc("2030-01-07T12:00:00Z"))).toBeNull();
  });

  it("diasDelRango incluye ambos extremos", () => {
    expect(diasDelRango("2030-01-30", "2030-02-02")).toEqual([
      "2030-01-30",
      "2030-01-31",
      "2030-02-01",
      "2030-02-02",
    ]);
  });
});

describe("calcularReporte", () => {
  it("sin datos: ceros y nulls, y todos los días del rango presentes", () => {
    const r = reporte([]);
    expect(r.turnos).toMatchObject({
      total: 0,
      esperaPromedioMin: null,
      atencionPromedioMin: null,
    });
    expect(r.porDia.map((d) => d.fecha)).toEqual(["2030-01-06", "2030-01-07", "2030-01-08"]);
    expect(r.porHora).toHaveLength(24);
    expect(r.citas.tasaAusenciaPct).toBeNull();
  });

  it("cuenta estados y calcula espera y atención", () => {
    const r = reporte([
      turno(),
      turno({
        llamadoEn: utc("2030-01-07T12:30:00Z"),
        inicioAtencionEn: null,
        finAtencionEn: null,
      }), // espera 30, sin atención
      turno({ estado: "NO_SE_PRESENTO", inicioAtencionEn: null, finAtencionEn: null }),
      turno({ estado: "CANCELADO", llamadoEn: null, inicioAtencionEn: null, finAtencionEn: null }),
    ]);
    expect(r.turnos.total).toBe(4);
    expect(r.turnos.finalizados).toBe(2);
    expect(r.turnos.noSePresento).toBe(1);
    expect(r.turnos.cancelados).toBe(1);
    // esperas: 10, 30, 10 (el cancelado nunca fue llamado y no cuenta) → 16.7
    expect(r.turnos.esperaPromedioMin).toBe(16.7);
    expect(r.turnos.esperaP90Min).toBe(30);
    // solo un turno tiene inicio y fin → 6
    expect(r.turnos.atencionPromedioMin).toBe(6);
  });

  it("agrupa por día, y los días sin turnos salen en 0", () => {
    const r = reporte([turno(), turno({ estado: "NO_SE_PRESENTO", fecha: "2030-01-08" })]);
    expect(r.porDia).toEqual([
      { fecha: "2030-01-06", turnos: 0, finalizados: 0, noSePresento: 0 },
      { fecha: "2030-01-07", turnos: 1, finalizados: 1, noSePresento: 0 },
      { fecha: "2030-01-08", turnos: 1, finalizados: 0, noSePresento: 1 },
    ]);
  });

  it("horas pico en la hora LOCAL de la sede, no en UTC", () => {
    const r = reporte([turno(), turno(), turno({ creadoEn: utc("2030-01-07T15:30:00Z") })]); // 08:00, 08:00, 11:30
    expect(r.porHora[8]?.turnos).toBe(2);
    expect(r.porHora[11]?.turnos).toBe(1);
    expect(r.porHora[12]?.turnos).toBe(0); // en UTC habrían caído en las 12
  });

  it("agrupa por servicio (ordenado por volumen) y por ventanilla", () => {
    const r = reporte([
      turno({
        servicioId: "s2",
        ventanillaId: null,
        estado: "ESPERANDO",
        llamadoEn: null,
        inicioAtencionEn: null,
        finAtencionEn: null,
      }),
      turno(),
      turno(),
    ]);
    expect(r.porServicio.map((s) => [s.nombre, s.total])).toEqual([
      ["Secretaría", 2],
      ["Dirección", 1],
    ]);
    expect(r.porVentanilla).toEqual([
      { ventanillaId: "v1", nombre: "Ventanilla 1", atendidos: 2, atencionPromedioMin: 6 },
    ]);
  });

  it("tasa de ausencia: solo cuentan las citas ya resueltas (atendida o no asistió)", () => {
    const citas = [
      { estado: "ATENDIDA" },
      { estado: "ATENDIDA" },
      { estado: "ATENDIDA" },
      { estado: "NO_ASISTIO" },
      { estado: "CANCELADA" },
      { estado: "RECHAZADA" },
      { estado: "PENDIENTE" },
    ];
    const r = reporte([], citas);
    expect(r.citas).toMatchObject({
      total: 7,
      atendidas: 3,
      noAsistio: 1,
      canceladas: 1,
      rechazadas: 1,
    });
    expect(r.citas.tasaAusenciaPct).toBe(25);
  });
});

describe("CSV", () => {
  it("escapa comas, comillas y saltos de línea", () => {
    expect(escaparCelda('Hola, "mundo"')).toBe('"Hola, ""mundo"""');
    expect(escaparCelda("a\nb")).toBe('"a\nb"');
    expect(escaparCelda(null)).toBe("");
    expect(escaparCelda(12.5)).toBe("12.5");
  });

  it("neutraliza fórmulas de Excel (=, +, -, @)", () => {
    expect(escaparCelda("=HYPERLINK(1)")).toBe("'=HYPERLINK(1)");
    expect(escaparCelda("@cmd")).toBe("'@cmd");
    expect(escaparCelda("+1")).toBe("'+1");
    // un número negativo real NO es texto: no se toca
    expect(escaparCelda(-3)).toBe("-3");
  });

  it("empieza con BOM (para las tildes en Excel) y usa \\r\\n", () => {
    const csv = aCsv(["Atención", "Estado"], [["A-001", "OK"]]);
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(csv).toBe("﻿Atención,Estado\r\nA-001,OK\r\n");
  });
});

describe("validación de la consulta", () => {
  it("acepta sin fechas (el service usa los últimos 30 días)", () => {
    expect(reporteQuerySchema.safeParse({}).success).toBe(true);
  });
  it("rechaza hasta < desde", () => {
    expect(reporteQuerySchema.safeParse({ desde: "2030-02-01", hasta: "2030-01-01" }).success).toBe(
      false,
    );
  });
  it("rechaza rangos de más de 92 días y acepta el límite exacto", () => {
    expect(reporteQuerySchema.safeParse({ desde: "2030-01-01", hasta: "2030-04-02" }).success).toBe(
      true,
    ); // 92 días
    expect(reporteQuerySchema.safeParse({ desde: "2030-01-01", hasta: "2030-04-03" }).success).toBe(
      false,
    ); // 93
  });
  it("rechaza fechas mal formadas y servicioId que no es UUID", () => {
    expect(reporteQuerySchema.safeParse({ desde: "01/01/2030" }).success).toBe(false);
    expect(reporteQuerySchema.safeParse({ servicioId: "abc" }).success).toBe(false);
  });
});
