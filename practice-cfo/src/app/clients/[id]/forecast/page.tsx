import { ForecastLab } from "@/components/forecast-lab";
import { requireClient } from "@/lib/auth";
import { forecastInputs } from "@/lib/finance/forecast";
export default async function Page({ params }: { params: Promise<{ id: string }> }) {
  const { client: c } = await requireClient((await params).id);
  return c.snapshot && <ForecastLab inputs={forecastInputs(c.snapshot, c.settings)} />;
}
