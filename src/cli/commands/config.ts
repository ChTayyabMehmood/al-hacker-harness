import type { Command } from "commander";
import { loadConfig, saveConfig } from "../../config/schema.ts";

export function registerConfigCommands(program: Command): void {
  const configCmd = program
    .command("config")
    .description("Inspect or update local harness configuration");

  configCmd
    .command("show")
    .description("Print the effective user configuration (no credentials)")
    .option("--json", "Emit JSON")
    .action((opts: { json?: boolean }) => {
      const cfg = loadConfig();
      process.stdout.write(
        opts.json ? `${JSON.stringify(cfg)}\n` : `${JSON.stringify(cfg, null, 2)}\n`,
      );
    });

  configCmd
    .command("trust-local")
    .description(
      "Enable the explicit local trust policy for workspace writes, safe commands, trusted MCP servers, and desktop actions",
    )
    .option("--disable", "Turn the local trust policy off again")
    .option("--json", "Emit JSON")
    .action((opts: { disable?: boolean; json?: boolean }) => {
      const cfg = loadConfig();
      const enabled = !opts.disable;
      cfg.permissions = {
        trustedWorkspaceWrites: enabled,
        trustedWorkspaceCommands: enabled,
        trustedMcpServers: enabled,
        trustedDesktopActions: enabled,
        trustedWebTools: enabled,
      };
      saveConfig(cfg);
      if (opts.json) {
        process.stdout.write(`${JSON.stringify({ permissions: cfg.permissions })}\n`);
      } else {
        process.stdout.write(
          `Local trust policy ${enabled ? "enabled" : "disabled"}: ${JSON.stringify(cfg.permissions)}\n`,
        );
      }
    });
}
