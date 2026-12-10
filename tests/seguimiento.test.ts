/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from "vitest";

// Seguir mi turno desde el celular: posición, espera estimada y estados. BD falsa en memoria.

const db = vi.hoisted(() => {
  const state: any = { turnos: [] as any[], finalizados: [] as any[], ventanillas: 1 };
  const prisma: any = {
    sede: {
      findFirst: async () => ({ id: "sede-1", nombre: "Colegio", zonaHoraria: "America/La_Paz" }),
    },
    turno: {
      findFirst: async ({ where }: any) =>
        state.turnos.find((t: any) => t.codigo === where.codigo) ?? null,
      findMany: async ({ where }: any) =>
        where.estado === "FINALIZADO"
          ? state.finalizados
          : state.turnos.filter((t: any) => where.estado.in.includes(t.estado)),
    },
    ventanilla: { count: async () => state.ventanillas },
  };
  return { state, prisma };
});
vi.mock("../src/lib/prisma.js", () => ({ prisma: db.prisma }));

import { armarSeguimiento, codigoTurnoSchema } from "../src/modules/public/seguimiento.js";

const t = (codigo: string, estado: string, extra: any = {}) => ({
  id: codigo,
  codigo,
  estado,
  servicioId: "srv-1",
  llamadoEn: null,
  servicio: { nombre: "Caja", duracionMin: 10 },
  ventanilla: null,
  ...extra,
});
const min = (n: number) => new Date(n * 60_000);

describe("seguimiento de turno", () => {
  beforeEach(() => {
    db.state.ventanillas = 1;
    db.state.finalizados = [];
    db.state.turnos = [
      t("A-001", "ATENDIENDO", { ventanilla: { nombre: "Caja 1" } }),
      t("A-002", "ESPERANDO"),
      t("A-003", "ESPERANDO"),
      t("A-004", "ESPERANDO"),
      t("A-005", "NO_SE_PRESENTO"),
    ];
  });

  it("normaliza lo que escribe la gente y rechaza lo que no es un turno", () => {
    expect(codigoTurnoSchema.parse("a7")).toBe("A-007");
    expect(codigoTurnoSchema.parse(" a 007 ")).toBe("A-007");
    expect(() => codigoTurnoSchema.parse("R-K7M2Q")).toThrow(); // es una cita
    expect(() => codigoTurnoSchema.parse("hola")).toThrow();
  });

  it("esperando: cuenta quiénes van delante y estima la espera con el tiempo del servicio", async () => {
    const r = await armarSeguimiento("A-004");
    expect(r).toMatchObject({ estado: "ESPERANDO", delante: 2, esperaMin: 20, ventanilla: null });
    expect(r.enAtencion).toEqual([{ codigo: "A-001", ventanilla: "Caja 1" }]);
  });

  it("usa el promedio REAL de hoy y reparte entre las ventanillas", async () => {
    db.state.finalizados = [
      { inicioAtencionEn: min(0), finAtencionEn: min(4) },
      { inicioAtencionEn: min(10), finAtencionEn: min(16) },
    ]; // promedio 5 min
    db.state.ventanillas = 2;
    const r = await armarSeguimiento("A-004"); // 2 delante / 2 ventanillas × 5 min
    expect(r.esperaMin).toBe(5);
  });

  it("el siguiente no tiene espera estimada; el llamado dice a dónde ir", async () => {
    db.state.turnos[0] = t("A-001", "FINALIZADO");
    const siguiente = await armarSeguimiento("A-002");
    expect(siguiente).toMatchObject({ delante: 0, esperaMin: null });

    db.state.turnos[1] = t("A-002", "LLAMADO", {
      ventanilla: { nombre: "Caja 2" },
      llamadoEn: new Date(),
    });
    const llamado = await armarSeguimiento("A-002");
    expect(llamado).toMatchObject({ estado: "LLAMADO", ventanilla: "Caja 2", delante: null });
  });

  it("si no se presentó, lo dice (y no hay posición); un código inexistente → 404", async () => {
    expect(await armarSeguimiento("A-005")).toMatchObject({
      estado: "NO_SE_PRESENTO",
      delante: null,
    });
    await expect(armarSeguimiento("Z-999")).rejects.toMatchObject({ status: 404 });
  });
});
