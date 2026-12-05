import { existsSync, readFileSync, statSync } from "node:fs";
import { extname, relative } from "node:path";
import { z } from "zod";
import { atomicWriteFile, isProbablyBinary } from "../../../infrastructure/filesystem/safe-io.ts";
import { HarnessError } from "../../../shared/errors.ts";
import { resolveCanonicalTarget } from "../../permissions/engine.ts";
import type { ToolDefinition } from "../types.ts";

const DocInspectSchema = z.object({
  path: z.string().min(1),
  maxRows: z.number().int().min(1).max(200).default(50),
});

export const docInspectTool: ToolDefinition<z.infer<typeof DocInspectSchema>> = {
  name: "doc_inspect",
  verb: "DocInspect",
  description:
    "Inspect a workspace text/markdown/JSON/CSV document and extract structured metadata, headings, or table columns safely (read-only).",
  category: "read",
  risk: "low",
  readOnly: true,
  concurrencySafe: true,
  profiles: ["personal", "coding"],
  inputSchema: DocInspectSchema,
  describeTarget: (i) => i.path,
  resolvePath: (i) => i.path,
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    if (!existsSync(resolved.canonicalPath)) {
      throw new HarnessError("NOT_FOUND", `Document not found: ${input.path}`);
    }
    const st = statSync(resolved.canonicalPath);
    if (!st.isFile()) {
      throw new HarnessError("VALIDATION_ERROR", `Document is not a regular file: ${input.path}`);
    }
    if (st.size > 4 * 1024 * 1024) {
      throw new HarnessError("VALIDATION_ERROR", `Document exceeds 4 MiB inspection limit`);
    }
    const buf = readFileSync(resolved.canonicalPath);
    if (isProbablyBinary(buf)) {
      throw new HarnessError(
        "VALIDATION_ERROR",
        `Binary document format cannot be inspected as structured text: ${input.path}`,
      );
    }

    const text = buf.toString("utf8");
    const ext = extname(resolved.canonicalPath).toLowerCase();
    const rel = relative(ctx.workspaceRoot, resolved.canonicalPath) || input.path;

    if (ext === ".json") {
      const parsed: unknown = JSON.parse(text);
      const summaryShape = Array.isArray(parsed)
        ? `JSON array (${parsed.length} item(s))`
        : parsed && typeof parsed === "object"
          ? `JSON object (${Object.keys(parsed).length} key(s): ${Object.keys(parsed).slice(0, 12).join(", ")})`
          : `JSON value (${typeof parsed})`;
      return {
        summary: `${rel}: ${summaryShape}`,
        outputText: `${summaryShape}\n\n${text.slice(0, 4000)}`,
      };
    }

    if (ext === ".csv") {
      const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
      const headers = (lines[0] ?? "").split(",").map((h) => h.trim());
      const preview = lines.slice(0, input.maxRows + 1).join("\n");
      return {
        summary: `${rel}: CSV ${Math.max(0, lines.length - 1)} row(s), ${headers.length} column(s)`,
        outputText: `Columns: ${headers.join(", ")}\n\n${preview}`,
      };
    }

    const lines = text.split(/\r?\n/);
    const headings = lines.filter((l) => /^#{1,4}\s+/.test(l)).slice(0, 30);
    return {
      summary: `${rel}: ${lines.length} line(s), ${headings.length} heading(s)`,
      outputText:
        (headings.length > 0 ? `Headings:\n${headings.join("\n")}\n\n` : "") +
        lines.slice(0, input.maxRows).join("\n"),
    };
  },
};

const DocCreateSchema = z.object({
  path: z.string().min(1),
  title: z.string().min(1).max(200),
  format: z.enum(["markdown", "json", "csv", "txt"]).default("markdown"),
  sections: z.array(z.object({ heading: z.string().min(1), body: z.string() })).optional(),
  rows: z.array(z.record(z.string(), z.union([z.string(), z.number(), z.boolean()]))).optional(),
  body: z.string().optional(),
});

export const docCreateTool: ToolDefinition<z.infer<typeof DocCreateSchema>> = {
  name: "doc_create",
  verb: "DocCreate",
  description:
    "Create a structured Markdown, JSON, CSV, or plain-text document safely inside the workspace.",
  category: "write",
  risk: "medium",
  readOnly: false,
  concurrencySafe: false,
  profiles: ["personal"],
  inputSchema: DocCreateSchema,
  describeTarget: (i) => i.path,
  resolvePath: (i) => i.path,
  describeReason: (i) => `Create structured ${i.format} document at ${i.path}`,
  async execute(input, ctx) {
    const resolved = resolveCanonicalTarget(input.path, ctx.workspaceRoot);
    let rendered = "";
    if (input.format === "json") {
      rendered = `${JSON.stringify({ title: input.title, sections: input.sections, rows: input.rows, body: input.body }, null, 2)}\n`;
    } else if (input.format === "csv") {
      const rows = input.rows ?? [];
      const cols = Array.from(new Set(rows.flatMap((r) => Object.keys(r))));
      const escapeCell = (v: unknown) => {
        const s = String(v ?? "");
        return s.includes(",") || s.includes('"') || s.includes("\n")
          ? `"${s.replaceAll('"', '""')}"`
          : s;
      };
      const lines = [cols.map(escapeCell).join(",")];
      for (const r of rows) {
        lines.push(cols.map((c) => escapeCell(r[c])).join(","));
      }
      rendered = `${lines.join("\n")}\n`;
    } else if (input.format === "txt") {
      const secText = (input.sections ?? []).map((s) => `${s.heading}\n${s.body}`).join("\n\n");
      rendered = `${input.title}\n\n${[input.body, secText].filter(Boolean).join("\n\n")}\n`;
    } else {
      const secText = (input.sections ?? [])
        .map((s) => `## ${s.heading}\n\n${s.body}`)
        .join("\n\n");
      rendered = `# ${input.title}\n\n${[input.body, secText].filter(Boolean).join("\n\n")}\n`;
    }

    atomicWriteFile(resolved.canonicalPath, rendered);
    const rel = relative(ctx.workspaceRoot, resolved.canonicalPath) || input.path;
    return {
      summary: `created ${rel} (${input.format})`,
      outputText: `Created ${input.format} document at ${rel} (${Buffer.byteLength(rendered, "utf8")} bytes).`,
      changedFiles: [rel],
    };
  },
};
