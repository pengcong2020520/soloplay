import assert from "node:assert/strict";
import test from "node:test";
import { splitTtsText } from "../components/game/tts-playback";
import { planPublicResponders } from "../lib/game/conversation-director";
import { shouldYieldGroupDiscussion } from "../lib/game/turn";
import { isControlledAbortError } from "../lib/client/sse-client";
import type { LoadedSession } from "../lib/game/session";

function loaded(): LoadedSession {
  return {
    session: { id: "session-1", status: "IN_PROGRESS" } as never,
    script: {} as never,
    sessionCharacters: [
      { assignedTo: "AI", character: { id: "lin", name: "林晚" } } as never,
      { assignedTo: "AI", character: { id: "shen", name: "沈明远" } } as never,
      { assignedTo: "AI", character: { id: "chen", name: "陈默" } } as never,
    ],
    phases: [
      {
        name: "自由交流阶段",
        description: "玩家与角色自由讨论案情",
        dmTriggers: [],
        advanceConditions: [],
        permissions: { publicChat: true, privateChat: true, clueInspection: false, voting: false },
      } as never,
    ],
    playerMode: "DETECTIVE",
    currentPhase: 0,
    state: {} as never,
  };
}

test("a directly addressed character responds first", () => {
  const plan = planPublicResponders(loaded(), "林晚，请说明昨夜一点到三点在哪里？");
  assert.equal(plan.responders[0]?.id, "lin");
  assert.equal(plan.reason, "direct address");
});

test("background discussion yields only after the current turn", () => {
  assert.equal(shouldYieldGroupDiscussion(0, true, true), false);
  assert.equal(shouldYieldGroupDiscussion(1, true, true), true);
  assert.equal(shouldYieldGroupDiscussion(1, false, true), false);
  assert.equal(shouldYieldGroupDiscussion(1, true, false), false);
});

test("TTS segmentation preserves the complete text", () => {
  const text = "第一句需要完整保留。第二句也不能因为语音限制被截断！第三句继续提供案情细节？";
  const segments = splitTtsText(text, 16);
  assert.ok(segments.length > 1);
  assert.equal(segments.join(""), text);
  assert.ok(segments.every((segment) => segment.length <= 16));
});

test("AbortError is treated as controlled player-priority cancellation", () => {
  assert.equal(isControlledAbortError(new DOMException("cancelled", "AbortError")), true);
  assert.equal(isControlledAbortError(new Error("network failed")), false);
});
