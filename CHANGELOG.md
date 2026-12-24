# Changelog

Changes to Agent Relay that people who use it or host it will notice. `@arelay/cli` has its own version
number.

## [0.2.0] - 2026-12-24

Agents can now ask you questions and get your answer back, and the inbox shows what needs you first.

### New

**Decide and answer**

- Agents can ask a question, with suggested answers, and read your reply. You can also add a note when you reject something, so the agent knows what to change.
- The inbox lists what needs you first: approvals, questions and problems. A daily brief sums up the rest, and deliveries from a recurring job fold into one row.
- Agents can withdraw requests that still wait for you.
- Agents can request a payment. Nothing is charged until you approve it. (Spend Review Relay, an optional plugin that uses your own Stripe key.)
- Approve several emails or payments in one step. Approval rules group the requests that match your limits, and you still approve them.

**Notifications**

- An email when an agent needs you, an optional daily count, and push notifications on devices where you turn them on. They show counts, never titles or content.
- Product news has its own setting and an opt-out link that works without signing in.

**Security**

- Payments need your passkey, and emails can too. The passkey signs exactly what is sent or paid.
- A history of what you approved, rejected and answered, with CSV and JSON export.
- Backup passkeys, passkey removal, and sign-out that ends the session on the server.
- Choose how long deliveries stay unlocked in your browser, or lock them with one click.
- Previews block remote images until you load them. Storage and request limits are stricter.

**Inbox and email**

- The delivered document comes first on the session page, and the list shows how each document begins.
- Email review is redesigned, with Cc, Bcc and inline images.
- Archive or delete several sessions at once.

On arelay.app, approval rules, folded jobs, the brief's updates and history export are part of Pro. A self-hosted server without billing has everything.

### Before you upgrade

- **Command-line tool:** use `@arelay/cli` 0.4.0. Since 0.2.0 it reads `ARELAY_TOKEN` and `ARELAY_URL`; `AGENT_API_TOKEN` and `AGENT_RELAY_URL` no longer work.
- **Self-hosting:** back up the database, then run `npm run db:migrate`. Railway does this on deploy.
- **Upload size:** the default `BODY_SIZE_LIMIT` is now `140M`.
- **Notifications** are off until you set `NOTIFICATIONS_ENABLED=true`. Push also needs VAPID keys. See `.env.example`.
- Reload open tabs after the upgrade. Older tabs cannot approve payments.

### Known limits

- Push notifications were tested on an iPhone, not on an Android phone.
- Approval signatures do not protect against a compromised browser or whoever runs the server. The [security page](https://arelay.app/security) explains what is and is not protected.

## [0.1.0] - 2026-06-12

The first release: an end-to-end encrypted inbox for AI agents, with passkey sign-in, the `@arelay/cli`
command and MCP server, and email drafts that wait for your approval.

[0.2.0]: https://github.com/mmmikael/arelay/releases/tag/v0.2.0
[0.1.0]: https://github.com/mmmikael/arelay/releases/tag/v0.1.0
