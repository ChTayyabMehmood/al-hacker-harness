import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { z } from "zod";
import { runSubprocess } from "../../../infrastructure/process/runner.ts";
import { HarnessError } from "../../../shared/errors.ts";
import type { ToolDefinition } from "../types.ts";

const ProcessListSchema = z.object({
  filter: z.string().max(120).optional(),
  limit: z.number().int().min(1).max(100).default(25),
});

export const processListTool: ToolDefinition<z.infer<typeof ProcessListSchema>> = {
  name: "process_list",
  verb: "List",
  description: "List running OS processes owned by the current user (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["personal"],
  inputSchema: ProcessListSchema,
  describeTarget: (i) => (i.filter ? `processes matching "${i.filter}"` : "processes"),
  async execute(input, ctx) {
    const argv =
      process.platform === "win32"
        ? ["tasklist", "/FO", "CSV"]
        : ["ps", "-eo", "pid,ppid,%cpu,%mem,comm,args"];

    const res = await runSubprocess({
      argv,
      cwd: ctx.workspaceRoot,
      timeoutMs: 10_000,
      signal: ctx.signal,
    });
    if (res.exitCode !== 0 && !res.combinedOutput) {
      throw new HarnessError(
        "INTERNAL_ERROR",
        `Failed to inspect processes (exit ${res.exitCode})`,
      );
    }
    const lines = res.combinedOutput.split(/\r?\n/).filter(Boolean);
    const header = lines[0] ?? "";
    const filterLower = input.filter?.trim().toLowerCase();
    const matched = lines
      .slice(1)
      .filter((line) => !filterLower || line.toLowerCase().includes(filterLower))
      .slice(0, input.limit);
    const out = [header, ...matched].filter(Boolean).join("\n");
    return {
      summary: `${matched.length} process(es)`,
      outputText: out || "No matching processes found.",
    };
  },
};

const ProcessKillSchema = z.object({
  pid: z.number().int().positive(),
  signal: z.enum(["SIGTERM", "SIGINT", "SIGKILL"]).default("SIGTERM"),
});

export const processKillTool: ToolDefinition<z.infer<typeof ProcessKillSchema>> = {
  name: "process_kill",
  verb: "Kill",
  description: "Terminate a local process by PID (requires explicit approval).",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: ProcessKillSchema,
  describeTarget: (i) => `pid ${i.pid} (${i.signal})`,
  describeReason: (i) => `Send ${i.signal} to process ${i.pid}`,
  canApproveSession: () => false,
  async execute(input) {
    if (input.pid === process.pid) {
      throw new HarnessError(
        "PERMISSION_DENIED",
        "Refusing to terminate the active harness process",
      );
    }
    try {
      process.kill(input.pid, input.signal);
      return {
        summary: `Sent ${input.signal} to PID ${input.pid}`,
        outputText: `Signal ${input.signal} delivered to PID ${input.pid}.`,
      };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      throw new HarnessError("PERMISSION_DENIED", `Failed to signal PID ${input.pid}: ${msg}`);
    }
  },
};

const SAFE_APP_NAME_RE = /^[a-zA-Z0-9 ._+/@:-]+$/;

function spawnDetached(command: string, args: string[]): void {
  const child = spawn(command, args, {
    detached: true,
    stdio: "ignore",
  });
  child.unref();
}

function assertGuiDisplay(targetLabel: string): void {
  if (process.platform === "linux" && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    throw new HarnessError(
      "UNSUPPORTED_CAPABILITY",
      `No graphical display server (DISPLAY / WAYLAND_DISPLAY) active for launching "${targetLabel}".`,
    );
  }
}

export function resolveDesktopOpener(url: string): { command: string; args: string[] } {
  let parsed: URL;
  try {
    parsed = new URL(url.trim());
  } catch {
    throw new HarnessError("VALIDATION_ERROR", `Invalid URL: ${url}`);
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new HarnessError(
      "PERMISSION_DENIED",
      `Only http/https URLs can be opened in default browser: ${parsed.protocol}`,
    );
  }
  if (process.platform === "darwin") {
    return { command: "open", args: [parsed.toString()] };
  }
  if (process.platform === "win32") {
    return { command: "cmd", args: ["/c", "start", "", parsed.toString()] };
  }
  return { command: "xdg-open", args: [parsed.toString()] };
}

