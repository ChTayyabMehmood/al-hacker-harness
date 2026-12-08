import { existsSync, readFileSync, statfsSync } from "node:fs";
import os from "node:os";
import { z } from "zod";
import type { HarnessConfig } from "../../../config/schema.ts";
import { HarnessError } from "../../../shared/errors.ts";
import type { ToolDefinition } from "../types.ts";

const EmptySchema = z.object({});

function detectLinuxDistro(): string | undefined {
  if (process.platform !== "linux" || !existsSync("/etc/os-release")) return undefined;
  try {
    const raw = readFileSync("/etc/os-release", "utf8");
    const pretty = /^PRETTY_NAME="?([^"\n]+)"?/m.exec(raw)?.[1]?.trim();
    return pretty || undefined;
  } catch {
    return undefined;
  }
}

function getDefaultBrowserHint(): string | undefined {
  if (process.platform !== "linux" || !Bun.which("xdg-settings")) return undefined;
  try {
    const res = Bun.spawnSync(["xdg-settings", "get", "default-web-browser"], {
      stdout: "pipe",
      stderr: "ignore",
    });
    const out = res.stdout.toString("utf8").trim();
    return res.exitCode === 0 && out ? out : undefined;
  } catch {
    return undefined;
  }
}

function getDiskSummary(targetPath: string): { freeGb: number; totalGb: number } | undefined {
  try {
    const st = statfsSync(targetPath);
    const totalGb = Number(((st.blocks * st.bsize) / (1024 * 1024 * 1024)).toFixed(1));
    const freeGb = Number(((st.bavail * st.bsize) / (1024 * 1024 * 1024)).toFixed(1));
    return { freeGb, totalGb };
  } catch {
    return undefined;
  }
}

export const systemInfoTool: ToolDefinition<z.infer<typeof EmptySchema>> = {
  name: "system_info",
  verb: "System",
  description:
    "Inspect detailed host OS/distro, CPU, RAM, storage, non-loopback IPs, display, and default browser.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: EmptySchema,
  describeTarget: () => "host resources",
  async execute(_input, ctx) {
    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const cpus = os.cpus();
    const interfaces: Array<{ name: string; family: string; address: string }> = [];
    for (const [ifName, entries] of Object.entries(os.networkInterfaces())) {
      for (const e of entries ?? []) {
        if (!e.internal) {
          interfaces.push({ name: ifName, family: e.family, address: e.address });
        }
      }
    }
    const info = {
      hostname: os.hostname(),
      platform: os.platform(),
      distro: detectLinuxDistro(),
      release: os.release(),
      arch: os.arch(),
      cpuModel: cpus[0]?.model,
      cpus: cpus.length,
      totalMemoryMb: totalMemMb,
      freeMemoryMb: freeMemMb,
      usedMemoryPct: totalMemMb > 0 ? Math.round(((totalMemMb - freeMemMb) / totalMemMb) * 100) : 0,
      disk: getDiskSummary(ctx.workspaceRoot || "/"),
      uptimeSeconds: Math.round(os.uptime()),
      loadAvg: os.loadavg().map((n) => Number(n.toFixed(2))),
      guiActive: Boolean(process.env.DISPLAY || process.env.WAYLAND_DISPLAY),
      defaultBrowser: getDefaultBrowserHint(),
      networkInterfaces: interfaces.slice(0, 8),
    };
    return {
      summary: `${info.distro ?? info.platform}/${info.arch} · ${info.cpus} CPUs · ${info.freeMemoryMb}/${info.totalMemoryMb} MB RAM`,
      outputText: JSON.stringify(info, null, 2),
    };
  },
};

export const datetimeTool: ToolDefinition<z.infer<typeof EmptySchema>> = {
  name: "datetime",
  verb: "Time",
  description: "Get the current local and UTC date/time and timezone.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: EmptySchema,
  describeTarget: () => "current date/time",
  async execute() {
    const now = new Date();
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    const data = {
      isoUtc: now.toISOString(),
      localString: now.toString(),
      timezone: tz,
    };
    return { summary: `${data.isoUtc} (${tz})`, outputText: JSON.stringify(data, null, 2) };
  },
};

