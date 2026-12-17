# 0005. Exception: log the Catch Record reference

- Status: Accepted
- Date: 2026-12-17

## Context

`.github/instructions/security.instructions.md` says never to log vessel or licence identifiers. Staff use the Admin
portal to search and view Catch Records. Support and operations need the Catch Record reference in logs to trace a single
record across applications (see [ADR 0003](./0003-structured-traceable-log-message-format.md)).

In the Admin portal the Catch Record is shown as a fishing trip, and its reference is the trip id (for example
`A45352202606151201`). In the backend services the reference has the form `GBR-{RSS}-{DDMMYY}-{HHMMSS}` and contains the
vessel RSS.

## Decision

This ADR overrules that instruction as a narrow, explicit exception. Only the Catch Record reference may be logged, as the
`REFERENCE` token, for cross-application traceability. In this frontend it is logged by the fishing-trip view, version
history and note controllers.

Other vessel and licence identifiers (vessel ids, PLN, licence numbers, raw RSS) remain prohibited in logs. So do user ids,
staff names and emails, and the identities of impersonated or assisted users.

The instruction file is intentionally left unchanged; this ADR is the authority for the exception.

## Rationale

- The reference is the business key shared across applications.
- It appears on receipts and in CSV exports as the Trip ID.
- It matches the exception already approved for the backend services.

## Consequences

### Positive

- Logs can be traced end-to-end across applications by one key.

### Negative / Trade-offs

- A vessel-derived value can appear in logs. It is limited to the reference only.

### Compliance & Governance

- Reviewers must treat the Catch Record reference in logs as allowed.
- Log retention and access are governed by CDP.
- Record security/DPO sign-off here when obtained.
- Deviation from the security instruction: recommend logging it with DEFRA Delivery Architecture
  (delivery.architecture@defra.gov.uk).
