import { evlogMiddleware } from "evlog/next";
import { type NextRequest, NextResponse } from "next/server";

import { BAD_ESCAPE_REWRITE_PATH, hasMalformedEscape } from "@/lib/bad-escape";

const logApi = evlogMiddleware();

export function proxy(request: NextRequest) {
	const { pathname } = request.nextUrl;
	// A malformed percent escape would end as a bare 500 inside Next: show the
	// normal 404 screen instead (see lib/bad-escape.ts).
	if (hasMalformedEscape(pathname)) {
		const url = request.nextUrl.clone();
		url.pathname = BAD_ESCAPE_REWRITE_PATH;
		url.search = "";
		return NextResponse.rewrite(url);
	}
	if (pathname === "/api" || pathname.startsWith("/api/")) {
		return logApi(request);
	}
	return NextResponse.next();
}

export const config = {
	matcher: ["/((?!_next/static|_next/image).*)"],
};