function findDesktopEntry(appQuery: string): { desktopId: string; execBin?: string } | undefined {
  if (process.platform !== "linux") return undefined;
  const q = appQuery.trim().toLowerCase();
  const dirs = [
    join(homedir(), ".local", "share", "applications"),
    "/usr/local/share/applications",
    "/usr/share/applications",
    "/var/lib/snapd/desktop/applications",
  ];

  for (const dir of dirs) {
    if (!existsSync(dir)) continue;
    let files: string[] = [];
    try {
      files = readdirSync(dir).filter((f) => f.endsWith(".desktop"));
    } catch {
      continue;
    }
    for (const file of files) {
      const id = file.slice(0, -".desktop".length);
      if (id.toLowerCase() === q || id.toLowerCase().endsWith(`.${q}`)) {
        return { desktopId: id };
      }
      try {
        const raw = readFileSync(join(dir, file), "utf8");
        const nameLine = /^Name=(.+)$/m.exec(raw)?.[1]?.trim().toLowerCase();
        const execLine = /^Exec=([^\s%]+)/m.exec(raw)?.[1]?.trim();
        if (nameLine === q || nameLine?.includes(q)) {
          return { desktopId: id, execBin: execLine };
        }
      } catch {
        // Skip unreadable desktop file.
      }
    }
  }
  return undefined;
}

const OpenUrlSchema = z.object({
  url: z.string().min(1).max(2048).describe("Public HTTP/HTTPS URL to open in default browser"),
});

export const openUrlTool: ToolDefinition<z.infer<typeof OpenUrlSchema>> = {
  name: "open_url",
  verb: "OpenURL",
  description: "Open an HTTP/HTTPS website or search URL in the OS default browser.",
  category: "execute",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: OpenUrlSchema,
  describeTarget: (i) => i.url,
  describeReason: (i) => `Open URL "${i.url}" in default browser`,
  canApproveSession: () => false,
  async execute(input) {
    assertGuiDisplay(input.url);
    const { command, args } = resolveDesktopOpener(input.url);
    spawnDetached(command, args);
    return {
      summary: `opened ${input.url}`,
      outputText: `Opened "${input.url}" in default browser via ${command}.`,
    };
  },
};

const LaunchAppSchema = z.object({
  target: z.string().min(1).max(300).describe("Installed app name/binary or https:// URL"),
  args: z.array(z.string().max(300)).max(16).default([]),
});

