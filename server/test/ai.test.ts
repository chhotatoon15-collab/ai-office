import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIProvider, AIProviderError, askManager, ProviderNotConfiguredError } from "../src/ai.js";
import { OfficeStore } from "../src/store.js";

describe("manager provider adapter", () => {
  it("sends verified office state to the configured provider and returns its response", async () => {
    const store = new OfficeStore(":memory:");
    let requestBody = "";
    let requestUrl = "";
    let authorization = "";
    try {
      const provider = new AIProvider(
        { baseUrl: "https://llm.example/v1/", apiKey: "test-key", model: "test-model" },
        async (input, init) => {
          requestUrl = String(input);
          requestBody = String(init?.body);
          authorization = new Headers(init?.headers).get("authorization") ?? "";
          return new Response(JSON.stringify({
            choices: [{ message: { content: "There are ten registered employee profiles." } }],
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        },
      );
      const answer = await askManager(
        "How many employees are in the office?",
        store,
        provider,
      );
      assert.equal(answer, "There are ten registered employee profiles.");
      assert.equal(requestUrl, "https://llm.example/v1/chat/completions");
      assert.equal(authorization, "Bearer test-key");
      const payload = JSON.parse(requestBody) as { messages: Array<{ role: string; content: string }> };
      assert.equal(payload.messages[0]?.role, "system");
      assert.match(payload.messages[0]?.content ?? "", /"employees":10/);
      assert.equal(payload.messages[1]?.content, "How many employees are in the office?");
    } finally {
      store.close();
    }
  });

  it("classifies retryable provider failures without leaking response bodies", async () => {
    const provider = new AIProvider(
      { baseUrl: "https://llm.example/v1", apiKey: "secret", model: "test-model" },
      async () => new Response("sensitive provider detail", { status: 503 }),
    );
    await assert.rejects(
      provider.complete("system", "user"),
      (error: unknown) => error instanceof AIProviderError
        && error.retryable
        && error.status === 503
        && !error.message.includes("sensitive"),
    );
  });

  it("refuses requests until all server-side provider settings exist", async () => {
    const provider = new AIProvider({});
    assert.equal(provider.isConfigured, false);
    await assert.rejects(provider.complete("system", "user"), ProviderNotConfiguredError);
  });
});
