import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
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
      <div className="app-page new-case-page">
        <div className="app-page-header">
          <div>
            <span className="figure-label">CASE FILE / ARCHIVED</span>
            <h1>This filing is archived and read-only.</h1>
            <p>
              Restore the case from its case file before editing the filing. Sealed hearings are never changed by an
              edit — each one keeps the filing it was given.
            </p>
          </div>
          <div className="page-header-actions">
            <Link href={`/app/cases/${found.id}`} className="button">
              Go to case file
            </Link>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="app-page new-case-page">
      <div className="app-page-header">
        <div>
          <span className="figure-label">CASE FILE / AMEND THE FILING</span>
          <h1>Edit case.</h1>
          <p>
            Changes apply to future hearings. Hearings already on record keep the filing they were given, so your
            history stays honest.
          </p>
        </div>
        <div className="page-header-actions">
          <Link href={`/app/cases/${found.id}`} className="button button-secondary">
            Back to case file
          </Link>
        </div>
      </div>

      <CaseForm
        mode="edit"
        initial={found}
        maxLinks={quota.limits.maxLinks}
        notesLimit={quota.limits.notesLimit}
      />
    </div>
  );
}
