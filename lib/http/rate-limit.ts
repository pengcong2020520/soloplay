import { createHash } from "node:crypto";
import { prisma } from "@/lib/db/prisma";
import { AppError } from "@/lib/http/errors";

export async function enforceRateLimit(args: {
  key: string;
  bucket: string;
  limit: number;
  windowSec: number;
}) {
  const now = Date.now();
  const windowStart = Math.floor(now / (args.windowSec * 1000)) * args.windowSec * 1000;
  const resetAt = new Date(windowStart + args.windowSec * 1000);
  const id = createHash("sha256")
    .update(`${args.bucket}:${args.key}:${windowStart}`)
    .digest("hex");
  const row = await prisma.rateLimitBucket.upsert({
    where: { id },
    create: { id, count: 1, resetAt },
    update: { count: { increment: 1 } },
  });
  if (row.count > args.limit) {
    const retryAfterSec = Math.max(1, Math.ceil((resetAt.getTime() - now) / 1000));
    throw new AppError(
      "RATE_LIMITED",
      `操作过于频繁，请 ${retryAfterSec} 秒后再试。`,
      429,
      { retryAfterSec }
    );
  }
}

export function requestFingerprint(request: Request): string {
  const forwarded = request.headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
  const agent = request.headers.get("user-agent") || "unknown";
  return createHash("sha256").update(`${forwarded}:${agent}`).digest("hex");
}
