import { AccountRecovery } from "@/app/_components/account-recovery";

export const metadata = { title: "Reset your password", robots: { index: false, follow: false } };

export default function ResetPage() {
  return <AccountRecovery reset />;
}
