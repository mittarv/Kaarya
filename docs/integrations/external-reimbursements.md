# External reimbursement provider contract

Kaarya imports claims from an external provider using a pull API. Configure the URL as the provider's claims endpoint. The endpoint must be HTTPS, resolve to a public host, and return JSON. Kaarya sends `GET` with `Accept: application/json`; if a bearer token is configured, it also sends `Authorization: Bearer <token>`. Redirects are rejected.

## Response

Return either a JSON array or an object with a `data` array. The response may contain up to 5,000 claims and must be no larger than 1 MB.

```json
{
  "data": [
    {
      "externalId": "expense-1042",
      "employeeEmail": "alex@example.com",
      "title": "Client travel",
      "category": "Travel",
      "expenseDate": "2026-11-25",
      "description": "Taxi to client office",
      "currency": "INR",
      "amountClaimed": 850.5
    }
  ]
}
```

Required fields:

- `externalId`: stable provider-side claim ID; Kaarya uses it to make repeated imports idempotent.
- `employeeEmail` (preferred): must match an active employee's Kaarya work email (case-insensitive). `email` is accepted as an alias. If neither email field is present, `employeeNumber` may be used instead and must match an active Kaarya employee number.
- `title`, `category`, and `expenseDate` (`YYYY-MM-DD`).
- `currency`: 3-letter code; defaults to `INR` if omitted.
- `amountClaimed`: positive numeric amount.
- `description`: optional; defaults to an empty string.

Claims with an invalid shape or unmatched employee are skipped. New claims enter Kaarya as `submitted` and follow the existing employer review, finance approval, disbursement, and payroll flow. A provider may update a claim while its Kaarya status is still `submitted`; after an employer changes its status, later syncs do not overwrite that claim. Categories are created on first import with the external category name. Receipt attachments and provider-side status values are not imported by this contract.

In external mode, employees can view only their imported claims in My Reimbursements; filing and modifying claims there is disabled. Employers continue to see claims in the usual review and payroll queues (no create form). Sync runs when an authorized reimbursement administrator clicks **Sync now**.
