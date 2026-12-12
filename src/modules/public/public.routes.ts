import { Router } from "express";
import { captcha } from "../../common/middlewares/captcha.js";
import { limiter } from "../../common/middlewares/rate-limit.js";
import { listaEsperaPublicController } from "../lista-espera/lista-espera.controller.js";
import { publicController } from "./public.controller.js";
import { pantalla, pantallaEventos } from "./pantalla.js";
import { seguimientoTurno } from "./seguimiento.js";

// API PÚBLICA: sin login. Cualquiera puede llamarla, así que lo único que la protege son
// la validación de cada campo, las reglas de negocio del service y estos límites por IP.
export const publicRouter = Router();

// Datos de personas y citas: que ningún navegador ni proxy los guarde en caché.
publicRouter.use((_req, res, next) => {
  res.setHeader("Cache-Control", "no-store");
  next();
});

const limiteReservar = limiter({ windowMs: 60 * 60 * 1000, limit: 15 });
const limiteConsultar = limiter({ windowMs: 15 * 60 * 1000, limit: 30 }); // frena adivinar CIs
// Muchos celulares en el mismo wifi comparten IP: este límite es amplio y reemplaza al global.
const limiteSeguimiento = limiter({ windowMs: 15 * 60 * 1000, limit: 600 });
const limiteCancelar = limiter({ windowMs: 15 * 60 * 1000, limit: 20 });

// Lista de espera: cuando el día está completo (mismo tope que reservar: frena el abuso)
publicRouter.post("/lista-espera", limiteReservar, captcha, listaEsperaPublicController.unirse);

// Lectura
publicRouter.get("/servicios", publicController.servicios);
publicRouter.get("/disponibilidad", publicController.disponibilidad);
publicRouter.get("/agenda", publicController.agenda);
// Pantalla de turnos (TV): foto del momento + canal SSE que avisa cuando cambia
publicRouter.get("/pantalla", pantalla);
publicRouter.get("/pantalla/eventos", pantallaEventos);
// Seguir mi turno desde el celular: posición, espera estimada y si ya me llamaron
publicRouter.get("/turnos/:codigo", limiteSeguimiento, seguimientoTurno);

// Citas (sin sesión: se identifican con el enlace secreto o con código + CI)
publicRouter.post("/citas", limiteReservar, captcha, publicController.crearCita);
publicRouter.post("/citas/consulta", limiteConsultar, publicController.consultar); // antes de /:token
publicRouter.get("/citas/:token", publicController.citaPorToken);
publicRouter.post("/citas/:token/cancelar", limiteCancelar, publicController.cancelar);
publicRouter.post("/citas/:token/reprogramar", limiteCancelar, publicController.reprogramar);
