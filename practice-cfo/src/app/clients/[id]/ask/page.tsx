import { AskPanel, type Msg } from "@/components/ask-panel";
import { aiReady } from "@/lib/ai";
import { requireClient } from "@/lib/auth";
import { all } from "@/lib/db";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { user, client: c } = await requireClient((await params).id);
  if (!c.snapshot) return null;
  const rows = all<{ role: Msg["role"]; text: string; workings: string | null }>("SELECT role, text, workings FROM (SELECT * FROM messages WHERE client_id = ? AND user_id = ? ORDER BY id DESC LIMIT 60) ORDER BY id", c.id, user.id);
  return <AskPanel clientId={c.id} ready={aiReady()} initial={rows.map((r) => ({ role: r.role, text: r.text, workings: r.workings ? JSON.parse(r.workings) : undefined }))}
    suggestions={["Which customers should we chase first?", "Why did profit change last month?", "What happens to cash if customers pay 30 days later?", "Which overheads have grown the most this year?"]} />;
}
