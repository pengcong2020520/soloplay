import { z } from "zod";
import { AppError } from "@/lib/http/errors";

export async function readJson<T extends z.ZodTypeAny>(
  request: Request,
  schema: T,
  maxBytes = 16 * 1024
): Promise<z.infer<T>> {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (Number.isFinite(declared) && declared > maxBytes) {
    throw new AppError("PAYLOAD_TOO_LARGE", "提交内容过大，请精简后重试。", 413);
  }
  const text = await request.text();
  if (Buffer.byteLength(text, "utf8") > maxBytes) {
    throw new AppError("PAYLOAD_TOO_LARGE", "提交内容过大，请精简后重试。", 413);
  }
  let value: unknown;
  try {
    value = text ? JSON.parse(text) : {};
  } catch {
    throw new AppError("INVALID_JSON", "请求格式不正确。", 400);
  }
  const parsed = schema.safeParse(value);
  if (!parsed.success) {
    throw new AppError("INVALID_INPUT", "提交内容不符合要求。", 400, parsed.error.flatten());
  }
  return parsed.data;
}
