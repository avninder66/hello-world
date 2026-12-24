import { redirect } from "next/navigation";
import { login } from "../actions";
import { currentUser } from "@/lib/auth";
import { one } from "@/lib/db";
import { Form, Submit } from "@/components/forms";
export const metadata = { title: "Sign in" };
export default async function Page() {
  if (await currentUser()) redirect("/");
  const empty = !one("SELECT 1 AS x FROM users");
  return <div className="door"><h1>Practice CFO</h1>{empty ? <p className="msg">No logins exist yet. Set ADMIN_EMAIL and ADMIN_PASSWORD (12 characters or more) on the server, then restart it.</p> :
    <Form action={login}><label>Email<input name="email" type="email" autoComplete="username" required /></label><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><Submit busy="Signing in…">Sign in</Submit></Form>}</div>;
}
