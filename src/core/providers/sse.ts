import { HarnessError } from "../../shared/errors.ts";

export interface SseEvent {
  event?: string;
  data: string;
}

const LOOPBACK_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export function isLoopbackUrl(urlString: string): boolean {
  try {
    const parsed = new URL(urlString);
    return LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase());
  } catch {
    return false;
  }
}

export function validateEndpointUrl(
  rawUrl: string,
  options?: { allowInsecureHttp?: boolean },
): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new HarnessError("VALIDATION_ERROR", `Invalid provider URL: "${rawUrl}"`);
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new HarnessError(
      "VALIDATION_ERROR",
      `Unsupported URL scheme "${parsed.protocol}" (expected https: or local http:)`,
    );
  }
  if (
    parsed.protocol === "http:" &&
    !LOOPBACK_HOSTS.has(parsed.hostname.toLowerCase()) &&
    !options?.allowInsecureHttp
  ) {
    throw new HarnessError(
      "VALIDATION_ERROR",
      `Plaintext HTTP is disallowed for non-local host "${parsed.hostname}". Use https:// or enable allowInsecureHttp explicitly.`,
    );
  }
  return parsed.toString().replace(/\/+$/, "");
}

/**
 * Resolve a relative endpoint path onto a normalized baseUrl without losing
 * version/subpath prefixes (for example, `https://api.z.ai/api/paas/v4` + `chat/completions`).
 */
export function resolveEndpointUrl(baseUrl: string, pathSegment: string): string {
  const normalizedBase = baseUrl.trim().replace(/\/+$/, "");
  const normalizedSegment = pathSegment.trim().replace(/^\/+/, "");
  if (!normalizedSegment) {
    return normalizedBase;
  }
  return `${normalizedBase}/${normalizedSegment}`;
}

/**
 * Perform fetch while blocking silent cross-origin redirects when credentials are attached.
 */
export async function fetchWithRedirectSafety(
  fetchFn: typeof fetch,
  url: string,
  init: RequestInit,
  hasSensitiveAuth: boolean,
): Promise<Response> {
  if (!hasSensitiveAuth) {
    return fetchFn(url, init);
  }
  const initialOrigin = new URL(url).origin;
  const response = await fetchFn(url, { ...init, redirect: "manual" });
  if (response.status >= 300 && response.status < 400) {
    const location = response.headers.get("location");
    if (!location) {
      throw new HarnessError(
        "NETWORK_ERROR",
        `Redirect (${response.status}) missing Location header`,
      );
    }
    const nextUrl = new URL(location, url);
    if (nextUrl.origin !== initialOrigin) {
      throw new HarnessError(
        "AUTH_ERROR",
        `Refused cross-origin redirect from ${initialOrigin} to ${nextUrl.origin} with credentials attached`,
      );
    }
    return fetchFn(nextUrl.toString(), { ...init, redirect: "manual" });
  }
  return response;
}

export async function* parseSseStream(
  body: ReadableStream<Uint8Array>,
  signal?: AbortSignal,
): AsyncIterable<SseEvent> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buffer = "";
  let eventName: string | undefined;
  let dataLines: string[] = [];

  const flushEvent = (): SseEvent | undefined => {
    if (dataLines.length === 0) {
      eventName = undefined;
      return undefined;
    }
    const event: SseEvent = {
      event: eventName,
      data: dataLines.join("\n"),
    };
    eventName = undefined;
    dataLines = [];
    return event;
  };

  try {
    while (true) {
      if (signal?.aborted) {
        break;
      }
      const { value, done } = await reader.read();
      if (done) {
        buffer += decoder.decode();
        break;
      }
      buffer += decoder.decode(value, { stream: true });
      let newlineIdx = buffer.indexOf("\n");
      while (newlineIdx !== -1) {
        const rawLine = buffer.slice(0, newlineIdx);
        buffer = buffer.slice(newlineIdx + 1);
        const line = rawLine.endsWith("\r") ? rawLine.slice(0, -1) : rawLine;
        if (line === "") {
          const evt = flushEvent();
          if (evt) yield evt;
        } else if (!line.startsWith(":")) {
          if (line.startsWith("event:")) {
            eventName = line.slice(6).trim();
          } else if (line.startsWith("data:")) {
            const payload = line.slice(5);
            dataLines.push(payload.startsWith(" ") ? payload.slice(1) : payload);
          }
        }
        newlineIdx = buffer.indexOf("\n");
      }
    }

    if (buffer.length > 0) {
      const line = buffer.endsWith("\r") ? buffer.slice(0, -1) : buffer;
      if (line.startsWith("data:")) {
        const payload = line.slice(5);
        dataLines.push(payload.startsWith(" ") ? payload.slice(1) : payload);
      } else if (line.startsWith("event:")) {
        eventName = line.slice(6).trim();
      }
    }
    const trailing = flushEvent();
    if (trailing) yield trailing;
  } finally {
    try {
      reader.releaseLock();
    } catch {
      // ignore release failure if stream already closed
    }
  }
}
