import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { maskApiKey } from "../../shared/sanitize.ts";

export interface CredentialStatus {
  providerId: string;
  configured: boolean;
  source: "env" | "file" | "none";
  maskedValue?: string;
  envVarName: string;
}

export interface CredentialStore {
  getApiKey(providerId: string): string | undefined;
  setApiKey(providerId: string, apiKey: string): void;
  deleteApiKey(providerId: string): boolean;
  getStatus(providerId: string): CredentialStatus;
  getKnownSecrets(): string[];
}

const PROVIDER_ENV_VARS: Record<string, string> = {
  deepseek: "DEEPSEEK_API_KEY",
  openai: "OPENAI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
};

export function getDefaultDataDir(): string {
  const override = process.env.ALHACKER_DATA_DIR;
  if (override && override.trim().length > 0) {
    return override.trim();
  }
  const homeOverride = process.env.ALHACKER_HOME;
  if (homeOverride && homeOverride.trim().length > 0) {
    return join(homeOverride.trim(), ".alhacker");
  }
  return join(homedir(), ".alhacker");
}

export class LocalCredentialStore implements CredentialStore {
  private readonly filePath: string;
  private readonly env: NodeJS.ProcessEnv;

  constructor(options?: { filePath?: string; env?: NodeJS.ProcessEnv }) {
    this.filePath = options?.filePath ?? join(getDefaultDataDir(), "credentials.json");
    this.env = options?.env ?? process.env;
  }

  private readStore(): Record<string, string> {
    if (!existsSync(this.filePath)) {
      return {};
    }
    try {
      const raw = readFileSync(this.filePath, "utf8");
      const parsed: unknown = JSON.parse(raw);
      if (typeof parsed !== "object" || parsed === null || Array.isArray(parsed)) {
        return {};
      }
      const out: Record<string, string> = {};
      for (const [k, v] of Object.entries(parsed)) {
        if (typeof v === "string" && v.trim().length > 0) {
          out[k] = v.trim();
        }
      }
      return out;
    } catch {
      return {};
    }
  }

  private writeStore(data: Record<string, string>): void {
    const dir = dirname(this.filePath);
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(this.filePath, `${JSON.stringify(data, null, 2)}\n`, {
      encoding: "utf8",
      mode: 0o600,
    });
    try {
      chmodSync(this.filePath, 0o600);
    } catch {
      // Best-effort on platforms where chmod is limited (e.g. Windows).
    }
  }

  getApiKey(providerId: string): string | undefined {
    const envVar = PROVIDER_ENV_VARS[providerId] ?? `${providerId.toUpperCase()}_API_KEY`;
    const fromEnv = this.env[envVar]?.trim();
    if (fromEnv && fromEnv.length > 0) {
      return fromEnv;
    }
    const stored = this.readStore()[providerId]?.trim();
    return stored && stored.length > 0 ? stored : undefined;
  }

  setApiKey(providerId: string, apiKey: string): void {
    const trimmed = apiKey.trim();
    if (trimmed.length === 0) {
      throw new Error("API key cannot be empty");
    }
    const store = this.readStore();
    store[providerId] = trimmed;
    this.writeStore(store);
  }

  deleteApiKey(providerId: string): boolean {
    const store = this.readStore();
    if (!(providerId in store)) {
      return false;
    }
    delete store[providerId];
    this.writeStore(store);
    return true;
  }

  getStatus(providerId: string): CredentialStatus {
    const envVar = PROVIDER_ENV_VARS[providerId] ?? `${providerId.toUpperCase()}_API_KEY`;
    const fromEnv = this.env[envVar]?.trim();
    if (fromEnv && fromEnv.length > 0) {
      return {
        providerId,
        configured: true,
        source: "env",
        maskedValue: maskApiKey(fromEnv),
        envVarName: envVar,
      };
    }
    const stored = this.readStore()[providerId]?.trim();
    if (stored && stored.length > 0) {
      return {
        providerId,
        configured: true,
        source: "file",
        maskedValue: maskApiKey(stored),
        envVarName: envVar,
      };
    }
    return {
      providerId,
      configured: false,
      source: "none",
      envVarName: envVar,
    };
  }

  getKnownSecrets(): string[] {
    const secrets: string[] = [];
    for (const envVar of Object.values(PROVIDER_ENV_VARS)) {
      const val = this.env[envVar]?.trim();
      if (val && val.length >= 6) {
        secrets.push(val);
      }
    }
    for (const val of Object.values(this.readStore())) {
      if (val.length >= 6) {
        secrets.push(val);
      }
    }
    return secrets;
  }
}
