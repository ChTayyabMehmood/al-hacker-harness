import { z } from "zod";
import { HarnessError } from "../shared/errors.ts";
import { servicePaths } from "./lease.ts";
import type { LocalRequest } from "./protocol.ts";

const reply = z.discriminatedUnion("ok", [
  z.object({ ok: z.literal(true), value: z.record(z.string(), z.unknown()) }),
  z.object({ ok: z.literal(false), error: z.string() }),
]);

export async function callDaemon(
  request: LocalRequest,
  options: { token?: string; dataDir?: string } = {},
) {
  let result: Response;
  try {
    result = await fetch("http://localhost/control", {
      unix: servicePaths(options.dataDir).socket,
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        ...(options.token === undefined ? {} : { Authorization: options.token }),
      },
      body: JSON.stringify(request),
      signal: AbortSignal.timeout(3000),
    });
  } catch {
    throw new HarnessError("NOT_FOUND", "Daemon unavailable. Start it with alhacker daemon start.");
  }
  const parsed = reply.parse(await result.json());
  if (!parsed.ok) throw new HarnessError("PERMISSION_DENIED", parsed.error);
  return parsed.value;
}
