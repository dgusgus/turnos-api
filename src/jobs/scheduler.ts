import { logger } from "../lib/logger.js";

// PLANIFICADOR MÍNIMO de tareas periódicas (sin librerías: setInterval + dos protecciones).
//
// ¿Por qué no `node-cron`? Para este sistema alcanza con "cada N minutos". Una librería de cron
// solo se justifica cuando necesitas horas exactas ("todos los lunes a las 8:00").
//
// Protecciones:
//  · Sin solapamiento: si una ejecución sigue corriendo cuando toca la siguiente, esa se salta.
//  · Un error NUNCA tumba el servidor: se registra y la tarea vuelve a intentarlo en su próximo turno.
//
// Con varias instancias del servidor cada una correría las tareas; por eso las tareas deben ser
// IDEMPOTENTES (correrlas dos veces da lo mismo que una). Las de este proyecto lo son.

export interface Tarea {
  nombre: string;
  cadaMs: number;
  run: () => Promise<void>;
}

const PRIMERA_EJECUCION_MS = 5_000; // deja que el servidor termine de arrancar

/** Arranca las tareas. Devuelve la función para detenerlas (se llama al apagar el servidor). */
export function iniciarTareas(tareas: Tarea[]): () => void {
  const timers: NodeJS.Timeout[] = [];

  for (const tarea of tareas) {
    let corriendo = false;

    const ejecutar = async () => {
      if (corriendo) return;
      corriendo = true;
      const inicio = Date.now();
      try {
        await tarea.run();
        logger.debug({ tarea: tarea.nombre, ms: Date.now() - inicio }, "Tarea programada ok");
      } catch (err) {
        logger.error({ err, tarea: tarea.nombre }, "Falló la tarea programada");
      } finally {
        corriendo = false;
      }
    };

    // .unref(): estos timers no impiden que el proceso termine al apagarlo.
    timers.push(setTimeout(() => void ejecutar(), PRIMERA_EJECUCION_MS).unref());
    timers.push(setInterval(() => void ejecutar(), tarea.cadaMs).unref());
    logger.info({ tarea: tarea.nombre, cadaSegundos: tarea.cadaMs / 1000 }, "Tarea programada");
  }

  return () => {
    for (const t of timers) {
      clearTimeout(t);
      clearInterval(t);
    }
  };
}
