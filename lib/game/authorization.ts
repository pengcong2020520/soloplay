import { AppError } from "@/lib/http/errors";
import { GameStatus, PUBLIC_CHANNEL_KEY } from "@/lib/constants";
import { getCurrentPhase, loadSession, type LoadedSession } from "@/lib/game/session";
import { getPrivateChannelKey } from "@/lib/utils";

export type GameCapability =
  | "PUBLIC_CHAT"
  | "PRIVATE_CHAT"
  | "CLUE_ACTION"
  | "ADVANCE_PHASE"
  | "VOTE"
  | "REPLAY"
  | "FEEDBACK";

export async function requireGameCapability(args: {
  sessionId: string;
  userId: string;
  capability: GameCapability;
}): Promise<LoadedSession> {
  const loaded = await loadSession(args.sessionId, args.userId);
  if (!loaded) throw new AppError("SESSION_NOT_FOUND", "未找到会话或你无权访问。", 404);
  assertCapabilityForLoaded(loaded, args.capability);
  return loaded;
}

export function assertCapabilityForLoaded(loaded: LoadedSession, capability: GameCapability): void {
  const phase = getCurrentPhase(loaded);

  if (capability === "REPLAY") {
    if (loaded.session.status !== GameStatus.COMPLETED) {
      throw new AppError("GAME_NOT_COMPLETED", "真相会在游戏完成后揭晓。", 409);
    }
    return;
  }
  if (capability === "FEEDBACK") {
    if (loaded.session.status !== GameStatus.COMPLETED) {
      throw new AppError("GAME_NOT_COMPLETED", "完成本局后才能提交体验反馈。", 409);
    }
    return;
  }
  if (loaded.session.status !== GameStatus.IN_PROGRESS) {
    throw new AppError("GAME_NOT_IN_PROGRESS", "当前游戏未处于进行中。", 409);
  }

  const allowed =
    capability === "PUBLIC_CHAT" ? phase.permissions.publicChat :
    capability === "PRIVATE_CHAT" ? phase.permissions.privateChat :
    capability === "CLUE_ACTION" ? phase.permissions.clueInspection :
    capability === "VOTE" ? phase.permissions.voting :
    capability === "ADVANCE_PHASE";
  if (!allowed) {
    throw new AppError(
      "CAPABILITY_NOT_ALLOWED",
      `当前阶段「${phase.name}」暂不允许此操作。`,
      409,
      { phase: loaded.currentPhase, capability }
    );
  }
}

export function requirePlayerPrivateChannel(loaded: LoadedSession, channelKey: string) {
  if (!channelKey || channelKey === PUBLIC_CHANNEL_KEY) {
    throw new AppError("INVALID_PRIVATE_CHANNEL", "私聊频道无效。", 400);
  }
  const target = loaded.sessionCharacters.find((entry) =>
    getPrivateChannelKey("player", entry.character.id) === channelKey
  );
  if (!target) {
    throw new AppError("PRIVATE_CHANNEL_FORBIDDEN", "你不能访问该私聊频道。", 403);
  }
  return target;
}
