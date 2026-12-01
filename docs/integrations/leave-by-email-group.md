# Leave by email through a Google Group

Google Groups distribute email but do not provide an IMAP mailbox. The **From a Google Group** option therefore needs an email receiver that receives a copy from the group and posts the original message to Kaarya. The existing **From a mailbox** option continues to use IMAP.

## Setup with a Cloudflare Email Worker

1. Create a dedicated Google Group, for example `leave@company.com`. Restrict **Who can post** to employees in your Workspace. Avoid a general group such as `everyone@company.com`.
2. Configure [Cloudflare Email Routing on a subdomain](https://developers.cloudflare.com/email-service/configuration/subdomains/), for example `inbound.company.com`, and create a route for `leave@inbound.company.com` to an Email Worker. Keep the apex domain's Google Workspace MX records unchanged. Deploy [`worker.js`](../../examples/leave-email-cloudflare-worker/worker.js) as the Email Worker.
3. Add `leave@inbound.company.com` as a member of the Google Group. The Group must allow this external member to receive messages.
4. In Kaarya Superadmin, enable **Leave by email** for the entity, choose **From a Google Group**, enter the Group address, and save. Copy the receiving URL and one-time token. Configure them as the Worker's `KAARYA_INBOUND_URL` and `KAARYA_INBOUND_TOKEN` secrets. Saving the group setup again rotates the token, so update the Worker too.
   The receiving URL must be publicly reachable by the mail service. A `localhost` URL works only for local API tests and cannot receive real Google Group mail; an offline ngrok URL also cannot receive it. Deploy the feature before using the public Kaarya URL.
5. Send a test from an employee work email to the Group with subject `OOO - Sick Leave` and body `Dates: tomorrow`. Check **Leave by email** activity under Leave & Attendance. The first delivery will update the connection status. Kaarya only processes subjects containing `OOO`, `out of office`, `leave request`, or `on leave`.

The receiver sends `POST` to `/api/inbound/leave-email/:entityId` with `Content-Type: message/rfc822`, `Authorization: Bearer <token>`, and the unmodified RFC 822 email as the request body (maximum 1 MB). Kaarya checks that the message is addressed to the configured Group, matches the sender to one active employee in that entity, and reuses the normal date, leave type, balance, and notification logic. Duplicate Message-IDs are ignored. The endpoint accepts no browser session; the token is shown only when saved and stored as a hash.

**Security:** the token authenticates the receiver, not the employee. Keep Group posting restricted to trusted employees and use a receiver that verifies sender authentication. Email From headers can be forged. Do not expose the token in source code or logs.
