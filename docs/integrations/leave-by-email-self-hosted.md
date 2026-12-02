# Leave by email

Employees email the company's existing leave address, alias, or Google Group, and Kaarya automatically creates the leave request.

Kaarya reads incoming leave messages over standard **outbound IMAP (TLS port 993)** every 60 seconds. It works cleanly on any self-hosted deployment (Docker Compose, VPS, Cloud Run, Kubernetes behind standard HTTP Ingress) with **zero public port 25, zero LoadBalancer changes, and zero DNS MX changes**.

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
   - Click **Check mailbox and save**. Kaarya validates the IMAP connection and folder before saving and stores the app password encrypted.
5. **Test from a different employee account**:
   - Google Groups does not deliver your own sent message back to your inbox. Send a test email from a **different** active employee's work email, wait ~60 seconds, and check **Leave & Attendance → Leave by email → Recent email activity**.

## Security & authentication

- Every incoming leave email is verified with `mailauth` (DMARC pass or aligned DKIM pass) before creating leave.
- Temporary DNS errors are retried automatically on the next 60-second poll without skipping the email.
- Mail in the polled folder not addressed to the configured leave address is ignored silently.
- App passwords are encrypted at rest and never returned by API responses or logs.

## Employee email format

```text
Subject: Leave request
Leave type: Casual Leave
Dates: 02/12/2026 to 04/12/2026
```

`Dates: today` or `Dates: tomorrow` also works. Without a leave type, Kaarya uses an active Sick Leave type. Nonworking days and entity holidays are excluded. When balance runs out, uncovered working days are recorded as unpaid leave and users with leave/attendance access are alerted.
