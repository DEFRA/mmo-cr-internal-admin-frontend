# 0003. Structured traceable log message format

- Status: Accepted
- Date: 2026-12-17

## Context

Support and operations need to trace what staff did in the Admin portal (searches, record views, exports, notes and
account changes) and follow one Catch Record across applications from logs alone. The existing logs were free-form
strings, and the Entra sign-in logs used a one-off format that was not shared with the rest of the service.

## Decision

Server-side code logs through one utility, `src/server/common/helpers/logging/trace-log.js` (`logInfo`, `logWarn`,
`logDebug`, `logError`), which writes bracketed messages:

`[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION][MESSAGE][extra...]`

For example `[CATCH-RECORD-VIEW][A45352202606151201][FISHING-TRIP][profileController][VIEWED][{"version":"latest"}]`.
The `REFERENCE` token is omitted when no reference is known. Brackets and line breaks in values are stripped (this
prevents log forging) and objects are written as JSON.

**Tokens are free-form literal strings.** `JOURNEY`, `ENTITY` and `MESSAGE` are literals chosen per function
(upper-kebab-case recommended). There is no shared constants file; repeated literals are file-local constants.

**What is instrumented:**

- Route controllers that search, view, export, add notes or change account and vessel-link state.
- The Entra/OIDC staff sign-in, callback, sign-out and session/access checks, through `authLog`
  (`src/server/common/helpers/admin-auth/auth-log.js`), which logs outcomes and reason codes only.
- The error-page handler (`catchAll`): the status code and error code only.
- Service lifecycle: server start, unhandled rejections, session cache engine selection and Redis connection.

The Admin portal does not currently call backend HTTP APIs (data is session-scoped mock data, see ADR 0001). When
backend API clients are added they must log service name, method, route template, status code and duration, and never the
full URL, query string, headers or bodies.

**Levels:** `logInfo` for state changes and lifecycle, `logDebug` for reads, `logWarn` for expected denials, client
errors and validation failures, `logError` for unexpected failures. Request handlers pass `logger: request.logger`
so the message carries the request trace id.

**When to log:** log `SUCCESS` (or the outcome) after the work is done. In a `catch`, log with `logError` and rethrow the
same error, or keep the existing catch behaviour exactly.

**Never log:**

- search filter values or query strings
- `request.payload` or form fields, and note text or any other free text
- session contents, cookies, tokens, Authorization headers, and OIDC code, state, nonce or ID token claims
- staff names or emails, user ids, Entra object ids and tenant ids
- the identities of impersonated or assisted users
- vessel ids, PLN and licence numbers
- raw error messages from auth or HTTP libraries

**Exception:** the Catch Record reference is logged as `REFERENCE`. See
[ADR 0005](./0005-exception-log-catch-record-reference.md).

## Consequences

### Positive

- Consistent, searchable logs from one small utility, with no personal data in them.
- Sign-in failures carry a reason code (for example `invalid_identity_token_claims`), which makes support easier.

### Negative / Trade-offs

- Existing log assertions in tests were updated for the new format.
- Sign-in logs no longer include the user id, tenant id or request path, so a failed sign-in cannot be tied to a person
  from the log alone. This is deliberate.

### Compliance & Governance

- Complies with the security instructions, except the Catch Record reference exception in ADR 0005.

See [ADR 0004](./0004-cdp-safe-log-messages.md) for how messages are kept intact through CDP log obfuscation.
