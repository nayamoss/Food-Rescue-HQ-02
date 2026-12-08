import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";
import { NextResponse } from "next/server";

// Public: the landing page, volunteer job links (the token is the credential) and Twilio webhooks (signature checked).
// Signed-out visitors to app pages go to the landing page; signed-out API calls get 401.
const isPublic = createRouteMatcher(["/", "/v/(.*)", "/api/link/(.*)", "/api/twilio/(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (isPublic(req)) return;
  const { userId } = await auth();
  if (userId) return;
  if (req.nextUrl.pathname.startsWith("/api/")) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  return NextResponse.redirect(new URL("/", req.url));
});

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"],
};
