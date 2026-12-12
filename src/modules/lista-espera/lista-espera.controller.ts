import type { Request, Response } from "express";
import { AppError } from "../../common/errors.js";
import { idParamSchema } from "../../common/schemas.js";
import { asignarSchema, listaEsperaQuerySchema, unirseSchema } from "./lista-espera.dto.js";
import { listaEsperaService } from "./lista-espera.service.js";

const actorId = (req: Request) => {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth.sub;
};

// Pública (sin sesión): anotarse cuando el día está completo
export const listaEsperaPublicController = {
  async unirse(req: Request, res: Response) {
    const input = unirseSchema.parse(req.body);
    res.status(201).json({ data: await listaEsperaService.unirse(input) });
  },
};

// Personal
export const listaEsperaController = {
  async list(req: Request, res: Response) {
    const query = listaEsperaQuerySchema.parse(req.query);
    res.json({ data: await listaEsperaService.list(query, actorId(req)) });
  },

  async asignar(req: Request, res: Response) {
    const { id } = idParamSchema.parse(req.params);
    const { inicio } = asignarSchema.parse(req.body);
    res.status(201).json({ data: await listaEsperaService.asignar(id, inicio, actorId(req)) });
  },

  async descartar(req: Request, res: Response) {
    const { id } = idParamSchema.parse(req.params);
    res.json({ data: await listaEsperaService.descartar(id, actorId(req)) });
  },
};
