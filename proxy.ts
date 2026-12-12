import { createServerClient } from "@supabase/ssr";
import { NextResponse, type NextRequest } from "next/server";
import { getPublicEnv, hasPublicEnv } from "@/lib/env";

export async function proxy(request: NextRequest) {
  // Strip any supplied header. Only this request's address selects an admin game.
  request.headers.delete("x-poker-game");
  const requestedGame = request.nextUrl.searchParams.get("game");
  if (requestedGame) request.headers.set("x-poker-game", requestedGame);
  const analytics = request.nextUrl.pathname === "/analytics";
  if (!analytics && !request.nextUrl.pathname.startsWith("/admin")) {
    return NextResponse.next({ request });
  }

  if (!hasPublicEnv()) {
    return NextResponse.next({ request });
  }

  let response = NextResponse.next({ request });
  const env = getPublicEnv();

  const supabase = createServerClient(
    env.NEXT_PUBLIC_SUPABASE_URL,
    env.NEXT_PUBLIC_SUPABASE_ANON_KEY,
    {
      cookies: {
        getAll: () => request.cookies.getAll(),
        setAll: (cookiesToSet) => {
          cookiesToSet.forEach(({ name, value }) => request.cookies.set(name, value));
          response = NextResponse.next({ request });
          cookiesToSet.forEach(({ name, value, options }) => {
            response.cookies.set(name, value, options);
          });
        },
      },
    },
  );

  const { data } = await supabase.auth.getUser();

  if (!data.user) {
    const url = request.nextUrl.clone();
    url.pathname = "/login";
    if (analytics) {
      url.search = "";
      url.searchParams.set("next", "analytics");
    }
    return NextResponse.redirect(url);
  }

  return response;
}

export const config = {
  matcher: ["/admin/:path*", "/api/admin/:path*", "/analytics", "/tournament-state"],
};
