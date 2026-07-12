import { NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { getCurrentUser, resolveGuestUserId } from "@/lib/auth/current-user";

export const dynamic = "force-dynamic";

/** 查询当前可认领的游客数据量（登录后用于决定是否提示认领）。 */
export async function GET() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ scripts: 0, sessions: 0 });
  }
  const guestUserId = await resolveGuestUserId();
  const [scripts, sessions] = await prisma.$transaction([
    prisma.script.count({ where: { userId: guestUserId } }),
    prisma.gameSession.count({ where: { userId: guestUserId } }),
  ]);
  return NextResponse.json({ scripts, sessions });
}

/**
 * 游客数据认领：把游客账号 local-user 名下的剧本与游戏会话归属到当前登录用户。
 * 仅已登录用户可调用；把 Script.userId / GameSession.userId 从 local-user 改为当前用户。
 *
 * 注意：local-user 是本机所有游客共享的账号，认领是「把本机游客积累的数据搬到我的账号」的显式操作。
 */
export async function POST() {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ error: "请先登录" }, { status: 401 });
  }
  const guestUserId = await resolveGuestUserId();

  // 把 local-user 名下的剧本与会话改归当前用户
  const [scripts, sessions] = await prisma.$transaction([
    prisma.script.updateMany({
      where: { userId: guestUserId },
      data: { userId: user.id },
    }),
    prisma.gameSession.updateMany({
      where: { userId: guestUserId },
      data: { userId: user.id },
    }),
  ]);

  return NextResponse.json({
    ok: true,
    claimedScripts: scripts.count,
    claimedSessions: sessions.count,
  });
}
