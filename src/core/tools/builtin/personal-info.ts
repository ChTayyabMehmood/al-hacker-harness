import os from "node:os";
import { z } from "zod";
import { HarnessError } from "../../../shared/errors.ts";
import type { ToolDefinition } from "../types.ts";

const EmptySchema = z.object({});

export const systemInfoTool: ToolDefinition<z.infer<typeof EmptySchema>> = {
  name: "system_info",
  verb: "System",
  description: "Inspect host OS, architecture, CPU cores, memory usage, and uptime.",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  inputSchema: EmptySchema,
  describeTarget: () => "host resources",
  async execute() {
    const totalMemMb = Math.round(os.totalmem() / (1024 * 1024));
    const freeMemMb = Math.round(os.freemem() / (1024 * 1024));
    const info = {
      platform: os.platform(),
      release: os.release(),
      arch: os.arch(),
      cpus: os.cpus().length,
      totalMemoryMb: totalMemMb,
      freeMemoryMb: freeMemMb,
      usedMemoryMb: totalMemMb - freeMemMb,
      uptimeSeconds: Math.round(os.uptime()),
      loadAvg: os.loadavg(),
    };
    return {
      summary: `${info.platform}/${info.arch} · ${info.cpus} CPUs · ${info.freeMemoryMb}/${info.totalMemoryMb} MB free`,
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

      const raw = await res.text();
      const bounded = raw.slice(0, 64_000);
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
