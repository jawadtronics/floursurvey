import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { SUPABASE_ANON_KEY, SUPABASE_URL } from "@/lib/config";

// "/p" serves the Super Admin's share links, which carry their own token and
// deliberately need no sign-in.
const PUBLIC_PATHS = ["/login", "/auth", "/forgot-password", "/p/"];

export async function middleware(request: NextRequest) {
  let response = NextResponse.next({ request });

  const supabase = createServerClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
    cookies: {
      getAll() {
        return request.cookies.getAll();
      },
      setAll(cookiesToSet: { name: string; value: string; options?: any }[]) {
        cookiesToSet.forEach(({ name, value }) =>
          request.cookies.set(name, value)
        );
        response = NextResponse.next({ request });
        cookiesToSet.forEach(({ name, value, options }) =>
          response.cookies.set(name, value, options)
        );
      },
    },
  });

  const {
    data: { user },
  } = await supabase.auth.getUser();

  const path = request.nextUrl.pathname;
  const isPublic = PUBLIC_PATHS.some((p) => path.startsWith(p));

  if (!user && !isPublic) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  // Static files in public/ must be excluded too, not just _next. Without the
  // extension rule, a signed-out visitor asking for an image got redirected to
  // /login, which broke the emblem on the sign-in page itself.
  matcher: [
    "/((?!_next/static|_next/image|favicon.ico|.*[.](?:png|jpg|jpeg|gif|webp|avif|svg|ico|txt|xml|webmanifest|woff|woff2|ttf)$).*)",
  ],
};
