import "@fontsource-variable/hanken-grotesk";
import type { Session } from "@supabase/supabase-js";
import { Component, StrictMode, useEffect, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { auth, useCall } from "./api";
import { ClientPage } from "./client";
import { Clients, Combined, Practice } from "./pages";
import { Link, useRoute, useTitle } from "./router";
import { Invite, Mark, SecondStep, SignIn } from "./sign-in";
import "./style.css";

const level = (s: Session) => { try { return JSON.parse(atob(s.access_token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).aal as string; } catch { return "aal1"; } };
function NotFound() { useTitle("Not found"); return <div className="door"><h1>Page not found</h1><p>It may have moved, or your login may not have access to it.</p><Link className="btn" href="/">Go to clients</Link></div>; }

function Home() {
  const { path, query } = useRoute(), me = useCall("me", {}), [, a, b, c, d] = path.split("/");
  useEffect(() => { window.scrollTo(0, 0); }, [path]);
  if (me.error) return <main><div className="door"><h1>You cannot sign in</h1><p>{me.error.message}</p><div className="row"><button className="btn" onClick={() => void me.reload()}>Try again</button><button className="link" onClick={() => void auth.signOut({ scope: "local" })}>Sign out</button></div></div></main>;
  if (!me.data) return <main><p className="sub">Loading…</p></main>;
  const u = me.data, staff = u.role !== "client";
  const page = !a ? <Clients role={u.role} /> : a === "clients" && /^[1-9]\d{0,8}$/.test(b ?? "") ? <ClientPage key={b} id={+b} tab={c ?? ""} month={d} missing={<NotFound />} /> : a === "combined" && staff ? <Combined /> : a === "practice" && u.role === "admin" ? <Practice xero={query.get("xero")} /> : <NotFound />;
  return <><header className="top"><Link href="/" className="brand"><Mark />Project Stargate</Link><nav><Link href="/">{staff ? "Clients" : "My businesses"}</Link>{staff && <Link href="/combined">Combined</Link>}{u.role === "admin" && <Link href="/practice">Practice</Link>}</nav><div className="who"><span>{u.name}</span><button className="link" onClick={() => void auth.signOut({ scope: "local" })}>Sign out</button></div></header><main>{page}</main></>;
}
function App() {
  const [session, setSession] = useState<Session | null>(), { path } = useRoute();
  useEffect(() => auth.onAuthStateChange((_, s) => setSession(s)).data.subscription.unsubscribe, []);
  if (path.startsWith("/invite/")) return <main><Invite token={path.slice(8)} /></main>;
  if (session === undefined) return null;
  if (!session) return <main><SignIn /></main>;
  return level(session) === "aal2" ? <Home key={session.user.id} /> : <main><SecondStep key={session.user.id} /></main>;
}
class Catch extends Component<{ children: ReactNode }, { broken: boolean }> {
  state = { broken: false };
  static getDerivedStateFromError() { return { broken: true }; }
  render() { return this.state.broken ? <main><div className="door"><h1>This page could not load</h1><p>Nothing in Xero has been affected.</p><button className="btn" onClick={() => window.location.reload()}>Try again</button></div></main> : this.props.children; }
}
createRoot(document.getElementById("root")!).render(<StrictMode><Catch><App /></Catch></StrictMode>);
