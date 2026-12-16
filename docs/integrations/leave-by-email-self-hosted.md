# Leave by email

Employees email the company's existing leave address, alias, or Google Group, and Kaarya automatically creates the leave request.

Kaarya reads incoming leave messages over standard **outbound IMAP (TLS port 993)** at the times chosen for that entity (one or two times; 11:00 and 23:00 in the entity timezone if none are chosen), and also when mailbox settings are saved. It works cleanly on any self-hosted deployment (Docker Compose, VPS, Cloud Run, Kubernetes behind standard HTTP Ingress) with **zero public port 25, zero LoadBalancer changes, and zero DNS MX changes**.

## How to set it up

1. **Choose the inbox Kaarya will read**:
   - Pick a dedicated or shared inbox (for example an HR/ops mailbox, or a team member inbox that receives leave emails).
   - On Gmail / Google Workspace, enable **2-Step Verification** on that account and create a 16-character **App Password**. Use `imap.gmail.com` as the IMAP server.
2. **If employees email a Google Group (e.g. `leaves@company.com`)**:
   - Add that inbox — or a group it belongs to, such as `hr@company.com` — as a member of `leaves@company.com`.
   - Set subscription delivery to **Each email** and default sender to **Author's address** so Kaarya sees the employee's work email.
   - Turn **Subject prefix** and **Email footer** **off** on the group(s) so the sender's DKIM signature stays intact.
   - If using nested groups (`leaves@company.com` → `hr@company.com`), allow `leaves@company.com` to post to `hr@company.com`.
   - Existing group members continue receiving copies as usual.
3. **Optional — keep your inbox organized with a label/folder**:
   - Create a filter rule (`To: leaves@company.com` → Apply label `Leave`) and enter `Leave` in **Folder or label** in Kaarya.
   - If you keep `INBOX`, Kaarya automatically ignores unrelated emails in that mailbox.
4. **Configure in Kaarya Superadmin**:
   - Open **Entities → Edit → Configure Leave by email**.
   - Enter the leave/group address employees email, IMAP server (`imap.gmail.com`), mailbox login email, optional folder/label (`INBOX` or `Leave`), and the app password.
   - Choose one or two check times. The pickers start at 11:00 and 23:00. Entity admins can change these later under **Leave & Attendance → Configuration**.
   - Click **Check mailbox and save**. Kaarya validates the IMAP connection and folder before saving and stores the app password encrypted.
5. **Test from a different employee account**:
   - Google Groups does not deliver your own sent message back to your inbox. Send a test email from a **different** active employee's work email. Saving the mailbox reads it immediately; after that Kaarya reads it at the chosen times. Then open **Leave & Attendance → Leave by email → Recent email activity**.

## Security & authentication

- Every incoming leave email is verified with `mailauth` (DMARC pass or aligned DKIM pass) before creating leave.
- Temporary DNS errors are retried at the next configured check without skipping the email. Saving mailbox settings also starts one check immediately.
- Mail in the polled folder not addressed to the configured leave address is ignored silently.
- App passwords are encrypted at rest and never returned by API responses or logs.

## Employee email format

```text
Subject: Leave request
Leave type: Casual Leave
Dates: 21/12/2026 to 23/12/2026
Reason: Family function
```

Accepted date lines:

- `Dates: today`
- `Dates: tomorrow`
- `Dates: 21/12/2026` or `Dates: 21/12` (day/month, with or without the year)
- `Dates: 21st December to 23rd December` or `Dates: 21st December 2026 to 23rd December 2026`
- `Dates: 17th to 21st December` (the month can follow the day numbers)
- `17-21` or `21st to 23rd` with no month is not submitted. Kaarya emails the employee and asks them to resend it.

Weekly offs for that employee are never deducted, and entity holidays are not deducted either. Only working days are marked, whether the span is 3 days or 9 days.

Name the leave type exactly (`Casual Leave`, `Sick Leave`, and so on). Kaarya deducts that type only. If the balance is not enough, the remaining working days are recorded as unpaid leave. The employee is emailed, and so are people with leave or attendance access.

If the message leaves out the month, or does not name a leave type, nothing is added to the leave record. Kaarya emails that employee and says what was missing. A later date in the same email can still use a month or leave type named earlier, such as “Casual Leave on 21 Dec and 23 Dec” or “16 Dec to 17 Dec and from 18 to 23”.

## Replacing a direct SMTP receiver

Older setups stored only the inbound address and did not save an IMAP mailbox. This version does not accept mail on port 25. Before deploying it, open each of those entities and save the member mailbox that actually receives the leave address. Until that mailbox is saved, Leave by email shows an error and does not create requests. Kaarya cannot read a group that has no connected inbox.
