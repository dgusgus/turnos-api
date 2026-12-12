import { describe, expect, it } from "vitest";
import { reprogramarSchema } from "../src/modules/public/public.dto.js";
import {
  asignarSchema,
  listaEsperaQuerySchema,
  unirseSchema,
} from "../src/modules/lista-espera/lista-espera.dto.js";

const UUID = "3f2b8c1e-5d4a-4e6f-9a7b-1c2d3e4f5a6b";
const valido = {
  servicioId: UUID,
  fecha: "2030-01-08",
  nombres: "Juan Carlos",
  apellidos: "Mamani Quispe",
  documento: "1234567 1a",
  telefono: "+591 7123 4567",
  estudianteNombre: "Ana Mamani",
  estudianteCurso: "3ro A",
  motivo: "Consulta de notas",
};

describe("anotarse en la lista de espera", () => {
  it("acepta los datos de una cita pero con DÍA en vez de hora, y normaliza", () => {
    const r = unirseSchema.parse(valido);
    expect(r.documento).toBe("12345671A"); // sin espacios y en mayúsculas
    expect(r.telefono).toBe("+59171234567");
    expect(r.fecha).toBe("2030-01-08");
  });

  it("rechaza una fecha mal escrita", () => {
    expect(unirseSchema.safeParse({ ...valido, fecha: "08/01/2030" }).success).toBe(false);
  });

  it("rechaza si falta un dato obligatorio", () => {
    const sinMotivo: Partial<typeof valido> = { ...valido };
    delete sinMotivo.motivo;
    expect(unirseSchema.safeParse(sinMotivo).success).toBe(false);
  });

  it("ignora un `inicio` que mande el cliente (aquí no se elige hora)", () => {
    const r = unirseSchema.parse({ ...valido, inicio: "2030-01-08T12:00:00.000Z" });
    expect("inicio" in r).toBe(false);
  });
});

describe("otros esquemas", () => {
  it("reprogramar y asignar exigen una hora ISO válida", () => {
    expect(reprogramarSchema.safeParse({ inicio: "2030-01-08T12:00:00.000Z" }).success).toBe(true);
    expect(reprogramarSchema.safeParse({ inicio: "mañana" }).success).toBe(false);
    expect(asignarSchema.safeParse({}).success).toBe(false);
  });

  it("la lista del personal muestra por defecto solo a quienes siguen ESPERANDO", () => {
    expect(listaEsperaQuerySchema.parse({}).estado).toBe("ESPERANDO");
    expect(listaEsperaQuerySchema.safeParse({ estado: "OTRO" }).success).toBe(false);
  });
});
