import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { AIProvider } from "../src/ai.js";
import { createApp } from "../src/app.js";
import { selectNextSpeaker } from "../src/meetings.js";
import { OfficeStore } from "../src/store.js";
import { VoiceEngine, approximateVisemesFromText } from "../src/voice.js";

describe("Voice Engine & Lip-Sync timing", () => {
  it("never claims server audio was generated when no TTS credentials are set", async () => {
    const engine = new VoiceEngine({});
    const result = await engine.synthesize({ text: "Namaste team", provider: "openai" });
    assert.equal(result.available, false);
    assert.equal(result.provider, "unavailable");
    assert.ok(result.visemes.length > 0);
    assert.equal(result.lipSyncMode, "text_timing_approximation");
  });

  it("generates viseme frames for English and Devanagari Hindi text", () => {
    const en = approximateVisemesFromText("Hello Aquantix!", 1.0);
    const hi = approximateVisemesFromText("नमस्ते टीम!", 1.0);
    assert.ok(en.visemes.length > 2);
    assert.ok(hi.visemes.length > 2);
    assert.ok(en.estimatedDurationMs > 200);
  });
});

describe("Live Meeting Coordinator & Intelligence", () => {
  it("routes turns intelligently by mention, role topic, and round-robin", () => {
    const all = ["ananya", "aarav", "siya", "kabir", "meera", "rohan"];
    assert.equal(selectNextSpeaker("Kabir what do you think of the cover?", all, "ananya"), "kabir");
    assert.equal(selectNextSpeaker("Check the YouTube SEO tags and chapters", all, "ananya"), "meera");
    assert.equal(selectNextSpeaker("Check audio silence in the footage", all, "meera"), "siya");
  });

  it("persists meeting transcript, generates summary, and gates action items behind user approval", async () => {
    const store = new OfficeStore(":memory:");
    let callNum = 0;
    const provider = new AIProvider(
      { baseUrl: "https://llm.example/v1", apiKey: "test-key", model: "test-model" },
      async () => {
        callNum += 1;
        if (callNum === 1) {
          return new Response(JSON.stringify({
            choices: [{ message: { content: "Namaste! No tasks are completed yet. Meera can review the SEO draft next." } }],
          }), { status: 200 });
        }
        return new Response(JSON.stringify({
          choices: [{
            message: {
              content: JSON.stringify({
                summary: "Reviewed office status and agreed Meera will audit SEO.",
                decisions: ["Meera audits SEO draft"],
                actionItems: [{ employeeId: "meera", title: "Audit SEO draft", description: "Check title and tags", deadline: "2026-12-31" }],
                unresolvedIssues: ["Social accounts not yet connected"],
                employeeReports: [{ employeeId: "ananya", note: "Reported zero completed tasks." }],
              }),
            },
          }],
        }), { status: 200 });
      },
    );
    const app = createApp({ store, provider });
    const server = app.listen(0, "127.0.0.1");
    await new Promise<void>((r) => server.once("listening", r));
    const addr = server.address();
    assert.ok(addr && typeof addr !== "string");
    const base = `http://127.0.0.1:${addr.port}`;

    try {
      const created = await fetch(`${base}/api/meetings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          title: "Morning Sync",
          meetingType: "morning",
          participantIds: ["ananya", "meera"],
          language: "hinglish",
          recordingConsent: true,
        }),
      }).then((r) => r.json()) as { id: string; recordingConsent: boolean };
      assert.equal(created.recordingConsent, true);

      const turnRes = await fetch(`${base}/api/meetings/${created.id}/messages`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ message: "Ananya status batao" }),
      });
      assert.equal(turnRes.status, 201);
      const turn = await turnRes.json() as { replyMessage: { speakerId: string } };
      assert.equal(turn.replyMessage.speakerId, "ananya");

      const ended = await fetch(`${base}/api/meetings/${created.id}/end`, { method: "POST" }).then((r) => r.json()) as {
        status: string;
        actionItems: Array<{ id: string; approved: boolean }>;
      };
      assert.equal(ended.status, "ended");
      assert.equal(ended.actionItems.length, 1);
      // Must NOT auto-create tasks before explicit user approval!
      assert.equal(store.listTasks().length, 0);

      const approveRes = await fetch(`${base}/api/meetings/${created.id}/action-items/${ended.actionItems[0]!.id}/approve`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ title: "Audit SEO draft", employeeId: "meera" }),
      });
      assert.equal(approveRes.status, 201);
      assert.equal(store.listTasks().length, 1);
      assert.equal(store.listTasks()[0]?.employeeId, "meera");
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
      store.close();
    }
  });
});
