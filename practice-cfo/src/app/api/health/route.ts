import { one } from "@/lib/db";
export const dynamic = "force-dynamic";
export const GET = () => Response.json({ ok: !!one("SELECT 1 AS x") });
