import { AccountRecovery } from "@/app/_components/account-recovery";

export const metadata = { title: "Recover your account", robots: { index: false, follow: false } };

export default function RecoveryPage() {
  return <AccountRecovery />;
}
