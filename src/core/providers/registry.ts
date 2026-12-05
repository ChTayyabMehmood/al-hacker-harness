import { HarnessError } from "../../shared/errors.ts";
import { getProviderPreset, PROVIDER_PRESETS } from "./presets.ts";
import type {
  ModelInfo,
  ModelProvider,
  ProviderAuthMethod,
  ProviderCategory,
  ProviderProtocol,
} from "./types.ts";

export interface ProviderCatalogEntry {
  id: string;
  displayName: string;
  supported: boolean;
  reason?: string;
  category?: ProviderCategory;
  protocol?: ProviderProtocol;
  isLocal?: boolean;
  authMethod?: ProviderAuthMethod;
  baseUrl?: string;
  envVars?: readonly string[];
  defaultModel?: string;
}

export class ProviderRegistry {
  private readonly providers = new Map<string, ModelProvider>();

  register(provider: ModelProvider): void {
    this.providers.set(provider.id, provider);
  }

  unregister(providerId: string): boolean {
    return this.providers.delete(providerId);
  }

  clear(): void {
    this.providers.clear();
  }

  get(providerId: string): ModelProvider {
    const provider = this.providers.get(providerId);
    if (!provider) {
      throw new HarnessError(
        "NOT_FOUND",
        `Provider "${providerId}" is not registered or supported`,
      );
    }
    return provider;
  }

  has(providerId: string): boolean {
    return this.providers.has(providerId);
  }

  listRegistered(): ModelProvider[] {
    return [...this.providers.values()];
  }

  listCatalog(): ProviderCatalogEntry[] {
    const entries: ProviderCatalogEntry[] = [];
    for (const provider of this.providers.values()) {
      const preset = getProviderPreset(provider.id);
      entries.push({
        id: provider.id,
        displayName: provider.displayName,
        supported: true,
        category: provider.category ?? preset?.category ?? "custom",
        protocol: provider.protocol ?? preset?.protocol ?? "openai-compatible",
        isLocal: provider.isLocal ?? preset?.isLocal ?? false,
        authMethod: provider.authMethod ?? (preset?.allowKeyless ? "keyless" : "api-key"),
        baseUrl: provider.baseUrl ?? preset?.baseUrl,
        envVars: preset?.envVars,
        defaultModel: preset?.defaultModel,
      });
    }

    for (const preset of PROVIDER_PRESETS) {
      if (!this.providers.has(preset.id)) {
        entries.push({
          id: preset.id,
          displayName: preset.displayName,
          supported: false,
          reason: preset.unsupportedReason ?? "not configured",
          category: preset.category,
          protocol: preset.protocol,
          isLocal: preset.isLocal,
          authMethod: preset.allowKeyless ? "keyless" : "api-key",
          baseUrl: preset.baseUrl,
          envVars: preset.envVars,
          defaultModel: preset.defaultModel,
        });
      }
    }

    return entries;
  }

  async listAllModels(): Promise<ModelInfo[]> {
    const results = await Promise.allSettled(
      Array.from(this.providers.values()).map((provider) => provider.listModels()),
    );
    const all: ModelInfo[] = [];
    for (const res of results) {
      if (res.status === "fulfilled") {
        all.push(...res.value);
      }
    }
    return all;
  }
}