export function isPrivateOrLocalHost(hostname: string): boolean {
  const lower = hostname.toLowerCase().replace(/^\[|\]$/g, "");
  if (
    lower === "localhost" ||
    lower === "0.0.0.0" ||
    lower === "::1" ||
    lower.endsWith(".local") ||
    lower.endsWith(".internal")
  ) {
    return true;
  }
  // IPv4 private/loopback/link-local ranges
  const ipv4 = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(lower);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 127 || a === 10 || a === 0) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
  }
  // IPv6 ULA / link-local
  if (lower.startsWith("fc") || lower.startsWith("fd") || lower.startsWith("fe80:")) {
    return true;
  }
  return false;
}

const WebFetchSchema = z.object({
  url: z.string().url().max(2048),
  timeoutMs: z.number().int().min(1000).max(30_000).default(10_000),
});

export const webFetchTool: ToolDefinition<z.infer<typeof WebFetchSchema>> = {
  name: "web_fetch",
  verb: "Fetch",
  description:
    "Fetch a public HTTP/HTTPS webpage with SSRF local-network blocking and size limits.",
  category: "network",
  risk: "medium",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["personal"],
  inputSchema: WebFetchSchema,
  describeTarget: (i) => i.url,
  async execute(input, ctx) {
    const parsed = new URL(input.url);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      throw new HarnessError("PERMISSION_DENIED", `Unsupported URL scheme: ${parsed.protocol}`);
    }
    if (isPrivateOrLocalHost(parsed.hostname)) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        `Blocked private/local address fetch: ${parsed.hostname}`,
      );
    }

    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), input.timeoutMs);
    const onParent = () => ac.abort();
    ctx.signal.addEventListener("abort", onParent, { once: true });

    try {
      const res = await fetch(parsed.toString(), {
        method: "GET",
        redirect: "manual",
        signal: ac.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const loc = res.headers.get("location");
        if (loc) {
          const targetUrl = new URL(loc, parsed);
          if (isPrivateOrLocalHost(targetUrl.hostname)) {
            throw new HarnessError(
              "PERMISSION_DENIED",
              `Blocked unsafe redirect to private host: ${targetUrl.hostname}`,
            );
          }
        }
        return {
          summary: `redirect HTTP ${res.status}`,
          outputText: `Redirect (${res.status}) -> ${loc ?? "unknown"}`,
        };
      }

      const contentType = res.headers.get("content-type") ?? "";
      const raw = await res.text();
      let formatted = raw;
      if (contentType.includes("text/html") || /<html[\s>]/i.test(raw.slice(0, 500))) {
        const title = /<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1]?.trim();
        const stripped = raw
          .replace(/<script[\s\S]*?<\/script>/gi, " ")
          .replace(/<style[\s\S]*?<\/style>/gi, " ")
          .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
          .replace(/<\/(p|div|li|h[1-6]|tr|br)>/gi, "\n")
          .replace(/<[^>]+>/g, " ")
          .replace(/&amp;/g, "&")
          .replace(/&lt;/g, "<")
          .replace(/&gt;/g, ">")
          .replace(/&quot;/g, '"')
          .replace(/&#39;/g, "'")
          .replace(/[ \t]+/g, " ")
          .replace(/\n{3,}/g, "\n\n")
          .trim();
        formatted = title ? `Title: ${title}\n\n${stripped}` : stripped;
      }
      const bounded = formatted.slice(0, 16_000);
      return {
        summary: `HTTP ${res.status} (${bounded.length} chars)`,
        outputText: bounded,
        exitCode: res.ok ? 0 : 1,
      };
    } finally {
      clearTimeout(timer);
      ctx.signal.removeEventListener("abort", onParent);
    }
  },
};

const WeatherSchema = z.object({
  location: z.string().min(1).max(120),
});

