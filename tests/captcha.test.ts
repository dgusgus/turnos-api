import express from "express";
import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { crearCaptcha } from "../src/common/middlewares/captcha.js";
import { errorHandler } from "../src/common/middlewares/error-handler.js";
import type { VerificadorCaptcha } from "../src/lib/turnstile.js";

function appCon(verificar: VerificadorCaptcha | null) {
  const app = express();
  app.post("/x", crearCaptcha(verificar), (_req, res) => res.json({ ok: true }));
  app.use(errorHandler);
  return app;
}
const stub: VerificadorCaptcha = async (t) => {
  if (t === "boom") throw new Error("red caída");
  return t === "good"
    ? { ok: true, codigos: [] }
    : { ok: false, codigos: ["invalid-input-response"] };
};

describe("middleware captcha", () => {
  it("sin verificador configurado deja pasar (desarrollo y tests)", async () => {
    await request(appCon(null)).post("/x").expect(200);
  });
  it("sin token → 400 CAPTCHA_REQUIRED", async () => {
    const r = await request(appCon(stub)).post("/x").expect(400);
    expect(r.body.error.code).toBe("CAPTCHA_REQUIRED");
  });
  it("token malo → 400 CAPTCHA_FAILED", async () => {
    const r = await request(appCon(stub)).post("/x").set("X-Captcha-Token", "bad").expect(400);
    expect(r.body.error.code).toBe("CAPTCHA_FAILED");
  });
  it("token demasiado largo → 400 sin consultar a Cloudflare", async () => {
    const spy = vi.fn(stub);
    await request(appCon(spy)).post("/x").set("X-Captcha-Token", "a".repeat(2049)).expect(400);
    expect(spy).not.toHaveBeenCalled();
  });
  it("token bueno → pasa", async () => {
    await request(appCon(stub)).post("/x").set("X-Captcha-Token", "good").expect(200);
  });
  it("si no se puede verificar → 503 (falla cerrado)", async () => {
    const r = await request(appCon(stub)).post("/x").set("X-Captcha-Token", "boom").expect(503);
    expect(r.body.error.code).toBe("CAPTCHA_UNAVAILABLE");
  });
});

describe("verificarTurnstile", () => {
  it("manda secret/response/remoteip y devuelve ok", async () => {
    const { verificarTurnstile } = await import("../src/lib/turnstile.js");
    const f = vi.fn(async () => new Response(JSON.stringify({ success: true }), { status: 200 }));
    vi.stubGlobal("fetch", f);
    const r = await verificarTurnstile("sec")("tok", "1.2.3.4");
    expect(r.ok).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toContain("challenges.cloudflare.com/turnstile/v0/siteverify");
    expect(JSON.parse(init.body as string)).toEqual({
      secret: "sec",
      response: "tok",
      remoteip: "1.2.3.4",
    });
    vi.unstubAllGlobals();
  });
  it("HTTP 500 de Cloudflare lanza error (no es 'token malo')", async () => {
    const { verificarTurnstile } = await import("../src/lib/turnstile.js");
    vi.stubGlobal("fetch", async () => new Response("x", { status: 500 }));
    await expect(verificarTurnstile("s")("t")).rejects.toThrow();
    vi.unstubAllGlobals();
  });
});
