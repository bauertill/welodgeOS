import { redirect } from "next/navigation";

import { Guide } from "~/app/_components/guide";
import { auth } from "~/server/auth";

export const metadata = { title: "Operations guide" };

/** The operations guide (doc §2.11), at /guide/operations, for anyone signed in. */
export default async function OperationsGuidePage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  return <Guide book="operations" />;
}
