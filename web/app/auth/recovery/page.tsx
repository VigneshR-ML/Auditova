import { AccountRecovery } from "@/app/_components/account-recovery";
import { headers } from "next/headers";
import { redirect } from "next/navigation";

export const metadata = { title: "Recover your account", robots: { index: false, follow: false } };

export default async function RecoveryPage() {
  const host = (await headers()).get("host")?.split(":")[0].toLowerCase();
  if (host === "auditova.cloud" || host === "www.auditova.cloud") {
    redirect("https://app.auditova.cloud/auth/recovery");
  }
  return <AccountRecovery />;
}
