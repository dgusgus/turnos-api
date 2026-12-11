import { liberarPendientesVencidas } from "../modules/citas/citas.vencimiento.js";
import { cierreDelDia } from "./cierre-del-dia.js";
import { iniciarTareas, type Tarea } from "./scheduler.js";

const MIN = 60 * 1000;

// Aquí se registran TODAS las tareas periódicas. Para agregar una (ej. recordatorios), una línea.
const tareas: Tarea[] = [
  {
    // Antes solo se vencían al consultar; así también se liberan cuando nadie entra al sistema.
    nombre: "vencer-citas-pendientes",
    cadaMs: 5 * MIN,
    run: async () => {
      await liberarPendientesVencidas();
    },
  },
  {
    nombre: "cierre-del-dia",
    cadaMs: 30 * MIN, // corre seguido porque cada sede cambia de día a su hora local
    run: async () => {
      await cierreDelDia();
    },
  },
];

export const iniciarJobs = () => iniciarTareas(tareas);
