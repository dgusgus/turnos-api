import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { iniciarJobs } from "./jobs/index.js";
import { logger } from "./lib/logger.js";
import { prisma } from "./lib/prisma.js";

const app = createApp();

const server = app.listen(env.PORT, () => {
  logger.info(`API lista en http://localhost:${env.PORT} (${env.NODE_ENV})`);
});

// Tareas periódicas (vencer citas, cierre del día...). JOBS_ENABLED=false las apaga en esta instancia.
const detenerJobs = env.JOBS_ENABLED ? iniciarJobs() : () => {};

// Cierre ordenado: deja de aceptar peticiones, termina las activas y cierra la BD.
function shutdown(signal: string) {
  logger.info(`${signal} recibido, cerrando...`);
  detenerJobs();
  server.close(async () => {
    await prisma.$disconnect();
    process.exit(0);
  });
  setTimeout(() => process.exit(1), 10_000).unref();
}

process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