export const launchAppTool: ToolDefinition<z.infer<typeof LaunchAppSchema>> = {
  name: "launch_app",
  verb: "Launch",
  description:
    "Launch an installed desktop application (by binary or .desktop name) or open an http/https URL.",
  category: "execute",
  risk: "high",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: LaunchAppSchema,
  describeTarget: (i) => i.target,
  describeReason: (i) => `Launch desktop target "${i.target}"`,
  canApproveSession: () => false,
  async execute(input) {
    const trimmed = input.target.trim();
    const isUrl = /^https?:\/\//i.test(trimmed);
    if (!isUrl && !SAFE_APP_NAME_RE.test(trimmed)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Unsafe application target rejected: "${trimmed}"`,
      );
    }

    if (isUrl) {
      assertGuiDisplay(trimmed);
      const { command, args } = resolveDesktopOpener(trimmed);
      spawnDetached(command, args);
      return {
        summary: `launched ${trimmed}`,
        outputText: `Opened "${trimmed}" via ${command}.`,
      };
    }

    const directBin = !trimmed.includes(" ") ? Bun.which(trimmed) : null;
    if (directBin) {
      spawnDetached(directBin, input.args);
      return {
        summary: `launched ${trimmed}`,
        outputText: `Launched "${trimmed}" via ${directBin}.`,
      };
    }

    const desktopMatch = findDesktopEntry(trimmed);
    if (desktopMatch) {
      assertGuiDisplay(trimmed);
      if (Bun.which("gtk-launch")) {
        spawnDetached("gtk-launch", [desktopMatch.desktopId, ...input.args]);
        return {
          summary: `launched ${desktopMatch.desktopId}`,
          outputText: `Launched desktop application "${desktopMatch.desktopId}" via gtk-launch.`,
        };
      }
      if (desktopMatch.execBin && Bun.which(desktopMatch.execBin)) {
        spawnDetached(desktopMatch.execBin, input.args);
        return {
          summary: `launched ${desktopMatch.execBin}`,
          outputText: `Launched "${desktopMatch.desktopId}" via ${desktopMatch.execBin}.`,
        };
      }
    }

    throw new HarnessError(
      "NOT_FOUND",
      `Application "${trimmed}" not found on PATH or desktop applications; cannot launch.`,
    );
  },
};

const MediaControlSchema = z.object({
  action: z
    .enum([
      "status",
      "play",
      "pause",
      "play_pause",
      "next",
      "previous",
      "stop",
      "volume_up",
      "volume_down",
      "mute",
    ])
    .describe("Media playback or volume control action"),
  stepPct: z.number().int().min(1).max(50).default(5).describe("Volume step percentage"),
});

async function runLinuxMpris(
  action: "status" | "play" | "pause" | "play_pause" | "next" | "previous" | "stop",
  cwd: string,
  signal: AbortSignal,
): Promise<string> {
  if (Bun.which("playerctl")) {
    if (action === "status") {
      const st = await runSubprocess({
        argv: ["playerctl", "status"],
        cwd,
        timeoutMs: 5000,
        signal,
      });
      const meta = await runSubprocess({
        argv: ["playerctl", "metadata", "--format", "{{artist}} - {{title}} ({{playerName}})"],
        cwd,
        timeoutMs: 5000,
        signal,
      });
      if (st.exitCode !== 0) {
        throw new HarnessError("NOT_FOUND", "No active MPRIS media player found via playerctl.");
      }
      return `${st.stdout.trim()}: ${meta.stdout.trim()}`.trim();
    }
    const map: Record<string, string> = {
      play: "play",
      pause: "pause",
      play_pause: "play-pause",
      next: "next",
      previous: "previous",
      stop: "stop",
    };
    const res = await runSubprocess({
      argv: ["playerctl", map[action] ?? action],
      cwd,
      timeoutMs: 5000,
      signal,
    });
    if (res.exitCode !== 0) {
      throw new HarnessError(
        "NOT_FOUND",
        res.stderr.trim() || "No active MPRIS media player responded.",
      );
    }
    return `Executed playerctl ${map[action] ?? action}.`;
  }

  // Fallback to D-Bus MPRIS2 (`gdbus` / `dbus-send`)
  if (!Bun.which("dbus-send")) {
    throw new HarnessError(
      "UNSUPPORTED_CAPABILITY",
      "Neither playerctl nor dbus-send is available for Linux media control.",
    );
  }
  const listRes = await runSubprocess({
    argv: [
      "dbus-send",
      "--session",
      "--dest=org.freedesktop.DBus",
      "--type=method_call",
      "--print-reply",
      "/org/freedesktop/DBus",
      "org.freedesktop.DBus.ListNames",
    ],
    cwd,
    timeoutMs: 5000,
    signal,
  });
  const mprisNames = [...listRes.stdout.matchAll(/"(org\.mpris\.MediaPlayer2\.[^"]+)"/g)].map(
    (m) => m[1] ?? "",
  );
  const playerBus = mprisNames[0];
  if (!playerBus) {
    throw new HarnessError("NOT_FOUND", "No active MPRIS2 media player found on session D-Bus.");
  }

  if (action === "status") {
    const statusReply = await runSubprocess({
      argv: [
        "dbus-send",
        "--session",
        `--dest=${playerBus}`,
        "--type=method_call",
        "--print-reply",
        "/org/mpris/MediaPlayer2",
        "org.freedesktop.DBus.Properties.Get",
        "string:org.mpris.MediaPlayer2.Player",
        "string:PlaybackStatus",
      ],
      cwd,
      timeoutMs: 5000,
      signal,
    });
    const stMatch = /string\s+"([^"]+)"/.exec(statusReply.stdout)?.[1] ?? "unknown";
    return `Player ${playerBus}: PlaybackStatus=${stMatch}`;
  }

  const methodMap: Record<string, string> = {
    play: "Play",
    pause: "Pause",
    play_pause: "PlayPause",
    next: "Next",
    previous: "Previous",
    stop: "Stop",
  };
  const method = methodMap[action] ?? "PlayPause";
  const callRes = await runSubprocess({
    argv: [
      "dbus-send",
      "--session",
      `--dest=${playerBus}`,
      "--type=method_call",
      "--print-reply",
      "/org/mpris/MediaPlayer2",
      `org.mpris.MediaPlayer2.Player.${method}`,
    ],
    cwd,
    timeoutMs: 5000,
    signal,
  });
  if (callRes.exitCode !== 0) {
    throw new HarnessError(
      "INTERNAL_ERROR",
      `D-Bus call ${method} on ${playerBus} failed: ${callRes.stderr.trim()}`,
    );
  }
  return `Sent MPRIS2 ${method} to ${playerBus}.`;
}

export const mediaControlTool: ToolDefinition<z.infer<typeof MediaControlSchema>> = {
  name: "media_control",
  verb: "Media",
  description:
    "Inspect or control supported OS media playback (MPRIS/playerctl) and audio volume (pactl/amixer).",
  category: "execute",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: MediaControlSchema,
  describeTarget: (i) => i.action,
  resolvePermission: (i) =>
    i.action === "status"
      ? { category: "read", risk: "low" }
      : { category: "execute", risk: "medium" },
  describeReason: (i) => `Control OS media/audio (${i.action})`,
  canApproveSession: () => true,
  async execute(input, ctx) {
    if (input.action === "volume_up" || input.action === "volume_down" || input.action === "mute") {
      if (process.platform === "linux") {
        if (Bun.which("pactl")) {
          const argv =
            input.action === "mute"
              ? ["pactl", "set-sink-mute", "@DEFAULT_SINK@", "toggle"]
              : [
                  "pactl",
                  "set-sink-volume",
                  "@DEFAULT_SINK@",
                  input.action === "volume_up" ? `+${input.stepPct}%` : `-${input.stepPct}%`,
                ];
          const res = await runSubprocess({
            argv,
            cwd: ctx.workspaceRoot,
            timeoutMs: 5000,
            signal: ctx.signal,
          });
          if (res.exitCode !== 0) {
            throw new HarnessError("INTERNAL_ERROR", res.stderr || "pactl volume update failed");
          }
          return {
            summary: `audio ${input.action}`,
            outputText: `Applied ${input.action} via pactl.`,
          };
        }
        if (Bun.which("amixer")) {
          const argv =
            input.action === "mute"
              ? ["amixer", "set", "Master", "toggle"]
              : [
                  "amixer",
                  "set",
                  "Master",
                  `${input.stepPct}%${input.action === "volume_up" ? "+" : "-"}`,
                ];
          const res = await runSubprocess({
            argv,
            cwd: ctx.workspaceRoot,
            timeoutMs: 5000,
            signal: ctx.signal,
          });
          if (res.exitCode !== 0) {
            throw new HarnessError("INTERNAL_ERROR", res.stderr || "amixer volume update failed");
          }
          return {
            summary: `audio ${input.action}`,
            outputText: `Applied ${input.action} via amixer.`,
          };
        }
      }
      throw new HarnessError(
        "UNSUPPORTED_CAPABILITY",
        `Audio volume control unsupported on ${process.platform} without pactl/amixer.`,
      );
    }

    if (process.platform === "linux") {
      const msg = await runLinuxMpris(input.action, ctx.workspaceRoot, ctx.signal);
      return { summary: msg.slice(0, 60), outputText: msg };
    }
    throw new HarnessError(
      "UNSUPPORTED_CAPABILITY",
      `Media playback control (${input.action}) is currently supported via MPRIS2/playerctl on Linux.`,
    );
  },
};
