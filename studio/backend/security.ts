import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import type { Context, MiddlewareHandler } from "hono";
import { getCookie, setCookie } from "hono/cookie";

const SESSION_COOKIE = "alhacker_studio_session";
const CSRF_HEADER = "x-studio-csrf";

export function isPathInsideOrSame(candidate: string, parent: string): boolean {
  const rel = relative(parent, candidate);
  return rel === "" || (!isAbsolute(rel) && rel !== ".." && !rel.startsWith(`..${sep}`));
}

export function isLoopbackHost(hostHeader: string | undefined): boolean {
  if (!hostHeader) return false;
  const host = hostHeader.trim().toLowerCase();
  return /^(127\.0\.0\.1|localhost|\[::1\])(?::\d{1,5})?$/.test(host);
}

export function isAllowedLocalOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return true;
  try {
    const parsed = new URL(originHeader);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    return parsed.hostname === "127.0.0.1" || parsed.hostname === "localhost" || parsed.hostname === "::1";
  } catch {
    return false;
  }
}

export function safeEqualStrings(a: string, b: string): boolean {
  const ha = createHash("sha256").update(a).digest();
  const hb = createHash("sha256").update(b).digest();
  return timingSafeEqual(ha, hb);
}

export function redactSensitiveText(text: string, extraSecrets: readonly string[] = []): string {
  let clean = text;
  for (const secret of extraSecrets) {
    if (secret && secret.length >= 8) {
      clean = clean.split(secret).join("[REDACTED]");
    }
  }
  clean = clean
    .replace(
      /(\b(?:wss?|https?):\/\/[^\s"'<>]*?[?&](?:token|access_token|auth|key|secret)=)([^&\s"'<>]+)/gi,
      "$1[REDACTED_TOKEN]",
    )
    .replace(/\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g, "[REDACTED_JWT]")
    .replace(/\b(sk-[A-Za-z0-9_-]{12,})\b/g, "[REDACTED_KEY]")
    .replace(/\b(Bearer\s+)[A-Za-z0-9._-]{16,}\b/gi, "$1[REDACTED_TOKEN]")
    .replace(/\b([a-f0-9]{64})\b/g, "[REDACTED_HEX64]");
  return clean;
}

export function isLoopbackHostname(hostname: string): boolean {
  const normalized = hostname.trim().toLowerCase().replace(/^\[|\]$/g, "");
  return normalized === "127.0.0.1" || normalized === "localhost" || normalized === "::1";
}

export function validateXiaozhiEndpointUrl(rawUrl: string, allowInsecureLocalWs = false): URL {
  const trimmed = rawUrl.trim();
  if (!trimmed || /[\r\n\0\s]/.test(trimmed)) {
    throw new Error("Xiaozhi endpoint URL must not be empty or contain whitespace/control characters.");
  }
  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error("Invalid Xiaozhi WebSocket URL.");
  }
  if (!parsed.hostname) {
    throw new Error("Xiaozhi endpoint URL must include a valid host.");
  }
  if (parsed.username || parsed.password) {
    throw new Error("Xiaozhi endpoint URL must not embed basic-auth userinfo.");
  }
  if (parsed.protocol === "wss:") {
    return parsed;
  }
  if (parsed.protocol === "ws:") {
    if (!allowInsecureLocalWs || !isLoopbackHostname(parsed.hostname)) {
      throw new Error(
        "Plain ws:// endpoints are disabled by default. Use wss://, or enable local ws:// only for localhost/127.0.0.1 test fixtures.",
      );
    }
    return parsed;
  }
  throw new Error(`Unsupported Xiaozhi endpoint protocol "${parsed.protocol}". Expected wss://.`);
}

export function extractXiaozhiUrlSecrets(rawUrl: string): string[] {
  const out = new Set<string>();
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];
  out.add(trimmed);
  try {
    const parsed = new URL(trimmed);
    for (const [key, val] of parsed.searchParams.entries()) {
      if (/^(token|access_token|auth|key|secret)$/i.test(key) && val.length >= 8) {
        out.add(val);
      }
    }
  } catch {
    // Ignore malformed URLs during secret extraction.
  }
  return [...out];
}

export function maskXiaozhiEndpoint(rawUrl: string): {
  masked: string;
  host: string;
  protocol: "wss" | "ws";
} {
  const parsed = new URL(rawUrl.trim());
  const protocol = parsed.protocol === "ws:" ? "ws" : "wss";
  const maskedUrl = new URL(`${parsed.protocol}//${parsed.host}${parsed.pathname}`);
  for (const [key, value] of parsed.searchParams.entries()) {
    if (/^(token|access_token|auth|key|secret)$/i.test(key)) {
      const suffix = value.length >= 10 ? value.slice(-4) : "";
      maskedUrl.searchParams.set(key, suffix ? `__BULLETS__${suffix}` : "__BULLETS__");
    } else {
      maskedUrl.searchParams.set(key, value);
    }
  }
  return {
    masked: maskedUrl.toString().replace(/__BULLETS__/g, "••••"),
    host: parsed.host,
    protocol,
  };
}

export interface StudioSessionEntry {
  id: string;
  csrfToken: string;
  createdAt: number;
}

export class StudioSecurity {
  public readonly studioToken: string;
  private readonly sessions = new Map<string, StudioSessionEntry>();
  private readonly extraSecrets: Set<string> = new Set();

