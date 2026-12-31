import { NextResponse } from "next/server";

export function proxy(request) {
  if (!request.cookies.has("docchat_token")) {
    return NextResponse.redirect(new URL("/login", request.url));
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!login|_next/static|_next/image|favicon.ico).*)"],
};
