import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import type { DatabaseSync } from "node:sqlite";
import express, { type Express, type Request } from "express";
import { createRateLimiter } from "./security.js";

const COOKIE = "aq_session";
const SESSION_MS = 7 * 24 * 3600_000;
const sha256 = (value: string) => createHash("sha256").update(value).digest();

function readToken(req: Request) {
  const match = (req.headers.cookie ?? "").match(new RegExp(`(?:^|;\\s*)${COOKIE}=([A-Za-z0-9_-]+)`));
  return match?.[1];
}

/**
 * Single-administrator login. Only a hash of each session token is stored, and it is bound to
 * the password, so changing ADMIN_PASSWORD signs everyone out. No password means no login.
 */
export function registerAuth(app: Express, options: { db: DatabaseSync; password?: string; secureCookies?: boolean }) {
  const { db, password } = options;
  const required = Boolean(password);
  db.exec("CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL)");

  const hashSession = (token: string) => sha256(`${password}:${token}`).toString("hex");
  const isAuthenticated = (req: Request) => {
    const token = readToken(req);
    return Boolean(token && db.prepare("SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?")
      .get(hashSession(token), Date.now()));
  };
  const cookieOptions = { httpOnly: true, sameSite: "lax" as const, secure: options.secureCookies ?? false, path: "/" };

  app.get("/api/auth/status", (req, res) => {
    res.json({ authRequired: required, authenticated: !required || isAuthenticated(req) });
  });

  app.post("/api/auth/login",
    createRateLimiter({ windowMs: 60_000, maxRequests: 10, keyPrefix: "login" }),
    express.json({ limit: "2kb" }),
    (req, res) => {
      const attempt = (req.body as { password?: unknown } | undefined)?.password;
      if (!password || typeof attempt !== "string" || !timingSafeEqual(sha256(attempt), sha256(password))) {
        res.status(401).json({ error: "Incorrect password." });
        return;
      }
      const token = randomBytes(32).toString("base64url");
      db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(Date.now());
      db.prepare("INSERT INTO sessions (token_hash, expires_at) VALUES (?, ?)").run(hashSession(token), Date.now() + SESSION_MS);
      res.cookie(COOKIE, token, { ...cookieOptions, maxAge: SESSION_MS });
      res.json({ authenticated: true });
    });

  app.post("/api/auth/logout", (req, res) => {
    const token = readToken(req);
    if (token) db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(hashSession(token));
    res.clearCookie(COOKIE, cookieOptions);
    res.json({ authenticated: false });
  });

  app.use("/api", (req, res, next) => {
    if (!required || req.path === "/health" || isAuthenticated(req)) return next();
    res.status(401).json({ error: "Sign in to continue.", code: "auth_required" });
  });
}
