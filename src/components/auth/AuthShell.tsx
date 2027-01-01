import Link from 'next/link';
import { Logo } from '@/components/Logo';

export function AuthShell({
  eyebrow,
  title,
  subtitle,
  children,
  footer,
}: {
  eyebrow: string;
  title: string;
  subtitle?: string;
  children: React.ReactNode;
  footer?: React.ReactNode;
}) {
  return (
    <div className="flex min-h-screen flex-col">
      <header className="container-page flex h-16 items-center justify-between">
        <Logo />
        <Link href="/" className="text-sm text-ink-muted transition-colors hover:text-oxblood">
          ← Back to home
        </Link>
      </header>
      <main id="main" className="flex flex-1 items-start justify-center px-5 py-8 sm:items-center sm:py-12">
        <div className="w-full max-w-md">
          <div className="card p-6 sm:p-8">
            <p className="docket text-brass-dark">{eyebrow}</p>
            <h1 className="mt-2 text-[1.9rem] leading-tight">{title}</h1>
            {subtitle && <p className="mt-2.5 text-sm leading-relaxed text-ink-muted">{subtitle}</p>}
            <div className="mt-6">{children}</div>
          </div>
          {footer && <div className="mt-5 text-center text-sm text-ink-muted">{footer}</div>}
        </div>
      </main>
    </div>
  );
}

export function FormError({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div
      role="alert"
      className="rounded-[3px] border border-oxblood/30 bg-oxblood/[0.06] px-3.5 py-2.5 text-sm leading-relaxed text-oxblood"
    >
      {message}
    </div>
  );
}

export function FormSuccess({ message }: { message?: string | null }) {
  if (!message) return null;
  return (
    <div
      role="status"
      className="rounded-[3px] border border-forest/30 bg-forest/[0.07] px-3.5 py-2.5 text-sm leading-relaxed text-forest"
    >
      {message}
    </div>
  );
}
