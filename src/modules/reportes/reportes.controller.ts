import type { Request, Response } from "express";
import { AppError } from "../../common/errors.js";
import { reporteQuerySchema } from "./reportes.dto.js";
import { reportesService } from "./reportes.service.js";

const actorId = (req: Request) => {
  if (!req.auth) throw AppError.unauthorized();
  return req.auth.sub;
};

export const reportesController = {
  async resumen(req: Request, res: Response) {
    const query = reporteQuerySchema.parse(req.query);
    res.json({ data: await reportesService.resumen(query, actorId(req)) });
  },

  async turnosCsv(req: Request, res: Response) {
    const query = reporteQuerySchema.parse(req.query);
    const { csv, nombre } = await reportesService.turnosCsv(query, actorId(req));
    res.setHeader("Content-Type", "text/csv; charset=utf-8");
    res.setHeader("Content-Disposition", `attachment; filename="${nombre}"`);
    res.setHeader("Cache-Control", "no-store");
    res.send(csv);
  },
};
