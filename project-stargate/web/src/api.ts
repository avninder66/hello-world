import { createClient } from "@supabase/supabase-js";
import { useCallback, useEffect, useRef, useState } from "react";
import type { Ops } from "../../supabase/functions/api/handler.ts";
import { PUBLISHABLE_KEY, SUPABASE_URL } from "./config";

export const auth = createClient(SUPABASE_URL, PUBLISHABLE_KEY, { auth: { detectSessionInUrl: false } }).auth;
export class ApiError extends Error { constructor(message: string, public code?: string, public status = 0) { super(message); } }
export type In<K extends keyof Ops> = Ops[K]["$"]["in"];
/** What the server returns once it has been through JSON. */
export type Out<K extends keyof Ops> = Ops[K]["$"]["out"];

export async function call<K extends keyof Ops>(name: K, input: In<K>): Promise<Out<K>> {
  const { data } = await auth.getSession(), jwt = data.session?.access_token;
  let res: Response, body: { error?: string; code?: string } & Record<string, unknown>;
  try {
    res = await fetch(`${SUPABASE_URL}/functions/v1/api/${name}`, { method: "POST", headers: { "Content-Type": "application/json", apikey: PUBLISHABLE_KEY, ...(jwt ? { Authorization: `Bearer ${jwt}` } : {}) }, body: JSON.stringify(input) });
    body = await res.json();
  } catch { throw new ApiError("The connection dropped. Try again."); }
  if (body?.error) {
    if (res.status === 401) await auth.signOut({ scope: "local" });
    throw new ApiError(body.error, body.code, res.status);
  }
  if (!res.ok) throw new ApiError("The server is not responding. Try again shortly.", undefined, res.status);
  return body as Out<K>;
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");

export function useCall<K extends keyof Ops>(name: K, input: In<K>) {
  const key = JSON.stringify(input), [state, setState] = useState<{ key: string; data?: Out<K>; error?: ApiError | Error }>({ key }), turn = useRef(0);
  const reload = useCallback(async () => {
    const mine = ++turn.current;
    try { const data = await call(name, JSON.parse(key)); if (mine === turn.current) setState({ key, data }); }
    // A failed refresh keeps what is already on screen.
    catch (e) { if (mine === turn.current) setState((s) => (s.key === key && s.data !== undefined ? s : { key, error: e as Error })); }
  }, [name, key]);
  useEffect(() => { void reload(); return () => { turn.current++; }; }, [reload]);
  return { ...(state.key === key ? state : { key }), reload } as { data?: Out<K>; error?: ApiError | Error; reload: () => Promise<void> };
}
