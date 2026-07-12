import { NextRequest, NextResponse } from "next/server";
import { transcribePcm16 } from "@/lib/step-audio";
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
    await enforceRateLimit({ key: userId, bucket: "audio-asr", limit: 12, windowSec: 60 });
    const body = await readJson(req, z.object({
      audioBase64: z.string().min(1).max(7_100_000),
      sampleRate: z.number().int().min(8000).max(48000).default(16000),
      language: z.string().min(2).max(12).default("zh"),
    }), 7_200_000);
    const audioBase64 = body.audioBase64;
    const sampleRate = body.sampleRate;
    const language = body.language;
    const cleanAudio = audioBase64.replace(/^data:audio\/[^;]+;base64,/, "");
    if (Buffer.byteLength(cleanAudio, "base64") > 5 * 1024 * 1024) {
      throw new AppError("AUDIO_TOO_LARGE", "单次语音最长约 5 MiB，请缩短录音后重试。", 413);
    }

    const text = await transcribePcm16({ audioBase64, sampleRate, language });
    return NextResponse.json({ text });
  } catch (err) {
    const status = err instanceof AppError ? err.status : 500;
    return NextResponse.json({ error: (err as Error).message || "ASR 识别失败" }, { status });
  }
}
