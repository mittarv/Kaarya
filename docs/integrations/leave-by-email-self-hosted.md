# Leave by email

Kaarya supports two ways to receive leave mail. Employees always write to the entity's existing leave address (company email, alias, or Google Group). The entity Superadmin selects the connection method under **Entities → Configure Leave by email**.

## Mailbox or alias (IMAP — recommended for self-hosters)

Works on any deployment (Docker Compose, VPS, Cloud Run, Kubernetes behind HTTP Ingress) using standard outbound IMAP over TLS (port 993) — no public port 25, no extra LoadBalancer, no DNS MX changes, and no inbound mail domain needed.

1. Turn on 2-Step Verification on the mailbox Kaarya will read and create an App Password (for Gmail / Google Workspace, use IMAP server `imap.gmail.com`).
2. Select **Mailbox or alias (IMAP)**, enter the address employees email (for example `leaves@company.com` or an alias), the IMAP server (`imap.gmail.com`), the mailbox login email, its app password, and optionally a dedicated **Folder or label** (defaults to `INBOX`, useful when sharing an existing inbox with other mail).
3. If employees email a **Google Group**, add that mailbox (or a member group it belongs to, such as `hr@company.com` inside `leaves@company.com`) as a member of the leave group with **Each email** delivery and **Author's address** as the default sender. Keep **Subject prefix** and **Email footer** turned off on the group(s) so the sender's DKIM signature remains intact; for nested groups, allow the leave group to post to the member group. Existing group members continue receiving copies as usual.
4. _(Optional)_ In Gmail/Outlook, create a filter (`To: leaves@company.com` → Apply label `Leave`) and enter `Leave` in **Folder or label**. When testing with Google Groups, send the test email from a **different** active employee account (Google Groups does not deliver your own sent email back to your inbox).
5. Kaarya tests the IMAP connection before saving, stores the password encrypted, checks for new messages every minute, verifies sender authentication (DMARC or aligned DKIM), and silently skips mail in that folder not addressed to the configured leave address.

## Direct group SMTP (optional operator-hosted inbound)

1. The instance operator configures Kaarya's inbound mail domain once (below).
2. The entity Superadmin selects **Direct group SMTP**, enters the group address (for example `test@company.com`), and saves.
3. Kaarya displays a private address such as `a1b2…@inbound.kaarya.example`. Copy it into the group's **Members** list. Set delivery to **Each email** and the default sender to **Author's address**, so Kaarya can identify the employee. Keep subject prefixes and group footers off so DKIM stays intact. If the group blocks external members, its Google Workspace or Microsoft 365 administrator must allow this recipient or route a copy to it.
4. An active employee emails the group from the work email on their Kaarya profile. Existing group members still receive the message. Kaarya receives its copy and creates the request. Check **Leave & Attendance → Leave by email → Recent email activity**.

The private address is generated in Kaarya code and stored against one entity. It is not a Gmail user or a new paid mailbox. Keep it within the group settings. The domain's MX points to Kaarya, not to the company's mail server. **Do not change the company's main MX records.**

### Receiver security limits

The SMTP listener is an inbound-only receiver, not a general mail relay. It accepts one recipient per message, and that recipient must be a saved leave address for an entity with Leave by email enabled. Both the SMTP receiver and the IMAP poller accept messages only when DMARC passes or a passing DKIM signature aligns with the sender domain; local authentication bypass is available only outside production for loopback SMTP tests. SMTP messages are limited to 1 MiB. Each API process also limits SMTP connections to 30 total and 10 per source IP, closes idle connections after 60 seconds, and accepts at most 30 authenticated messages per entity per minute. Excess mail receives a temporary SMTP response so the sender can retry.

These in-process rate limits reset when the API restarts and apply separately to each API replica. They are defense in depth, not a distributed quota; retain infrastructure-level connection and abuse monitoring when running multiple replicas.

## One-time instance operator setup for group email

The Kaarya API needs a stable public SMTP host, a dedicated inbound domain, and incoming TCP port 25. An HTTPS-only host cannot receive normal Internet email. The API container listens on 2525; map public port 25 to it. Example:

```text
LEAVE_EMAIL_INBOUND_DOMAIN=inbound.kaarya.example
LEAVE_EMAIL_SMTP_HOSTNAME=mx.inbound.kaarya.example
LEAVE_EMAIL_SMTP_PORT=2525
LEAVE_EMAIL_SMTP_TLS_CERT_FILE=/run/secrets/mail-cert.pem
LEAVE_EMAIL_SMTP_TLS_KEY_FILE=/run/secrets/mail-key.pem
```

Add `mx.inbound.kaarya.example A <server-public-IP>` (DNS only) and `inbound.kaarya.example MX 10 mx.inbound.kaarya.example`. Map public port 25 to the API listener on 2525. Preserve the connecting sender's IP address for email authentication. Restart the API and check for `Leave email SMTP listening`. This DNS setup is done **once per Kaarya instance**, not for each entity or group. The receiver accepts only configured private addresses and never relays outgoing mail.

## Employee email format

```text
Subject: Leave request

Leave type: Casual Leave
Dates: tomorrow
```

`Dates: today` or a date range such as `Dates: 02/12/2026 to 04/12/2026` also works. Without a type, Kaarya uses an active Sick Leave type. The employee's nonworking days and entity holidays are excluded. When balance runs out, Kaarya records uncovered working days as unpaid leave and alerts users with leave or attendance access. The normal leave approval setting still applies.

## Local parser test

For development only, set `LEAVE_EMAIL_INBOUND_DOMAIN=inbound.test.example`, `LEAVE_EMAIL_SMTP_HOSTNAME=localhost`, and `LEAVE_EMAIL_SMTP_PORT=2525`. Restart the API, save a group setup, then run `tsx src/scripts/send-test-leave-email.ts employee@company.com test@company.com <generated-Kaarya-address>` from `apps/api`. This checks Kaarya's parser, **not** delivery from Google or Microsoft. A real group test requires the public receiver above.
