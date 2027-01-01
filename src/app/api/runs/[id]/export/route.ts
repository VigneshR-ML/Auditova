import { NextResponse } from 'next/server';
import { requireUser } from '@/lib/auth/guards';
import { buildEnvelope, envelopeToCsv } from '@/lib/courtroom/envelope';
import { ApiError, handleRouteError } from '@/lib/http';
import { recordEvent } from '@/lib/pipeline/runner';
import { getReportByRunId, getRunForUser, listEvidenceByRun } from '@/lib/repo';
import { exportFormatSchema } from '@/lib/schemas';
import { getQuotaSnapshot } from '@/lib/usage';

type Ctx = { params: Promise<{ id: string }> };

/** Download the sealed report as a verifiable Evidence Envelope (JSON) or CSV. Pro/Ultra only. */
export async function GET(req: Request, ctx: Ctx) {
  try {
    const user = await requireUser();
    const { id } = await ctx.params;
    const run = await getRunForUser(id, user.id);
    if (!run) throw new ApiError(404, 'NOT_FOUND', 'Hearing not found.');
    if (run.status !== 'completed') throw new ApiError(409, 'RUN_NOT_COMPLETE', 'Exports are available once the verdict is sealed.');

    const quota = await getQuotaSnapshot(user.id);
    if (!quota.limits.exports) {
      throw new ApiError(
        402,
        'UPGRADE_REQUIRED',
        'Exports are available on the Pro and Ultra plans. Upgrade to download the Evidence Envelope and CSV.',
        { plan: quota.plan, feature: 'exports' },
      );
    }

    const parsedFormat = exportFormatSchema.safeParse(new URL(req.url).searchParams.get('format') ?? 'envelope');
    if (!parsedFormat.success) throw new ApiError(400, 'INVALID_FORMAT', 'format must be one of: envelope, json, csv.');
    const format = parsedFormat.data;

    const [report, evidence] = await Promise.all([getReportByRunId(run.id), listEvidenceByRun(run.id)]);
    if (!report) throw new ApiError(404, 'REPORT_NOT_READY', 'This hearing has no sealed report.');

    const envelope = buildEnvelope({
      report: report.report,
      evidence,
      runId: run.id,
      createdAt: report.created_at,
      signingSecret: process.env.ENVELOPE_SIGNING_SECRET || undefined,
    });
    const base = `auditova-${run.id.slice(0, 8)}`;
    await recordEvent('export_downloaded', user.id, { run_id: run.id, format });

    if (format === 'csv') {
      return new NextResponse(envelopeToCsv(envelope), {
        status: 200,
        headers: {
          'content-type': 'text/csv; charset=utf-8',
          'content-disposition': `attachment; filename="${base}-claims.csv"`,
          'cache-control': 'no-store',
        },
      });
    }
    return new NextResponse(`${JSON.stringify(envelope, null, 2)}\n`, {
      status: 200,
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'content-disposition': `attachment; filename="${base}-evidence-envelope.json"`,
        'cache-control': 'no-store',
      },
    });
  } catch (err) {
    return handleRouteError(err);
  }
}
