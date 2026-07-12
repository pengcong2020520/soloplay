import assert from "node:assert/strict";
import test from "node:test";
import { AppError } from "../../lib/http/errors";
import { assertCapabilityForLoaded, requirePlayerPrivateChannel } from "../../lib/game/authorization";
import type { LoadedSession } from "../../lib/game/session";

function loaded(status: string, voting: boolean): LoadedSession {
  return {
    session: { id: "s1", status } as never,
    script: {} as never,
    sessionCharacters: [{ character: { id: "char1" } } as never],
    phases: [{ name: "测试阶段", permissions: { publicChat: true, privateChat: true, clueInspection: false, voting } } as never],
    playerMode: "DETECTIVE",
    currentPhase: 0,
    state: {} as never,
  };
}

test("truth stays locked until completion", () => {
  assert.throws(() => assertCapabilityForLoaded(loaded("IN_PROGRESS", false), "REPLAY"),
    (error) => error instanceof AppError && error.code === "GAME_NOT_COMPLETED");
  assert.doesNotThrow(() => assertCapabilityForLoaded(loaded("COMPLETED", false), "REPLAY"));
});

test("voting is rejected outside voting phase", () => {
  assert.throws(() => assertCapabilityForLoaded(loaded("IN_PROGRESS", false), "VOTE"),
    (error) => error instanceof AppError && error.code === "CAPABILITY_NOT_ALLOWED");
  assert.doesNotThrow(() => assertCapabilityForLoaded(loaded("IN_PROGRESS", true), "VOTE"));
});

test("player cannot forge character-to-character private channels", () => {
  const game = loaded("IN_PROGRESS", false);
  assert.equal(requirePlayerPrivateChannel(game, "char1-player").character.id, "char1");
  assert.throws(() => requirePlayerPrivateChannel(game, "char1-char2"),
    (error) => error instanceof AppError && error.code === "PRIVATE_CHANNEL_FORBIDDEN");
});
