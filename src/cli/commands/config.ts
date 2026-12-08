import type { Command } from "commander";
import {
  AgentProfileIdSchema,
  getDefaultConfigPath,
  loadConfig,
  saveConfig,
} from "../../config/schema.ts";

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
    .command("set-default-profile")
    .description("Set the default profile for new interactive/headless sessions")
    .argument("<profile>", "unified | coding | personal")
    .action((profile: string) => {
      const parsed = AgentProfileIdSchema.safeParse(profile);
      if (!parsed.success) {
        process.stderr.write("Invalid profile; expected unified, coding, or personal.\n");
        process.exitCode = 2;
        return;
      }
      const cfg = loadConfig();
      cfg.defaults.profile = parsed.data;
      saveConfig(cfg);
      process.stdout.write(
        `Default profile set to "${parsed.data}" in ${getDefaultConfigPath()}.\n`,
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

  configCmd
    .command("set-delegation")
    .description("Set OpenCode delegation preference")
    .argument("<preference>", "auto | native | opencode")
    .action((preference: string) => {
      if (preference !== "auto" && preference !== "native" && preference !== "opencode") {
        process.stderr.write("Invalid preference; expected auto, native, or opencode.\n");
        process.exitCode = 2;
        return;
      }
      const cfg = loadConfig();
      cfg.delegation.preference = preference;
      saveConfig(cfg);
      process.stdout.write(`Delegation preference set to "${preference}".\n`);
    });
}
