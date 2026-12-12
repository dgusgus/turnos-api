import type { RequestHandler } from "express";
import { env } from "../../config/env.js";
import { logger } from "../../lib/logger.js";
import { verificarTurnstile, type VerificadorCaptcha } from "../../lib/turnstile.js";
import { AppError } from "../errors.js";

const MAX_TOKEN = 2048; // límite que documenta Cloudflare

// Exige un captcha resuelto en rutas públicas que CREAN datos (reservar, lista de espera).
// Sin verificador (no hay TURNSTILE_SECRET_KEY) no hace nada: así desarrollo y tests
// funcionan sin cuenta de Cloudflare. En producción el server avisa si falta la clave.
//
// Si Cloudflare no responde, FALLA CERRADO (503): es preferible que reservar espere unos
// minutos a dejar la puerta abierta a bots justo cuando algo anda mal.
export function crearCaptcha(verificar: VerificadorCaptcha | null): RequestHandler {
  return async (req, _res, next) => {
    if (!verificar) return next();

    const token = req.get("x-captcha-token");
    if (!token) {
      throw new AppError(400, "CAPTCHA_REQUIRED", "Completa la verificación de seguridad");
    }
    if (token.length > MAX_TOKEN) {
      throw new AppError(400, "CAPTCHA_FAILED", "La verificación de seguridad no es válida");
    }

    let resultado;
    try {
      resultado = await verificar(token, req.ip);
    } catch (err) {
      logger.error({ err }, "No se pudo verificar el captcha");
      throw new AppError(
        503,
        "CAPTCHA_UNAVAILABLE",
        "No pudimos verificar la seguridad. Intenta de nuevo en un momento",
      );
    }
    if (!resultado.ok) {
      logger.warn({ codigos: resultado.codigos }, "Captcha rechazado");
      throw new AppError(
        400,
        "CAPTCHA_FAILED",
        "La verificación de seguridad venció o no es válida. Inténtalo otra vez",
      );
    }
    next();
  };
}

export const captcha = crearCaptcha(
  env.TURNSTILE_SECRET_KEY ? verificarTurnstile(env.TURNSTILE_SECRET_KEY) : null,
);
