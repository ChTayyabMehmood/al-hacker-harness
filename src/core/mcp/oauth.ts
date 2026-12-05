/**
 * Official MCP OAuth 2.0 client provider implementing `@modelcontextprotocol/sdk/client/auth.js`.
 * Tokens, dynamic client registration, and PKCE verifiers are stored with 0600 permissions
 * strictly isolated from project config.
 *
 * Adapted lifecycle practices from:
 * - OpenCode (`packages/core/src/mcp/oauth.ts`, commit b1134be8, MIT)
 */

import { randomBytes } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { OAuthClientProvider } from "@modelcontextprotocol/sdk/client/auth.js";
import type {
  OAuthClientInformationMixed,
  OAuthClientMetadata,
  OAuthTokens,
} from "@modelcontextprotocol/sdk/shared/auth.js";
import { getDefaultDataDir } from "../../infrastructure/credentials/store.ts";

interface StoredMcpOAuthEntry {
  serverUrl: string;
  tokens?: OAuthTokens;
  clientInfo?: OAuthClientInformationMixed;
  codeVerifier?: string;
}

export class McpOAuthStore {
  private readonly filePath: string;

  constructor(filePath?: string) {
    this.filePath = filePath ?? join(getDefaultDataDir(), "mcp-oauth.json");
  }

  private readAll(): Record<string, StoredMcpOAuthEntry> {
    if (!existsSync(this.filePath)) return {};
    try {
      const parsed = JSON.parse(readFileSync(this.filePath, "utf8")) as unknown;
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) return {};
      return parsed as Record<string, StoredMcpOAuthEntry>;
    } catch {
      return {};
    }
  }

  private writeAll(data: Record<string, StoredMcpOAuthEntry>): void {
    mkdirSync(dirname(this.filePath), { recursive: true, mode: 0o700 });
    writeFileSync(this.filePath, `${JSON.stringify(data, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(this.filePath, 0o600);
    } catch {
      // Best-effort on Windows
    }
  }

  getEntry(serverName: string): StoredMcpOAuthEntry | undefined {
    return this.readAll()[serverName];
  }

  setEntry(serverName: string, entry: StoredMcpOAuthEntry): void {
    const all = this.readAll();
    all[serverName] = entry;
    this.writeAll(all);
  }

  deleteEntry(serverName: string): void {
    const all = this.readAll();
    delete all[serverName];
    this.writeAll(all);
  }
}

export class HarnessMcpOAuthProvider implements OAuthClientProvider {
  public lastAuthorizationUrl?: URL;

  constructor(
    private readonly serverName: string,
    private readonly serverUrl: string,
    private readonly store: McpOAuthStore,
    private readonly options?: {
      callbackUrl?: string;
      scopes?: string[];
      onRedirect?: (url: URL) => void;
    },
  ) {}

  get redirectUrl(): string | URL | undefined {
    return this.options?.callbackUrl;
  }

  get clientMetadata(): OAuthClientMetadata {
    return {
      client_name: "ALHACKER HARNESS MCP Client",
      redirect_uris: this.options?.callbackUrl ? [this.options.callbackUrl] : [],
      grant_types: ["authorization_code", "refresh_token"],
      response_types: ["code"],
      token_endpoint_auth_method: "none",
      scope: this.options?.scopes?.join(" "),
    };
  }

  state(): string {
    return randomBytes(16).toString("hex");
  }

  clientInformation(): OAuthClientInformationMixed | undefined {
    const entry = this.store.getEntry(this.serverName);
    if (!entry || entry.serverUrl !== this.serverUrl) return undefined;
    return entry.clientInfo;
  }

  saveClientInformation(clientInformation: OAuthClientInformationMixed): void {
    const prev = this.store.getEntry(this.serverName) ?? { serverUrl: this.serverUrl };
    this.store.setEntry(this.serverName, {
      ...prev,
      serverUrl: this.serverUrl,
      clientInfo: clientInformation,
    });
  }

  tokens(): OAuthTokens | undefined {
    const entry = this.store.getEntry(this.serverName);
    if (!entry || entry.serverUrl !== this.serverUrl) return undefined;
    return entry.tokens;
  }

  saveTokens(tokens: OAuthTokens): void {
    const prev = this.store.getEntry(this.serverName) ?? { serverUrl: this.serverUrl };
    this.store.setEntry(this.serverName, {
      ...prev,
      serverUrl: this.serverUrl,
      tokens,
    });
  }

  redirectToAuthorization(authorizationUrl: URL): void {
    this.lastAuthorizationUrl = authorizationUrl;
    this.options?.onRedirect?.(authorizationUrl);
  }

  saveCodeVerifier(codeVerifier: string): void {
    const prev = this.store.getEntry(this.serverName) ?? { serverUrl: this.serverUrl };
    this.store.setEntry(this.serverName, {
      ...prev,
      serverUrl: this.serverUrl,
      codeVerifier,
    });
  }

  codeVerifier(): string {
    return this.store.getEntry(this.serverName)?.codeVerifier ?? "";
  }

  invalidateCredentials(scope: "all" | "client" | "tokens" | "verifier"): void {
    if (scope === "all") {
      this.store.deleteEntry(this.serverName);
      return;
    }
    const prev = this.store.getEntry(this.serverName);
    if (!prev) return;
    const next: StoredMcpOAuthEntry = { ...prev };
    if (scope === "client") delete next.clientInfo;
    if (scope === "tokens") delete next.tokens;
    if (scope === "verifier") delete next.codeVerifier;
    this.store.setEntry(this.serverName, next);
  }
}

export function startMcpOAuthCallbackListener(timeoutMs = 120_000): {
  callbackUrl: string;
  waitForCode: () => Promise<{ code: string; state?: string }>;
  close: () => void;
} {
  let resolveCode!: (value: { code: string; state?: string }) => void;
  let rejectCode!: (err: Error) => void;
  const codePromise = new Promise<{ code: string; state?: string }>((res, rej) => {
    resolveCode = res;
    rejectCode = rej;
  });

  let settled = false;
  const timer = setTimeout(() => {
    if (!settled) {
      settled = true;
      rejectCode(new Error(`OAuth callback timed out after ${timeoutMs}ms`));
      server.stop(true);
    }
  }, timeoutMs);

  const server = Bun.serve({
    hostname: "127.0.0.1",
    port: 0,
    fetch(req) {
      const url = new URL(req.url);
      if (url.pathname !== "/callback") {
        return new Response("Not Found", { status: 404 });
      }
      const err = url.searchParams.get("error");
      const code = url.searchParams.get("code");
      const state = url.searchParams.get("state") ?? undefined;
      if (err) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          rejectCode(new Error(`OAuth error: ${err}`));
        }
        return new Response("Authorization failed. You may close this window.", { status: 400 });
      }
      if (code) {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolveCode({ code, state });
        }
        return new Response(
          "Authorization received by ALHACKER HARNESS. You may close this window.",
          {
            status: 200,
          },
        );
      }
      return new Response("Missing code parameter", { status: 400 });
    },
  });

  return {
    callbackUrl: `http://127.0.0.1:${server.port}/callback`,
    waitForCode: () => codePromise,
    close: () => {
      clearTimeout(timer);
      server.stop(true);
    },
  };
}
