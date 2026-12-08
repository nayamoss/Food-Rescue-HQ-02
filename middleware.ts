import { clerkMiddleware, createRouteMatcher } from "@clerk/nextjs/server";

// Public: the landing page and volunteer job links (the token is the credential). Everything else needs a session.
const isPublic = createRouteMatcher(["/", "/v/(.*)"]);

export default clerkMiddleware(async (auth, req) => {
  if (!isPublic(req)) await auth.protect();
});

export const config = {
  matcher: ["/((?!_next|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)", "/(api|trpc)(.*)"],
};
