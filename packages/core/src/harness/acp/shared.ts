// ACP helpers shared by the Grok and Antigravity drivers: pure wire-to-Odin mapping and the env scrub.
import type { SlashCommand, ToolResult } from "@odin/shared/harness";
import { TOOL_RESULT_MAX_CHARS } from "@odin/shared/harness";
import type { McpServerStart } from "../types.ts";

export type Wire = Record<string, any>;

export interface Rpc {
  request(method: string, params?: Wire, timeoutMs?: number): Promise<Wire>;
  respond(id: string | number, result: Wire): void;
  notify(method: string, params?: Wire): void;
  reject(id: string | number, message: string): void;
  onMessage: (message: Wire) => void;
  onExit: (error: Error | null) => void;
  close(): void;
}

/** The environment an ACP child runs with: ours, minus the tokens Odin itself holds. */
export function scrubEnv(env: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const next = { ...env };
  delete next.GITHUB_TOKEN;
  delete next.GH_TOKEN;
  delete next.ODIN_INGEST_TOKEN;
  return next;
}

export function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map(textOf).join("");
  if (content && typeof content === "object") {
    const block = content as Wire;
    if (typeof block.text === "string") return block.text;
    if (block.type === "diff") {
      const path = typeof block.path === "string" ? `${block.path}\n` : "";
      const oldText = typeof block.oldText === "string" ? block.oldText : "";
      const newText = typeof block.newText === "string" ? block.newText : "";
      return `${path}---\n${oldText}\n+++\n${newText}`;
    }
    if (block.content !== undefined) return textOf(block.content);
    for (const key of ["Error", "NotFound", "error", "message"]) {
      if (typeof block[key] === "string") return block[key];
    }
  }
  return "";
}

export function toolResult(text: string, ok: boolean): ToolResult {
  return { ok, text: text.slice(0, TOOL_RESULT_MAX_CHARS), truncated: text.length > TOOL_RESULT_MAX_CHARS };
}

export function slashCommands(commands: unknown): SlashCommand[] {
  if (!Array.isArray(commands)) return [];
  return commands.flatMap((command: Wire) => {
    if (typeof command?.name !== "string" || !command.name) return [];
    return [{
      name: command.name,
      description: typeof command.description === "string" ? command.description : "",
      argumentHint: typeof command.input?.hint === "string" ? command.input.hint : "",
      source: command._meta?.scope ? "custom" as const : "builtin" as const,
    }];
  });
}

export function acpMcpServers(servers: Record<string, McpServerStart> | undefined): Wire[] {
  if (!servers) return [];
  return Object.entries(servers).map(([name, server]) => {
    if (server.type === "stdio") {
      return {
        name,
        command: server.command,
        args: server.args ?? [],
        env: Object.entries(server.env ?? {}).map(([key, value]) => ({ name: key, value })),
      };
    }
    return {
      type: server.type,
      name,
      url: server.url,
      headers: Object.entries(server.headers ?? {}).map(([key, value]) => ({ name: key, value })),
    };
  });
}

export function numberOf(value: unknown): number {
  return typeof value === "number" && Number.isFinite(value) ? value : 0;
}

export interface PermissionOption {
  optionId: string;
  kind: string;
}

export function permissionOptions(raw: unknown): PermissionOption[] {
  if (!Array.isArray(raw)) return [];
  return raw.flatMap((option: Wire) => {
    if (typeof option?.optionId !== "string") return [];
    return [{ optionId: option.optionId, kind: typeof option.kind === "string" ? option.kind : "" }];
  });
}

export function optionFor(options: PermissionOption[], behavior: "allow" | "deny", scope: string): string | null {
  const kind = behavior === "deny" ? "reject_once" : scope === "once" ? "allow_once" : "allow_always";
  const exact = options.find((option) => option.kind === kind);
  if (exact) return exact.optionId;
  if (behavior === "allow" && scope !== "once") {
    const once = options.find((option) => option.kind === "allow_once");
    if (once) return once.optionId;
  }
  // Never infer permission scope from an opaque id or broaden a once approval.
  return null;
}

export function textField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

/** A title short enough to be a tool name. ACP titles like `Execute \`npm test …\`` are not. */
export function isCompactToolTitle(title: string): boolean {
  return title.length > 0 && title.length <= 32 && !title.includes("`") && !title.includes("\n");
}
