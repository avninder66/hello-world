import { cookies } from "next/headers";
import { requireAdmin, secureCookies } from "@/lib/auth";
import { token } from "@/lib/crypto";
import { authorizeUrl, xeroReady } from "@/lib/xero/client";

export async function GET() {
  await requireAdmin();
  if (!xeroReady()) return new Response("Xero is not set up on this server.", { status: 503 });
  const state = token();
  (await cookies()).set("xero_state", state, { httpOnly: true, sameSite: "lax", secure: secureCookies(), path: "/api/xero", maxAge: 600 });
  return Response.redirect(authorizeUrl(state));
}
