import { cookies } from "next/headers";
import { prisma } from "@/lib/db/prisma";
import {
  GUEST_COOKIE,
  SESSION_COOKIE,
  createGuestToken,
  guestCookieOptions,
  verifyGuestToken,
  verifySessionToken,
} from "@/lib/auth/session";

/** 旧数据兼容入口；新访客不再共享 local-user。 */
export async function ensureGuestUser(guestId: string): Promise<string> {
  const userId = `guest-${guestId}`;
  await prisma.user.upsert({
    where: { id: userId },
    update: {},
    create: {
      id: userId,
      email: `${guestId}@guest.soloplay.local`,
      name: "游客玩家",
    },
  });
  return userId;
}

/**
 * 解析签名 cookie 并对账 DB，返回已登录用户（含 id/email/name）或 null。
 * 吊销在此生效：cookie 里的 tokenVersion 与 DB 中 User.tokenVersion 不一致 → 视为失效。
 */
async function resolveSessionUser() {
  const cookieStore = await cookies();
  const token = cookieStore.get(SESSION_COOKIE)?.value;
  const parsed = verifySessionToken(token);
  if (!parsed) return null;
  const user = await prisma.user.findUnique({
    where: { id: parsed.uid },
    select: { id: true, email: true, name: true, tokenVersion: true },
  });
  if (!user) return null; // 用户已被删除
  if (user.tokenVersion !== parsed.tv) return null; // 会话已被吊销（登出所有设备）
  return user;
}

export async function resolveGuestUserId(): Promise<string> {
  const cookieStore = await cookies();
  let token = cookieStore.get(GUEST_COOKIE)?.value;
  let guestId = verifyGuestToken(token);
  if (!guestId) {
    token = createGuestToken();
    guestId = verifyGuestToken(token);
    if (!guestId) throw new Error("无法创建游客身份");
    cookieStore.set(GUEST_COOKIE, token, guestCookieOptions());
  }
  return ensureGuestUser(guestId);
}

/**
 * 解析当前请求的用户 id：
 * 1. 有有效签名 cookie、用户存在、tokenVersion 匹配 → 返回该 userId；
 * 2. 否则回退到游客账号 local-user（保持免登录可玩、旧数据不丢）。
 *
 * 平滑过渡的核心：已登录走自己的数据，未登录访客仍走 local-user。
 */
export async function resolveUserId(): Promise<string> {
  const user = await resolveSessionUser();
  if (user) return user.id;
  return resolveGuestUserId();
}

/**
 * 校验某游戏会话是否属于当前用户。
 * 返回 { ok, userId, session }。用于不经 loadSession 的路由（start/replay/recommend/feedback/messages）。
 */
export async function assertSessionOwner(sessionId: string) {
  const userId = await resolveUserId();
  const session = await prisma.gameSession.findUnique({ where: { id: sessionId } });
  if (!session) return { ok: false as const, userId, session: null, reason: "未找到会话" };
  if (session.userId !== userId)
    return { ok: false as const, userId, session: null, reason: "无权访问该会话" };
  return { ok: true as const, userId, session };
}

/** 是否为已登录（非游客）用户。返回 { id, email, name } 或 null。 */
export async function getCurrentUser() {
  const user = await resolveSessionUser();
  if (!user) return null;
  return { id: user.id, email: user.email, name: user.name };
}
