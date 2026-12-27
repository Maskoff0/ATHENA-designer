import type { ToolDef } from "./tools";

export interface AgentMessage {
  role: "system" | "user" | "assistant" | "tool";
  content?: string | null;
  tool_calls?: Array<{
    id: string;
    type: "function";
    function: { name: string; arguments: string };
  }>;
  tool_call_id?: string;
}

export type AgentEvent =
  | { type: "text"; text: string }
  | { type: "tool_call"; tool: string; args: any }
  | { type: "tool_result"; tool: string; result: any }
  | { type: "tool_error"; tool: string; error: string };

export interface OpenRouterToolParam {
  type: "function";
  function: {
    name: string;
    description: string;
    parameters: Record<string, unknown>;
  };
}

export async function callOpenRouter({
  messages,
  tools,
}: {
  messages: AgentMessage[];
  tools: OpenRouterToolParam[];
}): Promise<any> {
  const apiKey = process.env.OPEN_ROUTER_API_KEY;
  if (!apiKey) {
    throw new Error("OPEN_ROUTER_API_KEY is not configured");
  }
  const baseUrl = process.env.OPEN_ROUTER_BASE_URL ?? "https://openrouter.ai/api/v1";
  const model = process.env.OPEN_ROUTER_DEFAULT_MODEL ?? "meta-llama/llama-3.1-8b-instruct";
  const res = await fetch(`${baseUrl}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({ model, messages, tools, tool_choice: "auto" }),
  });
  if (!res.ok) {
    const text = await res.text();
    throw new Error(`OpenRouter request failed: ${res.status} ${text}`);
  }
  return res.json();
}

export interface RunAgentOptions {
  messages: AgentMessage[];
  tools: ToolDef[];
  userId: string;
  maxSteps?: number;
}

function validToolCallArgs(argsStr: unknown): string {
  if (typeof argsStr !== "string" || argsStr.trim() === "") return "{}";
  try {
    const parsed = JSON.parse(argsStr);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return argsStr;
  } catch {
    // not valid JSON; fall through
  }
  return "{}";
}

export async function runAgent({
  messages,
  tools,
  userId,
  maxSteps = 8,
}: RunAgentOptions): Promise<AgentEvent[]> {
  const events: AgentEvent[] = [];
  let current: AgentMessage[] = messages.map((m) => ({ ...m }));

  for (let step = 0; step < maxSteps; step++) {
    const res = await callOpenRouter({
      messages: current,
      tools: tools.map((t) => ({
        type: "function",
        function: {
          name: t.name,
          description: t.description,
          parameters: t.jsonSchema,
        },
      })),
    });
    const msg = res?.choices?.[0]?.message;
    if (!msg) {
      throw new Error("Empty response from model");
    }

    if (msg.tool_calls && msg.tool_calls.length > 0) {
      const toolCalls = msg.tool_calls.map((tc: any) => ({
        ...tc,
        function: {
          ...(tc.function ?? {}),
          arguments: validToolCallArgs(tc.function?.arguments),
        },
      }));
      current.push({
        role: "assistant",
        content: msg.content ?? null,
        tool_calls: toolCalls,
      });

      for (const tc of toolCalls) {
        const toolName = tc.function?.name;
        const argsStr = tc.function?.arguments ?? "{}";
        let args: any = {};
        try {
          args = JSON.parse(argsStr);
        } catch {
          args = {};
        }

        const toolDef = tools.find((t) => t.name === toolName);
        if (!toolDef) {
          events.push({
            type: "tool_error",
            tool: toolName ?? "unknown",
            error: `Unknown tool ${toolName}`,
          });
          current.push({
            role: "tool",
            content: JSON.stringify({ ok: false, error: `Unknown tool ${toolName}` }),
            tool_call_id: tc.id,
          });
          continue;
        }

        const parsed = toolDef.schema.safeParse(args);
        if (!parsed.success) {
          const errMsg = parsed.error.issues
            .map((i) => `${i.path.join(".")}: ${i.message}`)
            .join("; ");
          events.push({ type: "tool_error", tool: toolName, error: errMsg });
          current.push({
            role: "tool",
            content: JSON.stringify({ ok: false, error: errMsg }),
            tool_call_id: tc.id,
          });
          continue;
        }

        events.push({ type: "tool_call", tool: toolName, args: parsed.data });

        let result: any;
        try {
          result = await toolDef.execute(parsed.data, { userId });
        } catch (err: any) {
          result = { ok: false, error: err?.message ?? String(err) };
        }

        events.push({ type: "tool_result", tool: toolName, result });

        current.push({
          role: "tool",
          content: JSON.stringify(result),
          tool_call_id: tc.id,
        });
      }
      continue;
    }

    if (msg.content) {
      events.push({ type: "text", text: msg.content });
    }
    break;
  }

  return events;
}
