import { NextRequest, NextResponse } from "next/server";
import {
  GUEST_COOKIE,
  createGuestToken,
  guestCookieOptions,
  verifyGuestToken,
} from "@/lib/auth/session";

/**
 * 在请求进入页面/API 前固定匿名身份，避免首屏并发请求各自创建不同游客。
 * 签名 cookie 只保存高熵随机 id，不包含任何游戏内容。
 */
export function proxy(request: NextRequest) {
  const existing = request.cookies.get(GUEST_COOKIE)?.value;
  if (verifyGuestToken(existing)) return NextResponse.next();

  const token = createGuestToken();
  const headers = new Headers(request.headers);
  const currentCookie = headers.get("cookie");
  headers.set("cookie", `${currentCookie ? `${currentCookie}; ` : ""}${GUEST_COOKIE}=${token}`);
  const response = NextResponse.next({ request: { headers } });
  response.cookies.set(GUEST_COOKIE, token, guestCookieOptions());
  return response;
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|generated/).*)"],
};
