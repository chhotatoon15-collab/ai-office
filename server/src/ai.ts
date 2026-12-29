import type { OfficeStore } from "./store.js";
import { employees } from "./employees.js";

type ProviderOptions = {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
};

export type AIProviderName = "openai" | "openai-compatible";

export class ProviderNotConfiguredError extends Error {
  constructor() {
    super("AI provider is not configured. Set AI_BASE_URL, AI_API_KEY, and AI_MODEL on the server.");
    this.name = "ProviderNotConfiguredError";
  }
}

export class AIProviderError extends Error {
  constructor(message: string, readonly retryable: boolean, readonly status?: number) {
    super(message);
    this.name = "AIProviderError";
  }
}

export class AIProvider {
  readonly provider: AIProviderName | "unsupported";
  readonly model: string | undefined;
  readonly #baseUrl: string | undefined;
  readonly #apiKey: string | undefined;
  readonly #fetch: typeof fetch;
  readonly #baseUrlValid: boolean;

  constructor(options: ProviderOptions, fetcher: typeof fetch = fetch) {
    const requestedProvider = options.provider?.trim() || "openai-compatible";
    this.provider = requestedProvider === "openai" || requestedProvider === "openai-compatible"
      ? requestedProvider
      : "unsupported";
    this.model = options.model?.trim() || undefined;
    this.#baseUrl = options.baseUrl?.trim().replace(/\/+$/, "")
      || (this.provider === "openai" ? "https://api.openai.com/v1" : undefined);
    this.#apiKey = options.apiKey?.trim() || undefined;
    this.#fetch = fetcher;
    this.#baseUrlValid = this.isSecureBaseUrl(this.#baseUrl);
  }

  get isConfigured() {
    return this.provider !== "unsupported"
      && this.#baseUrlValid
      && Boolean(this.#baseUrl && this.#apiKey && this.model);
  }

  get configurationStatus() {
    if (this.provider === "unsupported" || (this.#baseUrl && !this.#baseUrlValid)) return "invalid_config";
    return this.isConfigured ? "configured" : "not_configured";
  }

  private isSecureBaseUrl(baseUrl: string | undefined) {
    if (!baseUrl) return false;
    try {
      const url = new URL(baseUrl);
      if (url.username || url.password || url.search || url.hash) return false;
      if (url.protocol === "https:") return true;
      return url.protocol === "http:"
        && ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
    } catch {
      return false;
    }
  }

  async complete(
    system: string,
    user: string,
    options: { signal?: AbortSignal; json?: boolean } = {},
  ): Promise<string> {
    if (!this.isConfigured || !this.#baseUrl || !this.#apiKey || !this.model) {
      throw new ProviderNotConfiguredError();
    }

    let response: Response;
    try {
      response = await this.#fetch(`${this.#baseUrl}/chat/completions`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${this.#apiKey}`,
        },
        body: JSON.stringify({
          model: this.model,
          temperature: 0.3,
          ...(options.json ? { response_format: { type: "json_object" } } : {}),
          messages: [
            { role: "system", content: system },
            { role: "user", content: user },
          ],
        }),
        signal: options.signal ?? AbortSignal.timeout(30_000),
      });
    } catch (error) {
      if (error instanceof ProviderNotConfiguredError) throw error;
      throw new AIProviderError(
        options.signal?.aborted ? "AI provider request was cancelled or timed out." : "Could not reach the AI provider.",
        true,
      );
    }

    if (!response.ok) {
      const retryable = response.status === 408 || response.status === 409
        || response.status === 429 || response.status >= 500;
      throw new AIProviderError(`AI provider returned HTTP ${response.status}.`, retryable, response.status);
    }

    let data: {
      choices?: Array<{ message?: { content?: string | Array<{ text?: string }> } }>;
    };
    try {
      data = await response.json() as typeof data;
    } catch {
      throw new AIProviderError("AI provider returned invalid JSON.", true, response.status);
    }
    const content = data.choices?.[0]?.message?.content;
    const answer = typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((part) => part.text ?? "").join("")
        : "";
    if (!answer.trim()) throw new AIProviderError("AI provider returned an empty response.", true, response.status);
    return answer.trim();
  }
}

export async function askManager(message: string, store: OfficeStore, provider: AIProvider): Promise<string> {
  const employee = employees.find((item) => item.id === "ananya");
  if (!employee) throw new Error("Manager employee configuration is missing.");
  const context = store.getManagerContext();
  return provider.complete(
    `${employee.personality}. ${employee.role}. ${employee.languages.join(", ")} are supported. ${employee.systemInstruction}

Use only this verified office state. Clearly distinguish finished work from pending tasks, failures, and work awaiting approval. Never state that an employee completed work unless the stored status and result confirm it.

Verified office state (JSON): ${JSON.stringify(context)}`,
    message,
  );
}