export function createWeatherTool(
  config: HarnessConfig,
): ToolDefinition<z.infer<typeof WeatherSchema>> {
  return {
    name: "weather",
    verb: "Weather",
    description:
      "Fetch real current weather for a city using Open-Meteo (requires network & config).",
    category: "network",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["personal"],
    inputSchema: WeatherSchema,
    describeTarget: (i) => i.location,
    async execute(input, ctx) {
      if (!config.tools.weather.enabled) {
        throw new HarnessError(
          "UNSUPPORTED_CAPABILITY",
          "weather tool is disabled in configuration (tools.weather.enabled = false).",
        );
      }
      const geoUrl = `https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(input.location)}&count=1&format=json`;
      const geoRes = await fetch(geoUrl, { signal: ctx.signal });
      if (!geoRes.ok) {
        throw new HarnessError("NETWORK_ERROR", `Weather geocoding failed (HTTP ${geoRes.status})`);
      }
      const geo = (await geoRes.json()) as {
        results?: Array<{ name: string; country?: string; latitude: number; longitude: number }>;
      };
      const place = geo.results?.[0];
      if (!place) {
        throw new HarnessError("NOT_FOUND", `No location match found for "${input.location}"`);
      }

      const forecastUrl = `https://api.open-meteo.com/v1/forecast?latitude=${place.latitude}&longitude=${place.longitude}&current=temperature_2m,relative_humidity_2m,wind_speed_10m,weather_code`;
      const fRes = await fetch(forecastUrl, { signal: ctx.signal });
      if (!fRes.ok) {
        throw new HarnessError("NETWORK_ERROR", `Weather forecast failed (HTTP ${fRes.status})`);
      }
      const forecast = (await fRes.json()) as {
        current?: {
          temperature_2m?: number;
          relative_humidity_2m?: number;
          wind_speed_10m?: number;
          weather_code?: number;
        };
      };
      const cur = forecast.current ?? {};
      const report = {
        location: place.country ? `${place.name}, ${place.country}` : place.name,
        temperatureC: cur.temperature_2m ?? null,
        humidityPct: cur.relative_humidity_2m ?? null,
        windSpeedKmh: cur.wind_speed_10m ?? null,
        weatherCode: cur.weather_code ?? null,
        source: "open-meteo.com",
      };
      return {
        summary: `${report.location}: ${report.temperatureC ?? "?"}°C`,
        outputText: JSON.stringify(report, null, 2),
      };
    },
  };
}

const WebSearchSchema = z.object({
  query: z.string().min(1).max(300),
  limit: z.number().int().min(1).max(10).default(5),
});

export function createWebSearchTool(
  config: HarnessConfig,
): ToolDefinition<z.infer<typeof WebSearchSchema>> {
  return {
    name: "web_search",
    verb: "SearchWeb",
    description:
      "Search the web via a configured search endpoint (explicitly unavailable unless configured).",
    category: "network",
    risk: "low",
    readOnly: true,
    concurrencySafe: true,
    profiles: ["personal"],
    inputSchema: WebSearchSchema,
    describeTarget: (i) => i.query,
    async execute(input, ctx) {
      if (!config.tools.webSearch.enabled || !config.tools.webSearch.endpoint) {
        throw new HarnessError(
          "UNSUPPORTED_CAPABILITY",
          "web_search is not configured. Set tools.webSearch.enabled=true and tools.webSearch.endpoint in config.jsonc.",
        );
      }
      const parsed = new URL(config.tools.webSearch.endpoint);
      if (isPrivateOrLocalHost(parsed.hostname)) {
        throw new HarnessError(
          "PERMISSION_DENIED",
          `Blocked private/local search endpoint: ${parsed.hostname}`,
        );
      }
      const headers: Record<string, string> = { Accept: "application/json" };
      if (config.tools.webSearch.apiKeyEnv) {
        const key = process.env[config.tools.webSearch.apiKeyEnv]?.trim();
        if (!key) {
          throw new HarnessError(
            "AUTH_ERROR",
            `Missing configured search API key env var ${config.tools.webSearch.apiKeyEnv}`,
          );
        }
        headers.Authorization = `Bearer ${key}`;
      }
      parsed.searchParams.set("q", input.query);
      parsed.searchParams.set("limit", String(input.limit));
      const res = await fetch(parsed.toString(), { headers, signal: ctx.signal });
      if (!res.ok) {
        throw new HarnessError("NETWORK_ERROR", `Web search failed (HTTP ${res.status})`);
      }
      const text = await res.text();
      return {
        summary: `web_search HTTP ${res.status}`,
        outputText: text.slice(0, 32_000),
      };
    },
  };
}
