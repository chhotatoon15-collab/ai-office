import type { OfficeStore } from "./store.js";
import { employees } from "./employees.js";

export class ProviderNotConfiguredError extends Error {
  constructor() {
    super("AI provider is not configured. Set AI_BASE_URL, AI_API_KEY, and AI_MODEL on the server.");
    this.name = "ProviderNotConfiguredError";
  }
}

export async function askManager(
  message: string,
  store: OfficeStore,
  config: { baseUrl?: string; apiKey?: string; model?: string },
  fetcher: typeof fetch = fetch,
): Promise<string> {
  const { baseUrl, apiKey, model } = config;
  if (!baseUrl || !apiKey || !model) throw new ProviderNotConfiguredError();

  const employee = employees.find((item) => item.id === "ananya");
  if (!employee) throw new Error("Manager employee configuration is missing.");

  const response = await fetcher(`${baseUrl.replace(/\/+$/, "")}/chat/completions`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model,
      temperature: 0.4,
      messages: [
        {
          role: "system",
          content: `${employee.personality}. ${employee.role}. ${employee.languages.join(", ")} are supported. ${employee.systemInstruction}\n\nVerified office state (JSON): ${JSON.stringify(store.getManagerContext())}`,
        },
        { role: "user", content: message },
      ],
    }),
    signal: AbortSignal.timeout(30_000),
  });
  if (!response.ok) {
    throw new Error(`AI provider returned HTTP ${response.status}.`);
  }
  const data = (await response.json()) as {
    choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
  };
  const content = data.choices?.[0]?.message?.content;
  const answer = typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part) => part.text ?? "").join("")
      : "";
  if (!answer.trim()) throw new Error("AI provider returned an empty manager response.");
  return answer.trim();
}
