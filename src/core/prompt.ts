import type { AgentToolDef, MemoryMessage } from "./types";
import { z } from "zod";

export async function buildReActSystemPrompt(
  systemPrompt: string,
  tools: AgentToolDef[]
): Promise<string> {
  const toolDocs = await Promise.all(
    tools.map(async (t) => {
      const schema = await zodToJsonSchema(t.schema);
      return `### ${t.name}\n${t.description}\nInput schema (JSON): ${JSON.stringify(schema, null, 2)}`;
    })
  );

  return `${systemPrompt}

---

## Instructions

You have access to tools. When you need to perform an action, use the provided tools. When you have completed the task, use the __FINAL_ANSWER__ tool with your final response.

---

## Available Tools

${toolDocs.join("\n\n") || "No tools available."}
`;
}

export function buildMessagesPayload(
  history: MemoryMessage[],
  systemPrompt: string
): Array<{ role: "system" | "user" | "assistant"; content: string }> {
  const messages: Array<{ role: "system" | "user" | "assistant"; content: string }> = [
    { role: "system", content: systemPrompt },
  ];

  for (const msg of history) {
    if (msg.role === "system") {
      messages.push({ role: "assistant", content: msg.content });
    } else if (msg.role === "user") {
      messages.push({ role: "user", content: msg.content });
    } else if (msg.role === "assistant" || msg.role === "tool") {
      messages.push({ role: "assistant", content: msg.content });
    }
  }

  return messages;
}

async function zodToJsonSchema(schema: any): Promise<Record<string, unknown>> {
  try {
    const { zodToJsonSchema: convert } = await import("zod-to-json-schema");
    return convert(schema, { $refStrategy: "none" });
  } catch {
    return extractZodShape(schema);
  }
}

function extractZodShape(schema: any): Record<string, unknown> {
  if (!schema || !schema._def) return {};
  const typeName = schema._def.typeName as string;

  switch (typeName) {
    case "ZodObject": {
      const shape = schema._def.shape?.() ?? {};
      const properties: Record<string, unknown> = {};
      const required: string[] = [];
      for (const [key, val] of Object.entries(shape)) {
        properties[key] = extractZodShape(val);
        if (!(val as any)._def?.isOptional?.()) required.push(key);
      }
      return { type: "object", properties, required };
    }
    case "ZodString":
      return { type: "string", description: schema._def.description };
    case "ZodNumber":
      return { type: "number", description: schema._def.description };
    case "ZodBoolean":
      return { type: "boolean" };
    case "ZodArray": {
      const items = extractZodShape(schema._def.type);
      return { type: "array", items };
    }
    case "ZodOptional":
      return extractZodShape(schema._def.innerType);
    case "ZodNullable":
      return { ...extractZodShape(schema._def.type), nullable: true };
    case "ZodDefault": {
      const inner = extractZodShape(schema._def.innerType);
      return { ...inner, default: schema._def.defaultValue?.() };
    }
    case "ZodEnum":
      return { type: "string", enum: schema._def.values, description: schema._def.description };
    case "ZodLiteral":
      return { type: schema._def.value instanceof String ? "string" : typeof schema._def.value, const: schema._def.value };
    case "ZodUnion":
    case "ZodDiscriminatedUnion":
      return {
        type: "string",
        description: schema._def.description ?? `One of: ${schema._def.options?.map((o: any) => extractZodShape(o))?.map((s: any) => JSON.stringify(s))?.join(" | ") ?? "unknown"}`,
      };
    case "ZodIntersection":
      return { type: "object", description: schema._def.description };
    case "ZodRecord":
      return { type: "object", additionalProperties: extractZodShape(schema._def.valueType) };
    case "ZodTuple": {
      const items = (schema._def.items ?? []).map((s: any) => extractZodShape(s));
      return { type: "array", prefixItems: items, minItems: items.length, maxItems: items.length };
    }
    case "ZodEffects":
      return extractZodShape(schema._def.schema);
    case "ZodLazy":
      return extractZodShape(schema._def.getter());
    default:
      return {};
  }
}
