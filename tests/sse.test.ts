import assert from "node:assert/strict";
import test from "node:test";
import { sseResponse } from "../lib/sse";

test("cancelled SSE streams ignore late producer events", async () => {
  let continueProducer!: () => void;
  let producerFinished!: () => void;
  const gate = new Promise<void>((resolve) => { continueProducer = resolve; });
  const finished = new Promise<void>((resolve) => { producerFinished = resolve; });
  const response = sseResponse(async (send) => {
    send({ type: "DM_HINT", content: "first" });
    await gate;
    send({ type: "DM_HINT", content: "late" });
    producerFinished();
  });

  const reader = response.body?.getReader();
  assert.ok(reader);
  const first = await reader.read();
  assert.equal(first.done, false);
  await reader.cancel("player-priority");
  continueProducer();
  await finished;
});
