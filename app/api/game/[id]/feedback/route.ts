import { NextRequest, NextResponse } from "next/server";
import { submitFeedback, type FeedbackInput } from "@/lib/game/feedback";
import { resolveUserId } from "@/lib/auth/current-user";
import { requireGameCapability } from "@/lib/game/authorization";
import { readJson } from "@/lib/http/body";
import { errorResponse } from "@/lib/http/errors";
import { z } from "zod";

export async function POST(req: NextRequest, props: { params: Promise<{ id: string }> }) {
  const params = await props.params;
  try {
    const userId = await resolveUserId();
    await requireGameCapability({ sessionId: params.id, userId, capability: "FEEDBACK" });
    const feedback = await readJson(req, z.object({
      rating: z.number().int().min(1).max(5),
      favoriteElements: z.array(z.string().max(80)).max(12).default([]),
      difficultyFeel: z.enum(["TOO_EASY", "JUST_RIGHT", "BIT_HARD", "TOO_HARD"]).optional(),
      wantMore: z.boolean().optional(),
      comment: z.string().trim().max(2000).optional(),
    }), 16 * 1024) as FeedbackInput;
    const result = await submitFeedback(params.id, feedback);
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    return errorResponse(err);
  }
}
