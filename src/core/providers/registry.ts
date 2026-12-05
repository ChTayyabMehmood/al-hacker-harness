import { HarnessError } from "../../shared/errors.ts";
import type { ModelInfo, ModelProvider } from "./types.ts";

export interface ProviderCatalogEntry {
  id: string;
  displayName: string;
  supported: boolean;
  reason?: string;
}

export class ProviderRegistry {
  private readonly providers = new Map<string, ModelProvider>();

  register(provider: ModelProvider): void {
    this.providers.set(provider.id, provider);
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
      entries.push({
        id: provider.id,
        displayName: provider.displayName,
        supported: true,
      });
    }
    const planned: Array<{ id: string; displayName: string }> = [
      { id: "openai", displayName: "OpenAI" },
      { id: "anthropic", displayName: "Anthropic" },
      { id: "gemini", displayName: "Google Gemini" },
      { id: "openrouter", displayName: "OpenRouter" },
      { id: "ollama", displayName: "Ollama" },
    ];
    for (const p of planned) {
      if (!this.providers.has(p.id)) {
        entries.push({
          id: p.id,
          displayName: p.displayName,
          supported: false,
          reason: "not yet supported",
        });
      }
    }
    return entries;
  }

  async listAllModels(): Promise<ModelInfo[]> {
    const all: ModelInfo[] = [];
    for (const provider of this.providers.values()) {
      const models = await provider.listModels();
      all.push(...models);
    }
    return all;
  }
}
