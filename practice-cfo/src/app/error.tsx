"use client";
export default function ErrorPage({ reset }: { reset: () => void }) { return <div className="door"><h1>This page could not load</h1><p>Nothing in Xero has been affected.</p><button className="btn" onClick={reset}>Try again</button></div>; }
