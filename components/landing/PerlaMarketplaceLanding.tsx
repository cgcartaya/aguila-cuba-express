import ModularLanding from "@/components/landing/perla/ModularLanding";
import { getPerlaShowcase } from "@/lib/services/perla-showcase";
import { getPerlaStats } from "@/lib/services/perla-stats";

export default async function PerlaMarketplaceLanding() {
  const [clients, stats] = await Promise.all([getPerlaShowcase(), getPerlaStats()]);
  return <ModularLanding clients={clients} stats={stats} />;
}
