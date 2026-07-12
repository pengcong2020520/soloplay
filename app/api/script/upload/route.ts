import { NextRequest, NextResponse } from "next/server";
import { resolveUserId } from "@/lib/auth/current-user";
import { extractText } from "@/lib/parsers/extract-text";
import { extractScriptFromText, validateParsedScript } from "@/lib/parsers/script-extractor";
import { persistScript } from "@/lib/agents/script-generator";
import { ScriptSource } from "@/lib/constants";
import type { GenerationParams } from "@/types/game";
import { enforceRateLimit } from "@/lib/http/rate-limit";
import { AppError } from "@/lib/http/errors";

export const maxDuration = 120;

export async function POST(req: NextRequest) {
  try {
    const declared = Number(req.headers.get("content-length") ?? 0);
    if (declared > 12 * 1024 * 1024) throw new AppError("PAYLOAD_TOO_LARGE", "上传文件不能超过 10 MiB。", 413);
    const userId = await resolveUserId();
    await enforceRateLimit({ key: userId, bucket: "script-upload", limit: 4, windowSec: 300 });
    const formData = await req.formData();
    const file = formData.get("file") as File | null;
    const scriptType = (formData.get("scriptType") as string) || "DEDUCTION";

    if (!file) {
      return NextResponse.json({ error: "未提供文件" }, { status: 400 });
    }
    if (file.size > 10 * 1024 * 1024) throw new AppError("FILE_TOO_LARGE", "上传文件不能超过 10 MiB。", 413);
    if (!/\.(txt|md|markdown|docx|pdf)$/i.test(file.name)) {
      throw new AppError("UNSUPPORTED_FILE_TYPE", "仅支持 TXT、Markdown、DOCX 和 PDF。", 415);
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const rawText = await extractText(buffer, file.name, file.type);

    if (!rawText.trim()) {
      return NextResponse.json({ error: "文件内容为空或无法读取" }, { status: 400 });
    }
    if (rawText.length > 1_000_000) {
      throw new AppError("EXTRACTED_TEXT_TOO_LARGE", "文件解析后超过 100 万字符，请拆分后上传。", 413);
    }

    const parsed = await extractScriptFromText(rawText);
    const warnings = validateParsedScript(parsed, scriptType);

    const params: GenerationParams = {
      scriptType: scriptType as any,
      era: parsed.setting?.era ?? "未知",
      location: parsed.setting?.location ?? "未知",
      characterCount: parsed.characters.length,
      duration: "中",
      difficulty: "INTERMEDIATE" as any,
      clueDensity: "适中",
      narrativeStructure: "线性单线",
      writingStyle: "现代白话",
      emotionalTone: "严肃烧脑",
      theme: "未知",
      specialElements: [],
      twistType: "未知",
      endingType: "唯一真相",
      playerRoleType: "随机分配",
      specialMechanics: [],
      contentRestrictions: [],
    };

    const scriptId = await persistScript(userId, parsed, params, ScriptSource.UPLOAD);

    return NextResponse.json({
      scriptId,
      title: parsed.title,
      publicStory: parsed.publicStory,
      characterCount: parsed.characters.length,
      characters: parsed.characters.map((c) => ({
        name: c.name,
        occupation: c.occupation,
        publicProfile: c.publicProfile,
        isMurderer: c.isMurderer,
        isVictim: c.isVictim,
      })),
      warnings,
    });
  } catch (err) {
    console.error("[script/upload]", err);
    return NextResponse.json(
      { error: (err as Error)?.message ?? "解析失败" },
      { status: err instanceof AppError ? err.status : 500 }
    );
  }
}
