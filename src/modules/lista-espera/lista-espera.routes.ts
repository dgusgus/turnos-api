import { Router } from "express";
import { authenticate } from "../../common/middlewares/authenticate.js";
import { authorize } from "../../common/middlewares/authorize.js";
import { listaEsperaController } from "./lista-espera.controller.js";

export const listaEsperaRouter = Router();

// Solo personal. (El público se anota con POST /public/lista-espera, sin sesión.)
listaEsperaRouter.use(authenticate, authorize("ADMIN", "OPERADOR"));

listaEsperaRouter.get("/", listaEsperaController.list);
listaEsperaRouter.post("/:id/asignar", listaEsperaController.asignar);
listaEsperaRouter.post("/:id/descartar", listaEsperaController.descartar);
