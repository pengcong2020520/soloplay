import { NextRequest, NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth/current-user";
import { generateScript, persistScript } from "@/lib/agents/script-generator";
import type { GenerationParams } from "@/types/game";
import { readJson } from "@/lib/http/body";
import { enforceRateLimit } from "@/lib/http/rate-limit";
import { AppError } from "@/lib/http/errors";
import { z } from "zod";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const params = await readJson(req, z.object({
      experienceIntent: z.string().max(500).optional(),
      experienceLevel: z.string().max(80).optional(),
      timeBudget: z.string().max(80).optional(),
      scriptType: z.enum(["DEDUCTION", "HARDCORE", "EMOTIONAL", "COMEDY", "HORROR", "RESTORATION"]),
      era: z.string().min(1).max(200),
      location: z.string().min(1).max(300),
      characterCount: z.number().int().min(3).max(8),
      duration: z.string().min(1).max(80),
      difficulty: z.enum(["BEGINNER", "INTERMEDIATE", "HARDCORE"]),
      clueDensity: z.string().min(1).max(80),
      narrativeStructure: z.string().min(1).max(160),
      writingStyle: z.string().min(1).max(160),
      emotionalTone: z.string().min(1).max(160),
      theme: z.string().min(1).max(500),
      specialElements: z.array(z.string().max(200)).max(20),
      twistType: z.string().min(1).max(200),
      endingType: z.string().min(1).max(200),
      playerRoleType: z.string().min(1).max(200),
      relationshipComplexity: z.string().max(200).optional(),
      customCharacterRequirements: z.string().max(4000).optional(),
      specialMechanics: z.array(z.string().max(200)).max(20),
      contentRestrictions: z.array(z.string().max(200)).max(20),
    }), 64 * 1024) as GenerationParams;

    if (!params?.scriptType) {
      return NextResponse.json({ error: "缺少剧本类型" }, { status: 400 });
    }

    const userId = await resolveUserId();
    await enforceRateLimit({ key: userId, bucket: "script-generate", limit: 3, windowSec: 600 });
    const generated = await generateScript(params);
    const scriptId = await persistScript(userId, generated, params);

    return NextResponse.json({
      scriptId,
      title: generated.title,
      publicStory: generated.publicStory,
      characterCount: generated.characters.length,
      // 仅返回公开预览（角色公开档案，不含私密）
      characters: generated.characters.map((c) => ({
        name: c.name,
        gender: c.gender,
        occupation: c.occupation,
        publicProfile: c.publicProfile,
      })),
    });
  } catch (err) {
    console.error("[generate/confirm]", err);
    return NextResponse.json(
      { error: "剧本生成失败，请重试。" + (err as Error)?.message },
      { status: err instanceof AppError ? err.status : 500 }
    );
  }
}
