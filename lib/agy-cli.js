import { execFile, spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";

const execFileAsync = promisify(execFile);

const EFFORT_SUFFIX_RE = /^(.+)-(minimal|low|medium|high|xhigh)$/i;
const EFFORT_ORDER = ["minimal", "low", "medium", "high", "xhigh"];
const AGY_APP_DATA_DIR = process.env.ANTIGRAVITY_AGY_APP_DATA_DIR?.trim() || "dsh-antigravity";

export function resolveAgyBinary() {
  const fromEnv = process.env.ANTIGRAVITY_AGY_BIN?.trim();
  if (fromEnv && existsSync(fromEnv)) return fromEnv;
  if (process.platform === "win32") {
    const localAppData = process.env.LOCALAPPDATA;
    if (localAppData) {
      const candidate = join(localAppData, "agy", "bin", "agy.exe");
      if (existsSync(candidate)) return candidate;
    }
    return "agy.exe";
  }
  return "agy";
}

export async function isAgyAvailable() {
  const bin = resolveAgyBinary();
  try {
    await execFileAsync(bin, ["--version"], { timeout: 5000, windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

export function cleanBaseModelName(rawName, baseId) {
  let name = String(rawName || "").trim();
  name = name.replace(/\s*\((?:Minimal|Low|Medium|High|XHigh)\)\s*$/i, "").trim();
  if (name) return name;
  return baseId
    .split("-")
    .map((part) => (part ? part[0].toUpperCase() + part.slice(1) : ""))
    .join(" ");
}

export function parseAgyModelsOutput(stdout) {
  const groups = new Map();
  const lines = String(stdout || "").split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || /^fetching\b/i.test(line)) continue;
    const parts = line.split(/\t+/);
    const runtimeId = parts[0]?.trim();
    const displayName = parts.slice(1).join(" ").trim();
    if (!runtimeId || /\s/.test(runtimeId)) continue;

    const match = runtimeId.match(EFFORT_SUFFIX_RE);
    const baseId = match ? match[1] : runtimeId;
    const effort = match ? match[2].toLowerCase() : null;

    if (!groups.has(baseId)) {
      groups.set(baseId, {
        id: baseId,
        name: cleanBaseModelName(displayName, baseId),
        efforts: new Set(),
        routing: {},
        defaultRuntimeId: runtimeId,
      });
    }
    const entry = groups.get(baseId);
    if (effort) {
      entry.efforts.add(effort);
      entry.routing[effort] = runtimeId;
      if (effort === "medium") entry.defaultRuntimeId = runtimeId;
    } else {
      entry.defaultRuntimeId = runtimeId;
    }
  }

  return [...groups.values()].map((entry) => {
    const reasoningEfforts = EFFORT_ORDER.filter((level) => entry.efforts.has(level));
    const lower = entry.id.toLowerCase();
    const isClaude = lower.includes("claude");
    return {
      id: entry.id,
      name: entry.name,
      inputModalities: ["text", "image"],
      contextWindow: isClaude ? 250000 : 1048576,
      maxTokens: 64000,
      reasoningEfforts,
      available: true,
      agyRouting: entry.routing,
      agyDefaultRuntimeId: entry.defaultRuntimeId,
    };
  });
}

export function parseAgyUsageOutput(stdout) {
  const groupMap = new Map();
  const lines = String(stdout || "").split(/\r?\n/);

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    const parts = line.split("\t");
    if (parts.length < 3) continue;
    const groupName = parts[0].trim();
    const label = parts[1].trim();
    const pctMatch = parts[2].trim().match(/^(\d+(?:\.\d+)?)%$/);
    const resetTime = parts[3]?.trim() || undefined;
    if (!groupName || !label || !pctMatch) continue;

    const remainingFraction = Math.max(0, Math.min(1, Number(pctMatch[1]) / 100));
    if (!groupMap.has(groupName)) {
      groupMap.set(groupName, { displayName: groupName, buckets: [] });
    }
    groupMap.get(groupName).buckets.push({
      bucketId: `${groupName}:${label}`,
      displayName: label,
      window: /five\s*hour|5h/i.test(label) ? "5h" : /week/i.test(label) ? "weekly" : undefined,
      remainingFraction,
      resetTime,
    });
  }

  return [...groupMap.values()];
}

export async function fetchAgyModels() {
  const bin = resolveAgyBinary();
  const { stdout } = await execFileAsync(bin, ["models"], { timeout: 15000, windowsHide: true });
  return parseAgyModelsOutput(stdout);
}

export async function fetchAgyUsage() {
  const bin = resolveAgyBinary();
  const { stdout } = await execFileAsync(bin, ["usage"], { timeout: 15000, windowsHide: true });
  return parseAgyUsageOutput(stdout);
}

export function resolveAgyRuntimeModelId(model, effort) {
  const routing = model?.agyRouting;
  if (routing && typeof routing === "object") {
    if (effort && routing[effort]) return routing[effort];
    if (effort === "xhigh" && routing.high) return routing.high;
    if (effort === "minimal" && routing.low) return routing.low;
    if (routing.medium) return routing.medium;
    if (routing.high) return routing.high;
    if (routing.low) return routing.low;
  }
  if (model?.agyDefaultRuntimeId) return model.agyDefaultRuntimeId;
  return model?.id || "gemini-4-neon-medium";
}

function extractBlockText(block) {
  if (!block || typeof block !== "object") return "";
  if (block.type === "text") return String(block.text || "");
  if (block.type === "reasoning") return "";
  if (block.type === "tool-call") {
    return `[Tool Call: ${block.name}(${block.arguments || "{}"})]`;
  }
  if (block.type === "file" && block.attachment?.name) {
    return `[File: ${block.attachment.name}]`;
  }
  if (block.type === "image") {
    return "[Image attachment]";
  }
  return "";
}

function messageText(content) {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content.map(extractBlockText).filter(Boolean).join("\n");
}

export function formatPromptForAgy(options) {
  const sections = [];
  if (options.system) {
    sections.push(`[System]\n${options.system}`);
  }
  const messages = Array.isArray(options.messages) ? options.messages : [];
  if (messages.length === 1 && !options.system && messages[0].role === "user") {
    const single = messageText(messages[0].content);
    if (single) return single;
  }
  for (const msg of messages) {
    const text = messageText(msg.content);
    if (!text) continue;
    if (msg.role === "system") sections.push(`[System]\n${text}`);
    else if (msg.role === "developer") sections.push(`[Developer]\n${text}`);
    else if (msg.role === "user") sections.push(`[User]\n${text}`);
    else if (msg.role === "assistant") sections.push(`[Assistant]\n${text}`);
    else if (msg.role === "tool") {
      sections.push(`[Tool Result (${msg.toolCallId || "call"})]\n${text}`);
    }
  }
  return sections.join("\n\n") || "Hello";
}

export async function* streamAgyCli(options, model, signal) {
  const bin = resolveAgyBinary();
  const runtimeModel = resolveAgyRuntimeModelId(model, options.reasoningEffort);
  const prompt = formatPromptForAgy(options);

  const child = spawn(
    bin,
    ["acp", "--dangerously-skip-permissions", "--app-data-dir", AGY_APP_DATA_DIR],
    {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    },
  );

  const sendRpc = (id, method, params) => {
    if (!child.stdin.destroyed) {
      child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method, params })}\n`);
    }
  };

  let stderrTail = "";
  child.stderr.on("data", (chunk) => {
    stderrTail = (stderrTail + Buffer.from(chunk).toString("utf8")).slice(-2000);
  });

  const onAbort = () => {
    try {
      child.kill();
    } catch {
      // Ignore kill failure.
    }
  };
  if (signal) {
    if (signal.aborted) {
      onAbort();
    } else {
      signal.addEventListener("abort", onAbort, { once: true });
    }
  }

  let blockIndex = -1;
  let activeBlockType = null;
  let assembledText = "";
  let assembledReasoning = "";
  let sessionId = null;
  let finished = false;

  const closeActiveBlock = () => {
    if (activeBlockType === null) return [];
    const index = blockIndex;
    const block =
      activeBlockType === "text"
        ? { type: "text", text: assembledText }
        : { type: "reasoning", text: assembledReasoning };
    activeBlockType = null;
    if (block.type === "text") assembledText = "";
    else assembledReasoning = "";
    return [{ type: "block-end", index, block }];
  };

  const openBlock = (type) => {
    const out = [];
    if (activeBlockType !== type) {
      out.push(...closeActiveBlock());
      blockIndex += 1;
      activeBlockType = type;
      out.push({ type: "block-start", index: blockIndex, blockType: type });
    }
    return out;
  };

  try {
    sendRpc(1, "initialize", { protocolVersion: 1, clientCapabilities: {} });

    let buffer = "";
    for await (const chunk of child.stdout) {
      buffer += Buffer.from(chunk).toString("utf8");
      let newline;
      while ((newline = buffer.indexOf("\n")) !== -1) {
        const line = buffer.slice(0, newline).replace(/\r$/, "").trim();
        buffer = buffer.slice(newline + 1);
        if (!line || !line.startsWith("{")) continue;

        let msg;
        try {
          msg = JSON.parse(line);
        } catch {
          continue;
        }

        if (msg.id === 1) {
          if (msg.error) {
            finished = true;
            yield {
              type: "finish",
              reason: {
                kind: "error",
                failure: { message: msg.error.message || "ACP initialize failed", code: "ANTIGRAVITY_ERROR" },
              },
            };
            return;
          }
          sendRpc(2, "session/new", { cwd: process.cwd(), mcpServers: [] });
          continue;
        }

        if (msg.id === 2) {
          if (msg.error || !msg.result?.sessionId) {
            finished = true;
            yield {
              type: "finish",
              reason: {
                kind: "error",
                failure: { message: msg.error?.message || "ACP session/new failed", code: "ANTIGRAVITY_ERROR" },
              },
            };
            return;
          }
          sessionId = msg.result.sessionId;
          sendRpc(3, "session/set_model", { sessionId, modelId: runtimeModel });
          continue;
        }

        if (msg.id === 3) {
          sendRpc(4, "session/prompt", {
            sessionId,
            prompt: [{ type: "text", text: prompt }],
          });
          continue;
        }

        if (msg.method === "session/update") {
          const update = msg.params?.update;
          if (!update) continue;

          if (update.sessionUpdate === "agent_thought_chunk") {
            const delta = typeof update.content?.text === "string" ? update.content.text : "";
            if (delta.length > 0) {
              for (const out of openBlock("reasoning")) yield out;
              assembledReasoning += delta;
              yield { type: "reasoning-delta", index: blockIndex, text: delta };
            }
          } else if (update.sessionUpdate === "agent_message_chunk") {
            const delta = typeof update.content?.text === "string" ? update.content.text : "";
            if (delta.length > 0) {
              for (const out of openBlock("text")) yield out;
              assembledText += delta;
              yield { type: "text-delta", index: blockIndex, text: delta };
            }
          } else if (update.sessionUpdate === "tool_call" && update.title) {
            const note = `\n[${update.title}]\n`;
            for (const out of openBlock("reasoning")) yield out;
            assembledReasoning += note;
            yield { type: "reasoning-delta", index: blockIndex, text: note };
          }
          continue;
        }

        if (msg.id === 4) {
          for (const out of closeActiveBlock()) yield out;
          if (msg.error) {
            finished = true;
            yield {
              type: "finish",
              reason: {
                kind: "error",
                failure: { message: msg.error.message || "ACP session/prompt failed", code: "ANTIGRAVITY_ERROR" },
              },
            };
            return;
          }
          const usage = msg.result?.usage;
          if (usage && typeof usage === "object") {
            const cached = Number(usage.cachedReadTokens || 0);
            const inputTokens = Math.max(0, Number(usage.inputTokens || 0) - cached);
            const outputTokens = Number(usage.outputTokens || 0);
            const reasoningTokens = Number(usage.thoughtTokens || 0);
            const totalTokens = Number(usage.totalTokens || 0);
            yield {
              type: "usage",
              usage: {
                inputTokens,
                outputTokens,
                ...(cached > 0 ? { cacheReadTokens: cached } : {}),
                ...(reasoningTokens > 0 ? { reasoningTokens } : {}),
                ...(totalTokens > 0 ? { totalTokens } : {}),
              },
            };
          }
          const stopReason = msg.result?.stopReason;
          finished = true;
          yield {
            type: "finish",
            reason: { kind: stopReason === "max_tokens" ? "max-tokens" : "stop" },
          };
          return;
        }
      }
    }

    if (!finished) {
      for (const out of closeActiveBlock()) yield out;
      if (signal?.aborted) {
        yield {
          type: "finish",
          reason: {
            kind: "aborted",
            failure: { message: "antigravity request aborted by caller", code: "ABORTED" },
          },
        };
      } else {
        yield {
          type: "finish",
          reason: {
            kind: "error",
            failure: {
              message: stderrTail.trim() || "agy acp exited unexpectedly",
              code: "ANTIGRAVITY_ERROR",
            },
          },
        };
      }
    }
  } finally {
    if (signal) signal.removeEventListener("abort", onAbort);
    try {
      child.kill();
    } catch {
      // Ignore cleanup failure.
    }
  }
}
