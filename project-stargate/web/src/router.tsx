import { useEffect, useSyncExternalStore, type ComponentProps } from "react";
/** Addresses live after the #, so plain web hosting needs no rewrite rules. */
const read = () => window.location.hash.replace(/^#/, "") || "/";
const listen = (f: () => void) => { window.addEventListener("hashchange", f); return () => window.removeEventListener("hashchange", f); };
export function useRoute() { const [path, query = ""] = useSyncExternalStore(listen, read).split("?"); return { path, query: new URLSearchParams(query) }; }
export const go = (to: string) => { window.location.hash = to; };
export const Link = ({ href, ...p }: ComponentProps<"a"> & { href: string }) => <a href={"#" + href} {...p} />;
export function useTitle(t: string) { useEffect(() => { document.title = t === "Project Stargate" ? t : `${t} | Project Stargate`; }, [t]); }
export function Tabs({ items }: { items: [string, string][] }) {
  const { path: p } = useRoute();
  return <nav className="tabs" aria-label="Client sections">{items.map(([l, h], i) => <Link key={h} href={h} aria-current={(i === 0 ? p === h : p.startsWith(h)) ? "page" : undefined}>{l}</Link>)}</nav>;
}
