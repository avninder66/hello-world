import "@fontsource-variable/hanken-grotesk";
import "./globals.css";
import type { Metadata } from "next";
import Link from "next/link";
import { logout } from "./actions";
import { currentUser } from "@/lib/auth";

export const metadata: Metadata = { title: { default: "Practice CFO", template: "%s | Practice CFO" }, robots: { index: false } };
export const dynamic = "force-dynamic";
export default async function Layout({ children }: { children: React.ReactNode }) {
  const u = await currentUser();
  return (
    <html lang="en-GB"><body>
      {u && <header className="top"><Link href="/" className="brand">Practice CFO</Link><nav><Link href="/">{u.role === "client" ? "My businesses" : "Clients"}</Link>{u.role !== "client" && <Link href="/combined">Combined</Link>}{u.role === "admin" && <Link href="/practice">Practice</Link>}</nav><form action={logout}><span>{u.name}</span><button className="link">Sign out</button></form></header>}
      <main>{children}</main>
    </body></html>
  );
}