  constructor(
    public readonly dataDir: string,
    public readonly harnessRoot: string,
    explicitToken?: string,
  ) {
    mkdirSync(dataDir, { recursive: true, mode: 0o700 });
    const tokenFile = join(dataDir, "studio-token.json");
    if (explicitToken && explicitToken.trim().length >= 16) {
      this.studioToken = explicitToken.trim();
    } else if (existsSync(tokenFile)) {
      const parsed = JSON.parse(readFileSync(tokenFile, "utf8")) as { token?: string };
      if (parsed.token && parsed.token.length >= 16) {
        this.studioToken = parsed.token;
      } else {
        this.studioToken = randomBytes(24).toString("hex");
        writeFileSync(tokenFile, JSON.stringify({ token: this.studioToken }), { mode: 0o600 });
      }
    } else {
      this.studioToken = randomBytes(24).toString("hex");
      writeFileSync(tokenFile, JSON.stringify({ token: this.studioToken }), { mode: 0o600 });
    }
    this.extraSecrets.add(this.studioToken);
  }

  registerSecret(secret: string | undefined): void {
    if (secret && secret.trim().length >= 8) {
      this.extraSecrets.add(secret.trim());
    }
  }

  getKnownSecrets(): string[] {
    return [...this.extraSecrets];
  }

  redact(text: string): string {
    return redactSensitiveText(text, this.getKnownSecrets());
  }

  createSession(): StudioSessionEntry {
    const entry: StudioSessionEntry = {
      id: randomBytes(24).toString("hex"),
      csrfToken: randomBytes(24).toString("hex"),
      createdAt: Date.now(),
    };
    this.sessions.set(entry.id, entry);
    if (this.sessions.size > 32) {
      const oldest = [...this.sessions.keys()][0];
      if (oldest) this.sessions.delete(oldest);
    }
    return entry;
  }

  getSession(sessionId: string | undefined): StudioSessionEntry | undefined {
    if (!sessionId) return undefined;
    return this.sessions.get(sessionId);
  }

  deleteSession(sessionId: string | undefined): void {
    if (sessionId) this.sessions.delete(sessionId);
  }

  setSessionCookie(c: Context, sessionId: string): void {
    setCookie(c, SESSION_COOKIE, sessionId, {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
    });
  }

  clearSessionCookie(c: Context): void {
    setCookie(c, SESSION_COOKIE, "", {
      httpOnly: true,
      sameSite: "Strict",
      path: "/",
      maxAge: 0,
    });
  }

  middleware(): MiddlewareHandler {
    return async (c, next) => {
      const host = c.req.header("host");
      if (!isLoopbackHost(host)) {
        return c.json({ ok: false, error: "Forbidden host: Studio binds to loopback only" }, 403);
      }
      const origin = c.req.header("origin");
      if (origin && !isAllowedLocalOrigin(origin)) {
        return c.json({ ok: false, error: "Forbidden cross-site origin" }, 403);
      }

      const path = new URL(c.req.url).pathname;
      if (
        !path.startsWith("/api/") ||
        path === "/api/health" ||
        path === "/api/auth/session" ||
        path === "/api/auth/login" ||
        path === "/api/auth/logout"
      ) {
        return next();
      }

      const authHeader = c.req.header("authorization");
      if (authHeader?.startsWith("Bearer ")) {
        const bearer = authHeader.slice(7).trim();
        if (safeEqualStrings(bearer, this.studioToken)) {
          return next();
        }
        return c.json({ ok: false, error: "Invalid Studio access token" }, 401);
      }

      const cookieId = getCookie(c, SESSION_COOKIE);
      const session = this.getSession(cookieId);
      if (!session) {
        return c.json({ ok: false, error: "Studio authentication required" }, 401);
      }

      const method = c.req.method.toUpperCase();
      if (method !== "GET" && method !== "HEAD" && method !== "OPTIONS") {
        const csrf = c.req.header(CSRF_HEADER) ?? "";
        if (!csrf || !safeEqualStrings(csrf, session.csrfToken)) {
          return c.json({ ok: false, error: "Invalid CSRF token" }, 403);
        }
      }

      return next();
    };
  }

  validateDelegatedWorkspace(rawPath: string, allowedDemoRoots: readonly string[]): string {
    const resolved = resolve(rawPath);
    if (!existsSync(resolved)) {
      throw new Error(`Workspace does not exist: ${resolved}`);
    }
    const canonical = realpathSync(resolved);
    if (!statSync(canonical).isDirectory()) {
      throw new Error(`Workspace must be a directory: ${canonical}`);
    }
    const canonicalHarnessRoot = realpathSync(this.harnessRoot);
    if (isPathInsideOrSame(canonical, canonicalHarnessRoot)) {
      throw new Error(
        "Delegated Smart Agent workers are blocked from modifying the ALHACKER HARNESS repository. Select or create an isolated demonstration workspace.",
      );
    }
    const isExplicitlyAllowed = allowedDemoRoots.some((root) => {
      if (!existsSync(root)) return false;
      return isPathInsideOrSame(canonical, realpathSync(root));
    });
    if (!isExplicitlyAllowed) {
      throw new Error(`Workspace is not in Studio's authorized delegation list: ${canonical}`);
    }
    return canonical;
  }
}
