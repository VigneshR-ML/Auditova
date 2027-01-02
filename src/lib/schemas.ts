// Zod request schemas shared by API routes (and safe to import in client
// components for form validation — no server-only imports here).

import { z } from 'zod';

export const emailSchema = z
  .string()
  .trim()
  .toLowerCase()
  .pipe(z.email('Enter a valid email address.').max(254));

export const passwordSchema = z
  .string()
  .min(8, 'Password must be at least 8 characters.')
  .max(200, 'Password must be at most 200 characters.');

export const nameSchema = z.string().trim().min(1, 'Tell us what to call you.').max(120, 'Keep your name under 120 characters.');

export const signupSchema = z.object({
  name: nameSchema,
  email: emailSchema,
  password: passwordSchema,
});

export const loginSchema = z.object({
  email: emailSchema,
  password: z.string().min(1, 'Enter your password.').max(200),
});

export const forgotSchema = z.object({ email: emailSchema });

export const resetSchema = z.object({
  token: z.string().trim().min(10, 'Reset token is missing.').max(300),
  password: passwordSchema,
});

export const verifySchema = z.object({
  token: z.string().trim().min(10, 'Verification token is missing.').max(300),
});

export const resendVerificationSchema = z.object({ email: emailSchema });

export const changePasswordSchema = z.object({
  current_password: z.string().max(200).optional().default(''),
  new_password: passwordSchema,
});

export const deleteAccountSchema = z.object({
  password: z.string().max(200).optional().default(''),
});

export const planIdSchema = z.enum(['free', 'pro', 'ultra']);
export const paidPlanSchema = z.enum(['pro', 'ultra']);

export const checkoutSchema = z.object({ plan: paidPlanSchema });
export const creditCheckoutSchema = z.object({ credits: z.union([z.literal(3), z.literal(10)]) });
export const devPlanSchema = z.object({ plan: planIdSchema });

// ── Cases ────────────────────────────────────────────────────────────────────

const httpUrlSchema = z
  .string()
  .trim()
  .max(600, 'That link is too long.')
  .refine((value) => {
    if (!/^https?:\/\//i.test(value)) return false;
    try {
      const u = new URL(value);
      return (u.protocol === 'http:' || u.protocol === 'https:') && Boolean(u.hostname);
    } catch {
      return false;
    }
  }, 'Enter a full http(s) URL, e.g. https://example.com.');

export const caseFieldsSchema = z.object({
  title: z.string().trim().min(3, 'Give the case a title (at least 3 characters).').max(120, 'Keep the title under 120 characters.'),
  one_liner: z
    .string()
    .trim()
    .min(10, 'Write a one-liner of at least 10 characters.')
    .max(280, 'Keep the one-liner under 280 characters — one sentence.'),
  description: z
    .string()
    .trim()
    .min(20, 'Describe the idea in at least 20 characters.')
    .max(5000, 'Keep the description under 5,000 characters.'),
  customer: z.string().trim().min(2, 'Describe who pays (at least 2 characters).').max(300),
  business_model: z.string().trim().min(2, 'Describe how it makes money.').max(300),
  price_point: z.string().trim().max(120).optional().default(''),
  stage: z.string().trim().max(80).optional().default(''),
  geography: z.string().trim().max(120).optional().default(''),
  founder_advantage: z.string().trim().max(1000).optional().default(''),
  // Structural caps only — per-plan limits (links, notes length) are enforced in case-service.
  links: z.array(httpUrlSchema).max(25, 'Add at most 25 links.').optional().default([]),
  notes: z.string().trim().max(20000, 'Keep private notes under 20,000 characters.').optional().default(''),
});

export const patchCaseSchema = z.object({
  title: z.string().trim().min(3).max(120).optional(),
  one_liner: z.string().trim().min(10).max(280).optional(),
  description: z.string().trim().min(20).max(5000).optional(),
  customer: z.string().trim().min(2).max(300).optional(),
  business_model: z.string().trim().min(2).max(300).optional(),
  price_point: z.string().trim().max(120).optional(),
  stage: z.string().trim().max(80).optional(),
  geography: z.string().trim().max(120).optional(),
  founder_advantage: z.string().trim().max(1000).optional(),
  links: z.array(httpUrlSchema).max(25).optional(),
  notes: z.string().trim().max(20000).optional(),
});

export const archiveCaseSchema = z.object({ archived: z.boolean() });
export const shareSchema = z.object({ enabled: z.boolean() });

export const exportFormatSchema = z.enum(['envelope', 'json', 'csv']);

// ── Waitlist ─────────────────────────────────────────────────────────────────

export const waitlistSchema = z.object({
  email: emailSchema,
  useCase: z
    .string()
    .trim()
    .max(1000, 'Keep the use case under 1,000 characters.')
    .optional()
    .default(''),
  consent: z.boolean().refine((value) => value === true, 'Consent is required to join the waitlist.'),
  source: z.string().trim().max(40).optional().default('landing'),
});

// ── Grilling ─────────────────────────────────────────────────────────────────

export const grillIdeaSchema = z.object({
  idea: z
    .string()
    .trim()
    .min(20, 'Describe the idea in at least 20 characters so the tree has something to work with.')
    .max(4000, 'Keep the pitch under 4,000 characters.'),
});

export const grillAnswersSchema = z.object({
  answers: z.record(z.string().min(1).max(80), z.string().max(4000)).default({}),
});

export const grillCaseSchema = z.object({
  start_hearing: z.boolean().optional().default(false),
});

export type SignupInput = z.infer<typeof signupSchema>;
export type LoginInput = z.infer<typeof loginSchema>;
export type CaseFieldsInput = z.infer<typeof caseFieldsSchema>;
