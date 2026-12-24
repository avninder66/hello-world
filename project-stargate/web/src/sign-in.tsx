import { useEffect, useState } from "react";
import { auth, call, message } from "./api";
import { Form, Submit, type State } from "./forms";
import { go, useTitle } from "./router";

export const Mark = ({ size = 26 }: { size?: number }) => <svg className="mark" width={size} height={size} viewBox="0 0 32 32" aria-hidden="true"><circle cx="16" cy="16" r="12" fill="none" stroke="currentColor" strokeWidth="5" strokeDasharray="9.9 2.67" transform="rotate(-113 16 16)" /><circle cx="16" cy="16" r="4" fill="var(--glow)" /></svg>;
const Door = ({ title, children }: { title: string; children: React.ReactNode }) => { useTitle(title); return <div className="door"><p className="doorbrand"><Mark />Project Stargate</p><h1>{title}</h1>{children}</div>; };

async function signIn(email: string, password: string): Promise<State> {
  const { error } = await auth.signInWithPassword({ email, password });
  if (!error) return null;
  if (error.status === 429) return { error: "Too many attempts. Wait a few minutes and try again." };
  return { error: error.code === "invalid_credentials" ? "Email or password is wrong." : "Sign-in is not responding. Try again shortly." };
}
export const SignIn = () => <Door title="Sign in">
  <Form action={async (_, f) => signIn(String(f.get("email")).trim().toLowerCase(), String(f.get("password")))}><label>Email<input name="email" type="email" autoComplete="username" required /></label><label>Password<input name="password" type="password" autoComplete="current-password" required /></label><Submit busy="Signing in…">Sign in</Submit></Form>
  <p className="note">Forgotten your password or lost your phone? Ask your accountant for a new sign-in link.</p></Door>;

export function Invite({ token }: { token: string }) {
  const [state, setState] = useState<{ email: string | null } | string>();
  useEffect(() => { call("inviteCheck", { token }).then(setState, (e) => setState(message(e))); }, [token]);
  async function accept(_: State, f: FormData): Promise<State> {
    const password = String(f.get("password"));
    if (password !== f.get("again")) return { error: "The two passwords do not match." };
    try {
      const { email } = await call("acceptInvite", { token, password, email: f.has("email") ? String(f.get("email")) : undefined });
      await auth.signOut({ scope: "local" });
      const r = await signIn(email, password);
      if (!r) go("/");
      return r;
    } catch (e) { return { error: message(e) }; }
  }
  if (!state) return <Door title="Set your password"><p>Checking your link…</p></Door>;
  if (typeof state === "string") return <Door title="This link does not work"><p>{state}</p><a className="btn" href="#/">Go to sign in</a></Door>;
  return <Door title="Set your password"><p>{state.email ? <>You will sign in as <b>{state.email}</b>.</> : "This sets up the first administrator."} Use at least 12 characters.</p>
    <Form action={accept}>{state.email ? <input type="hidden" autoComplete="username" value={state.email} readOnly /> : <label>Your email<input name="email" type="email" autoComplete="username" required /></label>}
      <label>New password<input name="password" type="password" autoComplete="new-password" minLength={12} maxLength={72} required /></label><label>Type it again<input name="again" type="password" autoComplete="new-password" minLength={12} maxLength={72} required /></label><Submit>Continue</Submit></Form></Door>;
}

const SignOut = () => <button type="button" className="link" onClick={() => void auth.signOut({ scope: "local" })}>Use a different login</button>;
const Code = ({ factorId, submit }: { factorId: string; submit: string }) => <Form action={async (_, f) => {
  const code = String(f.get("code")).replace(/\s/g, "");
  for (let attempt = 0; ; attempt++) {
    const { error } = await auth.mfa.challengeAndVerify({ factorId, code });
    if (!error) return null;
    // Phone networks and VPNs can change address between the two halves of this check. Asking again usually settles it.
    if (error.code === "mfa_ip_address_mismatch" && attempt < 4) continue;
    if (error.status === 429) return { error: "Too many attempts. Wait a few minutes and try again." };
    if (error.code === "mfa_verification_failed") return { error: "That code did not work. Codes change every 30 seconds, so try the next one." };
    return { error: error.code === "mfa_ip_address_mismatch" ? "Your network keeps changing address, so the code could not be checked. Switch off any VPN or try another connection." : "The code could not be checked. Try again shortly." };
  }
}}><label>6-digit code<input name="code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9 ]{6,7}" autoFocus required /></label><Submit busy="Checking…">{submit}</Submit></Form>;

/** Everyone uses an authenticator app. The server refuses any session that has not passed this step. */
export function SecondStep() {
  const [s, setS] = useState<{ id: string; qr?: string; secret?: string } | { error: string }>();
  useEffect(() => {
    let live = true;
    void (async () => {
      const { data, error } = await auth.mfa.listFactors();
      if (error) return live && setS({ error: "Sign-in is not responding. Refresh to try again." });
      const ready = data.all.find((f) => f.factor_type === "totp" && f.status === "verified");
      if (ready) return live && setS({ id: ready.id });
      // Clear a set-up that was started and never finished.
      for (const f of data.all) if (live) await auth.mfa.unenroll({ factorId: f.id });
      if (!live) return;
      const e = await auth.mfa.enroll({ factorType: "totp", issuer: "Project Stargate", friendlyName: `App ${Date.now()}` });
      if (live) setS(e.error ? { error: "Two-step sign-in could not start. Refresh to try again." } : { id: e.data.id, qr: e.data.totp.qr_code, secret: e.data.totp.secret });
    })();
    return () => { live = false; };
  }, []);
  if (!s) return <Door title="Two-step sign-in"><p>One moment…</p></Door>;
  if ("error" in s) return <Door title="Two-step sign-in"><p className="msg bad">{s.error}</p><SignOut /></Door>;
  if (!s.qr) return <Door title="Enter your code"><p>Open your authenticator app and find Project Stargate.</p><Code factorId={s.id} submit="Sign in" /><SignOut /></Door>;
  return <Door title="Set up two-step sign-in"><p>Scan this with an authenticator app, such as Microsoft Authenticator or Google Authenticator.</p><img className="qr" src={s.qr} alt="QR code for your authenticator app" width={200} height={200} />
    <details><summary>Cannot scan it?</summary><p>Type this key into the app: <code>{s.secret}</code></p></details><Code factorId={s.id} submit="Finish" /><SignOut /></Door>;
}
