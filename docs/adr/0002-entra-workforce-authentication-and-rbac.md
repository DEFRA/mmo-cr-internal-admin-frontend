# 0002. Microsoft Entra workforce authentication and role-based access control

- Status: Accepted
- Date: 2026-12-15

## Context

The Admin application currently uses mock sign-in and prototype role switching
(see ADR 0001). It must authenticate staff against a dedicated Microsoft Entra
ID workforce-tenant app registration and enforce the approved business-role
permissions on the server.

## Decision

1. Use OpenID Connect Authorization Code flow as a confidential web client with
   PKCE. The tenant ID, client ID, client secret, callback URI, and post-logout
   URI are provided through environment configuration; secrets are provided by
   the platform secret store.
2. Discover metadata only from the fixed Microsoft Entra tenant authority.
   Validate the authorization response and ID token, including signature,
   issuer, audience, tenant, expiry, state, nonce, and PKCE. Never trust a
   role or identity value from the browser or an unvalidated token.
3. Keep the minimum validated identity and role data in the existing server-side
   Yar session. Rotate the session after authentication, force server-side
   storage, use secure cookies in deployed environments, and clear the session
   before redirecting to Entra sign-out.
4. Map every value in the validated `roles` claim to the Admin
   role-permission matrix and combine the assigned roles' permissions. App
   roles are assigned through AD groups. Role values are matched ignoring case
   and separators; unknown values are ignored and logged, and access is denied
   when no recognized role is assigned.
   Enforce permissions on every protected route and mutation, and render
   navigation/actions according to the same policy. Unresolved permissions
   fail closed.
5. Mock authentication and role preview are allowed only in local development
   and tests. They cannot be enabled in production.

## Consequences

- The registration must be a single-tenant workforce web application with
  exact environment-specific redirect and post-logout URIs, configured app
  roles, and staff assignments. App role values are listed in the README and
  must match a role key, or a mapped Entra app role value (`entraRoles`), in
  the Admin permission policy.
- Client secrets are never committed or placed in frontend code; use the CDP
  secret store and a rotation process.
- Roles removed in Entra take effect when the user next authenticates unless
  an additional server-side revocation mechanism is introduced.
- Matrix entries marked TBC and Full Ops catch-record mutations pending approval
  remain denied until business owners confirm them.
