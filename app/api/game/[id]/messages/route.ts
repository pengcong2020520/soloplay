import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/db/prisma";
import { PUBLIC_CHANNEL_KEY } from "@/lib/constants";
import { assertSessionOwner } from "@/lib/auth/current-user";
import { loadSession } from "@/lib/game/session";
import { requirePlayerPrivateChannel } from "@/lib/game/authorization";
import { errorResponse } from "@/lib/http/errors";

export const dynamic = "force-dynamic";

export async function GET(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  const auth = await assertSessionOwner(params.id);
  if (!auth.ok) return NextResponse.json({ error: auth.reason }, { status: 403 });

  const { searchParams } = new URL(req.url);
  const channelKey = searchParams.get("channelKey") ?? PUBLIC_CHANNEL_KEY;

  // 进行中只允许玩家自己的 1:1 私聊；角色间密谈仅在完成后的复盘公开。
  if (channelKey !== PUBLIC_CHANNEL_KEY) {
    const loaded = await loadSession(params.id, auth.userId);
    if (!loaded) return NextResponse.json({ error: "未找到会话" }, { status: 404 });
    try {
      requirePlayerPrivateChannel(loaded, channelKey);
    } catch (error) {
      return errorResponse(error);
    }
  }

  // 公共视图：公共频道 + DM 广播 + DM 给玩家的提示
  const where =
    channelKey === PUBLIC_CHANNEL_KEY
      ? {
          sessionId: params.id,
          isVisible: true,
          channelType: { in: ["PUBLIC", "DM_BROADCAST", "DM_HINT"] },
        }
      : {
          sessionId: params.id,
          isVisible: true,
          channelType: "PRIVATE",
          channelKey,
        };

  const messages = await prisma.message.findMany({
    where,
    orderBy: { createdAt: "asc" },
  });

  return NextResponse.json({
    messages: messages.map((m) => ({
      id: m.id,
      channelType: m.channelType,
      channelKey: m.channelKey,
      senderType: m.senderType,
      senderId: m.senderId,
      senderName: m.senderName,
      content: m.content,
      phase: m.phase,
      createdAt: m.createdAt.toISOString(),
      metadata: parseMetadata(m.metadata),
    })),
  });
}

function parseMetadata(value: string | null) {
  if (!value) return null;
  try {
    const parsed = JSON.parse(value) as unknown;
    return parsed && typeof parsed === "object" && !Array.isArray(parsed)
      ? (parsed as Record<string, any>)
      : null;
  } catch {
    return null;
  }
}
