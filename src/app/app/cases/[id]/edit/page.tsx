import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { ArrowLeft, TriangleAlert } from 'lucide-react';
import { getCurrentSession } from '@/lib/auth/session';
import { getCaseForUser } from '@/lib/repo';
import { getQuotaSnapshot } from '@/lib/usage';
import { CaseForm } from '@/components/app/CaseForm';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Edit filing' };

export default async function EditCasePage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getCurrentSession();
  if (!session) redirect('/login');
  const { id } = await params;
  const [found, quota] = await Promise.all([getCaseForUser(id, session.user.id, true), getQuotaSnapshot(session.user.id)]);
  if (!found) notFound();

  if (found.archived_at) {
    return (
      <div className="container-page max-w-3xl py-10 sm:py-14">
        <Link href={`/app/cases/${found.id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
          <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to case
        </Link>
        <div className="card mt-6 p-6 sm:p-9">
          <span className="flex h-11 w-11 items-center justify-center rounded-full bg-brass/[0.12] text-brass-dark">
            <TriangleAlert className="h-5 w-5" aria-hidden />
          </span>
          <p className="docket mt-5 text-brass-dark">Archived case</p>
          <h1 className="mt-1.5 text-[1.7rem] leading-tight">This filing is archived and read-only.</h1>
          <p className="mt-3 text-[15px] leading-relaxed text-ink-soft">
            Restore the case from its case file before editing the filing. Sealed hearings are never changed by an
            edit — each one keeps the filing it was given.
          </p>
          <Link href={`/app/cases/${found.id}`} className="btn btn-primary mt-6">
            Go to case file
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="container-page max-w-3xl py-8 sm:py-11">
      <Link href={`/app/cases/${found.id}`} className="inline-flex items-center gap-1.5 text-sm text-ink-muted hover:text-oxblood">
        <ArrowLeft className="h-3.5 w-3.5" aria-hidden /> Back to case
      </Link>
      <div className="mt-5">
        <p className="docket text-brass-dark">Amend the filing</p>
        <h1 className="mt-1.5 text-[2rem] leading-tight sm:text-[2.3rem]">Edit case</h1>
        <p className="mt-2.5 max-w-2xl text-[15px] leading-relaxed text-ink-soft">
          Changes apply to future hearings. Hearings already on record keep the filing they were given, so your history
          stays honest.
        </p>
      </div>

      <div className="mt-7">
        <CaseForm
          mode="edit"
          initial={found}
          maxLinks={quota.limits.maxLinks}
          notesLimit={quota.limits.notesLimit}
        />
      </div>
    </div>
  );
}
