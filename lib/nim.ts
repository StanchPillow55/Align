import { z } from "zod";

const DEFAULT_BASE_URL = "https://integrate.api.nvidia.com";
const DEFAULT_MODEL = "nvidia/llama-3.1-nemotron-nano-8b-v1";

/**
 * Ask Nemotron for JSON that matches `schema`. Throws if the reply is cut off
 * or does not match, so callers never have to repair it.
 */
export async function callNim<T extends z.ZodType>(
  name: string,
  schema: T,
  systemPrompt: string,
  userPrompt: string,
  maxTokens: number
): Promise<z.infer<T>> {
  const apiKey = process.env.NIM_API_KEY;
  if (!apiKey) throw new Error("NIM_API_KEY is not set");

  const res = await fetch(
    `${process.env.NIM_BASE_URL || DEFAULT_BASE_URL}/v1/chat/completions`,
    {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${apiKey}`,
      },
      body: JSON.stringify({
        model: process.env.NIM_MODEL || DEFAULT_MODEL,
        temperature: 0.2,
        max_tokens: maxTokens,
        // Keep the token budget for the answer, not for reasoning
        chat_template_kwargs: { enable_thinking: false },
        response_format: {
          type: "json_schema",
          json_schema: { name, schema: z.toJSONSchema(schema), strict: true },
        },
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userPrompt },
        ],
      }),
    }
  );
  if (!res.ok) throw new Error(`NIM ${res.status}: ${await res.text()}`);

  const choice = (await res.json())?.choices?.[0];
  if (choice?.finish_reason === "length") {
    throw new Error("The model's answer was cut off. Try fewer commitments.");
  }
  // Servers that ignore response_format may still wrap the JSON in these
  const text = String(choice?.message?.content ?? "")
    .replace(/<think>[\s\S]*?<\/think>/gi, "")
    .trim()
    .replace(/^```(?:json)?\s*|\s*```$/gi, "");

  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    throw new Error("The model did not return JSON");
  }
  const result = schema.safeParse(json);
  if (!result.success) {
    throw new Error(`The model's answer has the wrong shape: ${z.prettifyError(result.error)}`);
  }
  return result.data;
}
