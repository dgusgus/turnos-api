import { Router } from "express";
import { authenticate } from "../../common/middlewares/authenticate.js";
import { authorize } from "../../common/middlewares/authorize.js";
import { reportesController } from "./reportes.controller.js";

export const reportesRouter = Router();

// Solo ADMIN: incluye el rendimiento por ventanilla, que es información de gestión.
reportesRouter.use(authenticate, authorize("ADMIN"));

reportesRouter.get("/resumen", reportesController.resumen);
reportesRouter.get("/turnos.csv", reportesController.turnosCsv);
