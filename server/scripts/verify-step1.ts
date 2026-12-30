/** Live check of Ananya -> Aditi/Meera with the AI provider in .env. Spends your API credits. */
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AIProvider } from "../src/ai.js";
import { AgentOrchestrator } from "../src/orchestrator.js";
import { OfficeStore } from "../src/store.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const provider = new AIProvider({
  provider: process.env.AI_PROVIDER,
  baseUrl: process.env.AI_BASE_URL,
  apiKey: process.env.AI_API_KEY,
  model: process.env.AI_MODEL,
});
if (!provider.isConfigured) {
  console.error("FAIL: AI provider is not configured. Set AI_BASE_URL, AI_API_KEY and AI_MODEL in .env.");
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), "aq-verify-"));
const store = new OfficeStore(join(dir, "verify.sqlite"));
const orchestrator = new AgentOrchestrator(store, provider, { taskTimeoutMs: 90_000 });

async function settle(ids: string[]) {
  const deadline = Date.now() + 5 * 60_000;
  while (ids.some((id) => ["assigned", "running"].includes(store.getTask(id)!.status))) {
    if (Date.now() > deadline) throw new Error("Timed out waiting for the agents.");
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  return ids.map((id) => store.getTask(id)!);
}

let failure = "";
try {
  orchestrator.start();
  const parent = store.createTask({
    employeeId: "ananya",
    title: "Plan a 60-second Hindi Diwali video",
    description: "Delegate exactly two tasks: the script to aditi and the YouTube metadata to meera.",
    priority: "normal",
    executionMode: "agent",
  });
  const [manager] = await settle([parent.id]);
  console.log(`ananya: ${manager!.status} ${manager!.errorDetails ?? manager!.output?.summary ?? ""}`);
  const approvals = (store.listApprovals() as Array<{ id: string; employeeId: string }>)
    .filter((approval) => ["aditi", "meera"].includes(approval.employeeId));
  if (new Set(approvals.map((approval) => approval.employeeId)).size < 2) {
    throw new Error("Ananya did not propose work for both Aditi and Meera.");
  }
  // This script is the approver, and only inside its temporary database.
  const children = await settle(approvals.map((approval) => store.resolveApproval(approval.id, "approve")!.childTask!.id));
  for (const child of children) {
    console.log(`${child.employeeId}: ${child.status} ${child.errorDetails ?? child.output?.result.slice(0, 300) ?? ""}`);
    if (child.status !== "completed") throw new Error(`${child.employeeId} did not complete.`);
  }
} catch (error) {
  failure = error instanceof Error ? error.message : "Verification failed.";
} finally {
  await orchestrator.stop();
  store.close();
  rmSync(dir, { recursive: true, force: true });
}
console.log(failure ? `FAIL: ${failure}` : "PASS: Ananya delegated to Aditi and Meera and both results were saved.");
process.exit(failure ? 1 : 0);
