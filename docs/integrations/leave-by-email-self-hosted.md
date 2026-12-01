# Leave by email: self-hosted receiver

Kaarya receives leave mail over SMTP. It does not need a Gmail account, Google Group, IMAP password, webhook provider, or additional paid mailbox. The receiver is disabled until the instance operator enables it.

## What the instance operator does once

1. Give the API server a stable public hostname, for example `mx.example.com`. Point an A or AAAA record at the server's public IP.
2. Allow **incoming TCP port 25** to reach the API process. For containers, publish port 25 to the configured listener port. Do not publish the local test port to the internet.
3. Provide a TLS certificate and private key for the mail hostname, readable by the API process. Configure:

   ```text
   LEAVE_EMAIL_SMTP_HOSTNAME=mx.example.com
   LEAVE_EMAIL_SMTP_PORT=25
   LEAVE_EMAIL_SMTP_TLS_CERT_FILE=/run/secrets/mail-cert.pem
   LEAVE_EMAIL_SMTP_TLS_KEY_FILE=/run/secrets/mail-key.pem
   ```

4. Restart the API. The log line `Leave email SMTP listening` confirms the listener started. The API does not relay outgoing mail through this port and accepts only addresses configured for entities with Leave by email enabled.

The API needs a host that can accept direct incoming SMTP. An HTTPS-only hosting platform cannot receive MX delivery by itself. Keep the DNS A/AAAA and MX records pointed at a stable public host. If the host cannot expose port 25, this direct receiver cannot be used there.

## What a Superadmin does for each entity

1. Enable **Leave by email** in the entity features.
2. Open **Configure Leave by email** and enter a dedicated address such as `leave@leave.company.com`.
3. Add the DNS record shown in the setup dialog: `leave.company.com MX 10 mx.example.com`. Leave `company.com`'s existing MX records unchanged.
4. Send a test message from an active employee's Kaarya work email. Under **Leave & Attendance → Leave by email**, check **Recent email activity** for the result.

Only one entity can use a receiving address. Existing mailbox or group settings must be saved again in the new direct receiver setup. They are not automatically transferred because doing so could silently change mail routing.

## Message format

Subject: `Leave request`

Body:

```text
Leave type: Casual Leave
Dates: 01/12/2026 to 03/12/2026
```

`Dates: today` and `Dates: tomorrow` also work. If no type is named, Kaarya uses an active Sick Leave type. Employee shift days and entity holidays are excluded. If the requested leave balance runs out, Kaarya records the remaining working days as unpaid leave and alerts users with leave or attendance access.

## Security and delivery

- The receiver accepts **one recipient** per message, limits messages to **1 MiB**, and rejects addresses that are not configured and enabled. It never acts as a general SMTP relay.
- For internet delivery, the message must pass DMARC or an aligned DKIM signature. A text `From:` field by itself is not trusted. Mail with temporary processing errors receives an SMTP 451 response so the sending server can retry. Duplicate Message-ID values do not create duplicate leave requests.
- The raw email is processed in memory and is not saved. The activity log stores sender, result, and dates, without the message body.
- A separate local-only development path skips email authentication for connections from loopback so you can test the parser without setting up DNS.

## Local test without DNS

Set `LEAVE_EMAIL_SMTP_PORT=2525` and `LEAVE_EMAIL_SMTP_HOSTNAME=localhost` in the API environment, restart it, save an address in the entity setup, then run this from the same computer:

```bash
pnpm --filter @hrms/api exec tsx src/scripts/send-test-leave-email.ts employee@company.com leave@leave.company.com
```

The test helper connects to `127.0.0.1:2525` by default. It must not be used as a production sender; the loopback authentication bypass is disabled in production. The employee address must match an active Kaarya employee. Check Recent email activity after sending.
