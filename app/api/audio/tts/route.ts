import { NextRequest, NextResponse } from "next/server";
import { buildRoleSpeechOptions, synthesizeSpeech } from "@/lib/step-audio";
import { resolveUserId } from "@/lib/auth/current-user";
import { readJson } from "@/lib/http/body";
import { AppError } from "@/lib/http/errors";
import { enforceRateLimit } from "@/lib/http/rate-limit";
import { z } from "zod";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function POST(req: NextRequest) {
  try {
    const userId = await resolveUserId();
    await enforceRateLimit({ key: userId, bucket: "audio-tts", limit: 40, windowSec: 60 });
    const body = await readJson(req, z.object({
      text: z.string().trim().min(1).max(1200),
      senderType: z.string().max(40).optional(),
      senderName: z.string().max(80).optional(),
      gender: z.string().max(40).optional(),
      occupation: z.string().max(120).optional(),
      publicProfile: z.string().max(1000).optional(),
      voice: z.string().max(120).optional(),
    }), 8 * 1024);
    const text = body.text;
    const options = buildRoleSpeechOptions({
      text,
      senderType: typeof body.senderType === "string" ? body.senderType : undefined,
      senderName: typeof body.senderName === "string" ? body.senderName : undefined,
      gender: typeof body.gender === "string" ? body.gender : undefined,
      occupation: typeof body.occupation === "string" ? body.occupation : undefined,
      publicProfile: typeof body.publicProfile === "string" ? body.publicProfile : undefined,
      voice: typeof body.voice === "string" ? body.voice : undefined,
    });
    const audio = await synthesizeSpeech(options);

    return new NextResponse(audio, {
      headers: {
        "Content-Type": "audio/mpeg",
        "Cache-Control": "no-store",
        "X-Step-TTS-Voice": options.voice,
      },
    });
  } catch (err) {
    const status = err instanceof AppError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message || "TTS 生成失败" }, { status });
  }
}
