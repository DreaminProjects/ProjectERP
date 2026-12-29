# HRMS-style UI trial and revert

Trial approved by Krishna on 2026-12-29: HRMS-style grouped sidebar,
workspace/search/date/profile topbar, five KPI cards, sales chart,
attention/CRM/announcements/quick-action panels — recreated patterns only,
Softvisory deep green, no HRMS code or assets copied. CRM and announcements
are labelled coming soon with no sample data.

## Revert point

- Previous live main before this trial: `fc563fbc49c6db5131fcab48278f0c4ab14aed8a`
  (merge of PR #42, Resend email system).
- Local equivalent commit: `81945f6`, tagged locally
  `revert-before-hrms-ui-2026-12-29`.
- The clean-minimal UI commit `2bfd3a6` is the parent of this trial branch
  and is also preserved if Krishna prefers that look instead.

## Exact revert procedure

If the trial PR is merged and Krishna does not like it:

1. On GitHub, open the trial pull request and choose **Revert**, or create a
   branch from current `main` and run
   `git revert -m 1 <trial-merge-commit-sha>`.
2. Open the revert pull request, merge it, and wait for Vercel/Render deploy.
3. Verify `https://projecterp-web.vercel.app` loads, backend health is ready,
   and sign-in/dashboard render the previous UI.

This is a frontend-only UI trial: no database migration, no data change, so
reverting the merge restores the previous interface without touching records.
