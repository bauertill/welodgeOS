import { redirect } from "next/navigation";

import { Videos } from "~/app/_components/marketing";
import { PageHeader } from "~/app/_components/ui";
import { auth } from "~/server/auth";

export const metadata = { title: "Videos" };

/** Marketing › Videos (doc §2.14). */
export default async function VideosPage() {
  const session = await auth();
  if (!session?.user) redirect("/signin");
  return (
    <>
      <PageHeader title="Videos" subtitle="Every video on a property's Media tab, and its YouTube video — newest first. Add or remove them on the property's Media tab." />
      <Videos />
    </>
  );
}
