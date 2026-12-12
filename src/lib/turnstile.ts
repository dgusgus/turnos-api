// Verifica con Cloudflare Turnstile que el token del captcha es real.
//
// ¿Por qué en el servidor? El widget del navegador solo ENTREGA un token; cualquier script
// puede inventar uno falso. Solo Cloudflare sabe si ese token es genuino, y solo se lo
// preguntamos con nuestra clave SECRETA (que jamás sale del servidor).
//
// Cada token sirve UNA sola vez y vence a los 300 s (reglas de Cloudflare).

const SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify";

export type ResultadoCaptcha = { ok: boolean; codigos: string[] };
export type VerificadorCaptcha = (token: string, ip?: string) => Promise<ResultadoCaptcha>;

export function verificarTurnstile(secret: string): VerificadorCaptcha {
  return async (token, ip) => {
    const res = await fetch(SITEVERIFY_URL, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ secret, response: token, ...(ip ? { remoteip: ip } : {}) }),
      signal: AbortSignal.timeout(5000), // si Cloudflare no responde, no dejamos colgada la reserva
    });
    // Un error HTTP NO es "token malo": es "no pude verificar". Se distingue lanzando error.
    if (!res.ok) throw new Error(`Turnstile respondió HTTP ${res.status}`);
    const data = (await res.json()) as { success?: boolean; "error-codes"?: string[] };
    return { ok: data.success === true, codigos: data["error-codes"] ?? [] };
  };
}
