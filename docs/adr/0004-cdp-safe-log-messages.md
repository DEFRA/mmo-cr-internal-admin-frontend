# 0004. CDP-safe log messages and personal data redaction

- Status: Accepted
- Date: 2026-12-17

## Context

The CDP log pipeline obfuscates the `message` field with regular expressions before it is indexed in OpenSearch. The
patterns live in
[cdp-logs-pipeline.json](https://github.com/DEFRA/cdp-libraries/blob/main/packages/cdp-log-pipeline/src/config/cdp-logs-pipeline.json).
Some patterns are keyword-led. They replace the keyword, plus the text that follows it, with `******`:

- `user`/`USER`/`username`
- `name`/`Name`/`NAME`
- `address`
- `street`
- `postcode`

An Admin portal message such as `[USER-ADMIN][USER][listUsers]` would become `[******][listUsers]`, which breaks
traceability. The same audit on the backend services showed that CDP does **not** reliably protect personal data: a
quoted email is not masked, and the `error.message` and `error.stack_trace` fields are never obfuscated.

## Decision

1. **Name our own tokens so they never trigger CDP.** This frontend uses `ACCOUNT`/`ACCOUNTS` instead of `USER`, and the
   data key `errorType` instead of `errorName`. Avoid these keywords in JOURNEY, ENTITY, JS_FUNCTION and MESSAGE tokens
   and in data keys: `user`, `name`, `address`, `street`, `postcode`, `pass`/`password`, `card`, `visa`,
   `registration`, `driving`, `passport`, `birth`/`dob`/`born`.
2. **Apply a safety net centrally.** `formatLogMessage` passes every message through `toCdpSafe` in
   `src/server/common/helpers/logging/cdp-safe.js`:
   - Email addresses become `REDACTED-EMAIL` and UK phone numbers become `REDACTED-PHONE`.
   - Where CDP would mask it, the trigger keyword loses its vowels after the first letter (`USER_CREATED` becomes
     `USR_CREATED`).
   - A standalone keyword followed by `=` or `:` is left for CDP to mask, because it looks like personal data. The
     genuinely sensitive patterns (password, card, registration, driving licence, passport, date of birth, tagged PII)
     are never touched.
3. **Redact personal data from errors.** `logError` logs `toSafeError(error)`: a MongoDB driver error keeps only its name
   and code, and any other error has email addresses redacted from its message and stack. The original error is still
   the one rethrown.
4. Configuration error messages that name `SESSION_COOKIE_PASSWORD` are logged as `SESSION_COOKIE_PASSWD`, so CDP does not
   mask the message.

## Consequences

### Positive

- Every message the Admin portal emits reaches OpenSearch intact. This was checked by replaying the messages captured
  from the test suite through the CDP patterns: 0 are altered.
- Emails no longer leak through error fields.

### Negative / Trade-offs

- A value CDP would have masked is written with the de-vowelled keyword. Search for the de-vowelled form, or by
  `trace.id` or reference.
- The 16 patterns are copied from CDP. Re-copy them if CDP changes its pipeline configuration.

### Compliance & Governance

- DEFRA logging standards: no PII in logs; the CDP obfuscation remains as a second line of defence.
- None — fully compliant.
