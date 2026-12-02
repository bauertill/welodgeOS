import { redirect } from "next/navigation";

import { CheckoutReport } from "~/app/_components/checkout-report";
import { auth } from "~/server/auth";

export const metadata = { title: "Check-out report" };

/** A stay's check-out report (doc §6.12) — what changed, and the office's call on each. */
export default async function CheckoutReportPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  const { id } = await params;
  return <CheckoutReport id={id} />;
}
