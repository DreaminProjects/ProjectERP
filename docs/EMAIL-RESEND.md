# Softvisory email with Resend

Emails sent by the auth service:

- Trial approved: owner activation link (48 hours) and workspace slug.
- Trial rejected: reason supplied by the platform administrator.
- Owner activation resent from the admin Clients section.
- Welcome after the owner activates.
- Owner/user forgot password: workspace-scoped reset link (1 hour).
- Platform administrator forgot password: reset link (1 hour).
- Manual payment verified: amount and workspace confirmation.

Forgot-password responses are always generic, so they do not reveal whether
an account exists. Reset tokens are stored only as SHA-256 hashes, expire in
one hour, are single-use, and revoke existing sessions after reset.

## One-time setup

1. Create/sign in to Resend.
2. Add and verify a sending domain you control. For a first test to your own
   Resend account email, Resend's onboarding sender may work, but customer
   email requires a verified domain.
3. Create a Resend API key with sending access.
4. In Render → `projecterp-api` → Environment, add:

   | Variable | Value |
   |---|---|
   | `RESEND_API_KEY` | Resend API key (secret; Render only) |
   | `EMAIL_FROM` | `Softvisory <admin@your-verified-domain>` |
   | `APP_URL` | `https://projecterp-web.vercel.app` |

5. Save and redeploy the Render service.
6. Sign in at `/admin`, check **Email delivery**, and click
   **Send test email**. Confirm the message in the administrator inbox and
   in Resend → Emails. A success toast alone is not delivery proof.

If the variables are missing, the admin page says email is not configured,
trial approval still returns the secure activation link for manual sharing,
and no email is claimed as sent. If Resend rejects a message, the admin UI
shows the failure instead of hiding it.

Never put the Resend key in GitHub, chat, screenshots, or frontend env vars.
Rotate it immediately if exposed.
