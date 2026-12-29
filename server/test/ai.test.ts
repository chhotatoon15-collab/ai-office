import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { askManager } from "../src/ai.js";
import { OfficeStore } from "../src/store.js";

describe("manager provider adapter", () => {
  it("sends verified office state to the configured provider and returns its response", async () => {
    const store = new OfficeStore(":memory:");
    let requestBody = "";
    let requestUrl = "";
    try {
      const answer = await askManager(
        "How many employees are in the office?",
        store,
        { baseUrl: "https://llm.example/v1/", apiKey: "test-key", model: "test-model" },
        async (input, init) => {
          requestUrl = String(input);
          requestBody = String(init?.body);
          return new Response(JSON.stringify({
            choices: [{ message: { content: "There are ten registered employee profiles." } }],
          }), { status: 200, headers: { "Content-Type": "application/json" } });
        },
      );
      assert.equal(answer, "There are ten registered employee profiles.");
      assert.equal(requestUrl, "https://llm.example/v1/chat/completions");
      const payload = JSON.parse(requestBody) as { messages: Array<{ role: string; content: string }> };
      assert.equal(payload.messages[0]?.role, "system");
      assert.match(payload.messages[0]?.content ?? "", /"employees":10/);
      assert.equal(payload.messages[1]?.content, "How many employees are in the office?");
    } finally {
      store.close();
    }
  });
});
