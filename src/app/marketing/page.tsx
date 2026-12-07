import { redirect } from "next/navigation";

/** Marketing is a menu panel (doc §2.14); its address opens the factsheets. */
export default function MarketingPage() {
  redirect("/marketing/factsheets");
}
