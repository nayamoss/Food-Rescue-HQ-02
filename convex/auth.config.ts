// Clerk issues the JWT (template named "convex"); same pattern as namosdesk-webapp.
// Until CLERK_ISSUER_URL is set on the deployment nobody can sign in, so every member function refuses.
const domain = process.env.CLERK_ISSUER_URL;
export default { providers: domain ? [{ domain, applicationID: "convex" }] : [] };
