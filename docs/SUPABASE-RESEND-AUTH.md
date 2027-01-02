# Supabase Auth email via Resend

Auditova uses Supabase Auth for account confirmation and password recovery. The
browser must not call Resend directly because that would expose a Resend API key.
Configure Supabase Auth to use Resend SMTP instead.

## SMTP settings

In Supabase Dashboard → Authentication → Settings → SMTP Settings:

- SMTP host: `smtp.resend.com`
- SMTP port: `465`
- Username: `resend`
- Password: a Resend API key with sending permission
- Sender email: `auth@auditova.cloud`
- Sender name: `Auditova`

The `auditova.cloud` sending domain is already verified in Resend. Keep the API
key in Supabase's secret SMTP setting; do not add it to `.env`, the browser, or
GitHub.

## Recommended templates

Use these subjects and keep the supplied Supabase variables unchanged.

### Confirm signup

Subject: `Confirm your Auditova account`

Preview: `One click to activate your Auditova research docket.`

Body:

> Welcome to Auditova.
>
> Confirm your email address to open your private research docket and start
> examining ideas with evidence.
>
> **Confirm your email**: `{{ .ConfirmationURL }}`
>
> This link is personal to you and expires according to your Supabase Auth
> settings. If you did not create an Auditova account, you can ignore this
> message.

### Reset password

Subject: `Reset your Auditova password`

Preview: `Use this secure link to choose a new Auditova password.`

Body:

> We received a request to reset the password for your Auditova account.
>
> **Reset your password**: `{{ .ConfirmationURL }}`
>
> This link is personal to you and expires according to your Supabase Auth
> settings. If you did not request a reset, ignore this email—your password has
> not changed.

Set the Supabase site URL to `https://app.auditova.cloud` and allow the callback
URL `https://app.auditova.cloud/auth/callback`.
