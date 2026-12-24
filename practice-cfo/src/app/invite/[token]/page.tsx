import { acceptInvite } from "../../actions";
import { Form, Submit } from "@/components/forms";
export const metadata = { title: "Set your password" };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <div className="door"><h1>Set your password</h1><p>Use at least 12 characters. You will sign in with your email address.</p><Form action={acceptInvite}><input type="hidden" name="token" value={(await params).token} /><label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} required /></label><label>Type it again<input name="again" type="password" autoComplete="new-password" minLength={12} required /></label><Submit>Set password and sign in</Submit></Form></div>;
}
