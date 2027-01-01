// Route-handler guards. Throwing ApiError keeps route code linear: helpers
// below convert failures into the uniform JSON error envelope.

import { ApiError } from '@/lib/http';
import { requireEmailVerification } from '@/lib/env';
import { getCurrentSession, type CurrentSession, type SessionUser } from './session';

export async function requireSession(): Promise<CurrentSession> {
  const session = await getCurrentSession();
  if (!session) throw new ApiError(401, 'UNAUTHENTICATED', 'Sign in to continue.');
  return session;
}

export async function requireUser(): Promise<SessionUser> {
  return (await requireSession()).user;
}

/** Like requireUser, but also enforces email verification when the deployment requires it. */
export async function requireVerifiedUser(): Promise<SessionUser> {
  const user = await requireUser();
  if (requireEmailVerification() && !user.email_verified_at) {
    throw new ApiError(403, 'EMAIL_NOT_VERIFIED', 'Verify your email address to continue.');
  }
  return user;
}
