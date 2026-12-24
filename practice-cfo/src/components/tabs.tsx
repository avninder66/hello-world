"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
export function Tabs({ items }: { items: [string, string][] }) {
  const p = usePathname();
  return <nav className="tabs" aria-label="Client sections">{items.map(([l, h], i) => <Link key={h} href={h} aria-current={(i === 0 ? p === h : p.startsWith(h)) ? "page" : undefined}>{l}</Link>)}</nav>;
}
