import type { ProviderCatalogEntry } from "../../core/providers/registry.ts";
import type { ModelInfo } from "../../core/providers/types.ts";

export interface ProviderConnectItem {
  kind: "custom_wizard" | "provider";
  id: string;
  displayName: string;
  supported: boolean;
  category: string;
  protocol: string;
  isLocal: boolean;
  reason?: string;
}

export function buildConnectItems(
  catalog: ProviderCatalogEntry[],
  query = "",
): ProviderConnectItem[] {
  const q = query.trim().toLowerCase();
  const customItem: ProviderConnectItem = {
    kind: "custom_wizard",
    id: "__custom__",
    displayName: "+ Add Custom OpenAI-Compatible Provider",
    supported: true,
    category: "custom",
    protocol: "openai-compatible",
    isLocal: false,
  };

  const mapped: ProviderConnectItem[] = catalog.map((p) => ({
    kind: "provider",
    id: p.id,
    displayName: p.displayName,
    supported: p.supported,
    category: p.category ?? "preset",
    protocol: p.protocol ?? "openai-compatible",
    isLocal: Boolean(p.isLocal),
    reason: p.reason,
  }));

  const [firstMapped, ...restMapped] = mapped;
  const items =
    q.length === 0
      ? firstMapped
        ? [firstMapped, customItem, ...restMapped]
        : [customItem]
      : mapped.concat(customItem);
  if (!q) return items;
  return items.filter(
    (item) =>
      item.id.toLowerCase().includes(q) ||
      item.displayName.toLowerCase().includes(q) ||
      item.category.toLowerCase().includes(q),
  );
}

export function filterModels(
  models: ModelInfo[],
  query = "",
  recentKeys: readonly string[] = [],
): ModelInfo[] {
  const q = query.trim().toLowerCase();
  const recentOrder = new Map(recentKeys.map((k, idx) => [k, idx]));
  const filtered = q
    ? models.filter(
        (m) =>
          m.id.toLowerCase().includes(q) ||
          m.displayName.toLowerCase().includes(q) ||
          m.providerId.toLowerCase().includes(q),
      )
    : [...models];

  return filtered.sort((a, b) => {
    const aRecent = recentOrder.get(`${a.providerId}/${a.id}`);
    const bRecent = recentOrder.get(`${b.providerId}/${b.id}`);
    if (aRecent !== undefined && bRecent !== undefined) return aRecent - bRecent;
    if (aRecent !== undefined) return -1;
    if (bRecent !== undefined) return 1;
    return 0;
  });
}

export function windowSlice<T>(
  items: readonly T[],
  selectedIdx: number,
  maxVisible: number,
): { start: number; items: T[] } {
  if (items.length <= maxVisible) {
    return { start: 0, items: [...items] };
  }
  const safeIdx = Math.max(0, Math.min(items.length - 1, selectedIdx));
  const half = Math.floor(maxVisible / 2);
  const maxStart = Math.max(0, items.length - maxVisible);
  const start = Math.max(0, Math.min(maxStart, safeIdx - half));
  return { start, items: items.slice(start, start + maxVisible) };
}

export function formatContextWindow(tokens: number | null): string {
  if (!tokens || tokens <= 0) return "?";
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`;
  if (tokens >= 1_000) return `${Math.round(tokens / 1_000)}k`;
  return String(tokens);
}

export function formatModelCapabilities(m: ModelInfo): string {
  const tags: string[] = [];
  if (m.capabilities.toolCalling) tags.push("tools");
  else tags.push("no-tools");
  if (m.capabilities.reasoning) tags.push("reason");
  if (m.capabilities.vision) tags.push("vision");
  tags.push(formatContextWindow(m.contextWindowTokens));
  return tags.join(" · ");
}
