# Sign-in emails

Supabase sends these two emails itself, so they are not deployed with the site. After a change of `docs/copy-it.md` (`email.accesso.*`, `email.veste.*`) or of the layout, run `npm run email:accesso` and paste them again.

In the dashboard of each project (`dev/` and `prod/` are different files), **Authentication → Emails → Templates**:

| Template | Subject | Body |
| --- | --- | --- |
| Confirm signup | `Conferma la tua email · Casa di Marina` | all of `confirm-signup.html` |
| Reset password | `Scegli una nuova password · Casa di Marina` | all of `reset-password.html` |
