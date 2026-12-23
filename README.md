# mmo-cr-internal-admin-frontend

[![Security Rating](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_mmo-cr-internal-admin-frontend&metric=security_rating)](https://sonarcloud.io/summary/new_code?id=DEFRA_mmo-cr-internal-admin-frontend)
[![Quality Gate Status](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_mmo-cr-internal-admin-frontend&metric=alert_status)](https://sonarcloud.io/summary/new_code?id=DEFRA_mmo-cr-internal-admin-frontend)
[![Coverage](https://sonarcloud.io/api/project_badges/measure?project=DEFRA_mmo-cr-internal-admin-frontend&metric=coverage)](https://sonarcloud.io/summary/new_code?id=DEFRA_mmo-cr-internal-admin-frontend)

Core delivery platform Node.js Frontend Template.

- [Requirements](#requirements)
  - [Node.js](#nodejs)
- [Server-side Caching](#server-side-caching)
- [Redis](#redis)
- [Web Administration Portal UI (walkthrough)](#web-administration-portal-ui-walkthrough)
- [Microsoft Entra ID authentication](#microsoft-entra-id-authentication)
- [Local Development](#local-development)
  - [Setup](#setup)
  - [Development](#development)
  - [Production](#production)
  - [Npm scripts](#npm-scripts)
  - [Update dependencies](#update-dependencies)
  - [Formatting](#formatting)
    - [Windows prettier issue](#windows-prettier-issue)
- [Docker](#docker)
  - [Development image](#development-image)
  - [Production image](#production-image)
  - [Docker Compose](#docker-compose)
  - [Dependabot](#dependabot)
  - [SonarCloud](#sonarcloud)
- [Licence](#licence)
  - [About the licence](#about-the-licence)

## Requirements

### Node.js

Please install Node Version Manager [nvm](https://github.com/creationix/nvm)

To use the correct version of Node.js for this application, via nvm:

```bash
cd mmo-cr-internal-admin-frontend
nvm use
```

## Server-side Caching

We use Catbox for server-side caching. By default the service will use CatboxRedis when deployed and CatboxMemory for
local development.
You can override the default behaviour by setting the `SESSION_CACHE_ENGINE` environment variable to either `redis` or
`memory`.

Please note: CatboxMemory (`memory`) is _not_ suitable for production use! The cache will not be shared between each
instance of the service and it will not persist between restarts.

## Redis

Redis is an in-memory key-value store. Every instance of a service has access to the same Redis key-value store similar
to how services might have a database (or MongoDB). All frontend services are given access to a namespaced prefixed that
matches the service name. e.g. `my-service` will have access to everything in Redis that is prefixed with `my-service`.

If your service does not require a session cache to be shared between instances or if you don't require Redis, you can
disable setting `SESSION_CACHE_ENGINE=false` or changing the default value in `src/config/index.js`.

## Proxy

We are using forward-proxy which is set up by default. Services are automatically configured with the proxy environment variables when deployed.

Node.js 24 uses these variables to route outbound HTTP(S) requests through the proxy:

NODE_USE_ENV_PROXY=1
HTTPS_PROXY=...
NO_PROXY=...

No additional proxy configuration is required in the service.

## Web Administration Portal UI (walkthrough)

The admin UI is being built section by section from
[the implementation brief](design/plans/admin-ui-implementation-brief.md) and the
screenshots in [`design/admin-screens/`](design/admin-screens/). It uses mock data.

- Local development and automated tests use mock sign-in by default. In local
  development, use `/role-preview/{role-key}` to preview the roles listed in the
  RBAC section below.
- Use `PORT=3001 npm run dev` if port 3000 is already in use.
- Implemented: sign in and out, portal home, the **Users** section (list with
  search, filters and pagination, create, confirmation, profile tabs, amend,
  deactivate, add or remove a vessel, notes), the **Vessels** section (list with
  search, filters, pagination and CSV export, vessel profile with Users, Fishing
  trips, History and Notes tabs, add or remove a user) and the **Fishing trips**
  section (list with search, date range and other filters, trip details with Catch
  breakdown, History and Notes tabs, original and amended versions, version history)
  and the **Trip breakdown** page (catch by species with search, filters, pagination
  and CSV export) and the **Audit log** (search, date, staff member and record type
  filters, with links to the user, vessel or trip) and **Banner message** (view and
  update the service message).
- The trip details layout **Archive** page lists the earlier layout options; each
  opens the current trip details page, as the archived variants are not built.
  Trip details pages use **Option 2 (two-column information)**, chosen after user
  research: trip details and record status side by side, with "Amend catch
  recording" at the top right for roles that can amend catch.
- Role-based access is enforced by the server policy
  (`src/server/common/helpers/admin-auth/permissions.js`): navigation, actions and
  pages are limited by assigned Entra app roles. Blocked pages show Access denied.
- List pages remember their search, filters and page, so "Back to ..." links from
  a user, vessel or trip return to the same results.
- Deactivated users can be reactivated from their profile (their previous status is
  restored).
- Amend catch recording, Download PDF and Access catch recording show a "not
  available yet" page: they have no destination in the prototype yet.
- Seed data: `src/server/common/mock-data/admin/`. Changes are kept in your session.
  Select **Clear data** in the portal home footer to reset them.

## Microsoft Entra ID authentication

Deployed environments sign staff in with **Microsoft Entra ID** in the Defra
workforce tenant ([ADR 0002](docs/adr/0002-entra-workforce-authentication-and-rbac.md)).
Selecting **Sign in with Microsoft** redirects to the Microsoft sign-in page; after
signing in (including any MFA) the user is returned to the Admin app. The Admin app
never sees the user's password. The Admin app registration is separate from the
External web application's.

| Variable                         | Purpose                                                         |
| -------------------------------- | --------------------------------------------------------------- |
| `ADMIN_AUTH_MODE`                | `workforce` (default when deployed); `mock` is local/test only  |
| `ENTRA_TENANT_ID`                | Workforce tenant (directory) ID                                 |
| `ENTRA_CLIENT_ID`                | Application (client) ID of the Admin app registration           |
| `ENTRA_CLIENT_SECRET`            | Client secret value, supplied from the platform secret store    |
| `ENTRA_REDIRECT_URI`             | Registered callback URL ending in `/auth/openid/return`         |
| `ENTRA_POST_LOGOUT_REDIRECT_URI` | Optional same-origin URL Entra returns to after sign-out        |
| `SESSION_COOKIE_PASSWORD`        | Unique secret of at least 32 characters for Yar session cookies |
| `SESSION_COOKIE_SECURE`          | Must be `true` in Production; defaults to Secure in production  |

The registered callback URLs are:

```text
https://mmo-cr-internal-admin-frontend.dev.cdp-int.defra.cloud/auth/openid/return
https://mmo-cr-internal-admin-frontend.test.cdp-int.defra.cloud/auth/openid/return
https://mmo-cr-internal-admin-frontend.perf-test.cdp-int.defra.cloud/auth/openid/return
https://mmo-cr-internal-admin-frontend.ext-test.cdp-int.defra.cloud/auth/openid/return
```

To sign in with Entra locally, `http://localhost:3000/auth/openid/return` must
also be registered. No logout URI is registered: when
`ENTRA_POST_LOGOUT_REDIRECT_URI` is unset, Entra shows its own signed-out page.
Configure the app registration as a single-tenant **Web** application, add the
callback URLs under its Web platform, and create a client secret. Do not enable
implicit or hybrid token grants. The service uses OIDC Authorization Code flow
with PKCE and does not require Microsoft Graph permissions for the current
identity and role claims. Store the client secret and session password in the
CDP secret store; never commit them or expose them to frontend code.

Each app role is assigned to an AD group, so staff get a role by being added to
that group. The token's role **Value** is matched to an Admin role ignoring case and
separators, so `ServiceManager`, `Service.Manager` and `service-manager` all mean
Service Manager. Role values that match no Admin role are ignored and logged
(`entra_roles_ignored`), and users with no matching role are denied access.
Assigning a user to the app with **Default Access** issues no role, so the user is
denied access.

The `MMO-CRS-ADMIN-APP-AUTH` registration defines these app roles, each assigned
to the matching `AG-Azure-MMO-CRS-*` group:

| Entra app role value                | Admin role                  |
| ----------------------------------- | --------------------------- |
| `MMO-CRS-Service-Management`        | Service Manager             |
| `MMO-CRS-Support-Admin`             | Service Manager             |
| `MMO-CRS-Vessel-Licence-Management` | Fishing Vessel Licensing    |
| `MMO-CRS-User-Management`           | Fishing Vessel Licensing    |
| `MMO-CRS-Helpline-Team`             | Helpline Team               |
| `MMO-CRS-Compliance-Team`           | Compliance / Investigations |
| `MMO-CRS-Operations-Team`           | Other Operations Team       |

FDST, Full Ops and Compliance with Licensing have no Entra app role yet. The
Admin role keys below are also accepted as role values:

| Accepted role value         | Admin role                  |
| --------------------------- | --------------------------- |
| `service-manager`           | Service Manager             |
| `fishing-vessel-licensing`  | Fishing Vessel Licensing    |
| `helpline`                  | Helpline Team               |
| `compliance`                | Compliance / Investigations |
| `other-operations`          | Other Operations Team       |
| `fdst`                      | FDST                        |
| `full-ops`                  | Full Ops                    |
| `compliance-with-licensing` | Compliance with Licensing   |

The app validates Entra's signed ID token and tenant, audience, issuer, expiry,
state, nonce and PKCE before accepting its role claim. If more than one recognized app role is assigned, the
server combines those roles' permissions. Route-level checks protect direct URL
and mutation requests as well as navigation. The initial permissions, including
unresolved/TBC items, are maintained in
[`permissions.js`](src/server/common/helpers/admin-auth/permissions.js) and
documented in [ADR 0002](docs/adr/0002-entra-workforce-authentication-and-rbac.md).
Full Ops catch-record mutations remain disabled until explicitly approved with
`ENABLE_FULL_OPS_CATCH_MUTATIONS=true`.

## Backend services (vessels and fishing trips)

With Entra sign-in (`ADMIN_AUTH_MODE=workforce`), the vessel pages call the
Reference Data Service, and the fishing trip and trip breakdown pages call the
Catch Recording Service admin API, as the signed-in staff user. Each service is
used only when both its URL and its Entra API scope are set; otherwise those pages
keep using the session mock data (a missing scope is logged at start-up as
`[AUTH][CONFIG][assertAuthenticationConfiguration][BACKEND-SCOPE-MISSING]`).

| Variable                        | Purpose                                                             |
| ------------------------------- | ------------------------------------------------------------------- |
| `REFERENCE_DATA_SERVICE_URL`    | Reference Data Service base URL (vessels list, details, CSV export) |
| `REFERENCE_DATA_SERVICE_SCOPE`  | Staff API scope it accepts, e.g. `<app-client-id>/.default`         |
| `CATCH_RECORDING_SERVICE_URL`   | Catch Recording Service base URL (fishing trips, trip breakdown)    |
| `CATCH_RECORDING_SERVICE_SCOPE` | Staff API scope its `/v1/admin` routes accept                       |
| `BACKEND_REQUEST_TIMEOUT_MS`    | JSON request timeout (default 10000)                                |
| `BACKEND_EXPORT_TIMEOUT_MS`     | Streamed CSV and PDF download timeout (default 120000)              |
| `BACKEND_TOKEN_SOURCE`          | `user` (default, the staff user's token) or `app` (temporary)       |

`BACKEND_TOKEN_SOURCE=app` is a temporary option for building against the
services before staff sign-in can issue an API token. The services are then
called with the Admin app's own token (client credentials grant with
`ENTRA_CLIENT_ID`/`ENTRA_CLIENT_SECRET`, for the configured scope's `.default`
form), cached in memory per scope; sign-in asks for no API scope, and start-up
logs `[AUTH][CONFIG][assertAuthenticationConfiguration][BACKEND-APP-TOKEN]`. That
token has no staff user or user roles, so the services must accept the Admin app
as the audience/issuer and its app roles must grant the capabilities below; notes
and other audited actions are recorded against the app, not the staff user.

Use the `api://` form of a scope only if the app registration has that
Application ID URI; otherwise Entra rejects sign-in with `AADSTS500011`. Sign-in
requests `offline_access` and the first configured scope; tokens for the other
scope come from the refresh token. The tokens are kept only in the server-side
session and refreshed when needed; a revoked refresh token signs the user out.
The token's audience and issuer must match each service's `ENTRA_STAFF_AUDIENCE`
and `ENTRA_STAFF_ISSUER`, and the Catch Recording Service needs
`ADMIN_ROUTES_ENABLED=true`. The services authorise staff through the User Profile
Service roles:

| Page                               | Source                                                            | Capability                          |
| ---------------------------------- | ----------------------------------------------------------------- | ----------------------------------- |
| Vessels list and filters           | `GET /api/v1/reference-data/vessels`                              | `reference-data.read`               |
| Export vessel data                 | `GET /api/v1/reference-data/vessels?format=csv` (streamed)        | `reference-data.export`             |
| Vessel details                     | `GET /api/v1/reference-data/vessels/{id}`                         | `reference-data.read`               |
| Vessel fishing trips (10 per page) | `GET /v1/admin/catch-records?vesselId={id}`                       | `catch-record.admin.read`           |
| Fishing trips list and filters     | `GET /v1/admin/catch-records`                                     | `catch-record.admin.read`           |
| Fishing trips export (`/export`)   | `GET /v1/admin/catch-records/export` (streamed)                   | `catch-record.admin.export`         |
| Trip details (`?version=`)         | `GET /v1/admin/catch-records/{reference}?submission={n}`          | `catch-record.admin.read`           |
| Trip history tab                   | `GET /v1/admin/catch-records/{reference}/history`                 | `catch-record.admin.read-history`   |
| Trip notes tab and adding a note   | `GET`/`POST /v1/admin/catch-records/{reference}/notes`            | `.read` / `catch-record.admin.note` |
| Version history                    | `GET /v1/admin/catch-records/{reference}/submissions`             | `catch-record.admin.read`           |
| Download PDF                       | `GET /v1/admin/catch-records/{reference}/submissions/{n}/pdf`     | `catch-record.admin.export`         |
| Trip breakdown and its export      | `GET /v1/admin/catch-entries` and `/export`                       | `.read-breakdown` (+ `.export`)     |
| Vessel users, history and notes    | Session mock data keyed by the vessel GUID until their APIs exist | –                                   |

Trip IDs are Catch Record references (for example `GBR-PH1234-171226-114857`);
`?version=original` is submission 1 and `?version=amendment-N` is submission N+1.
The service has no note-correction link, so a correction is saved with a
"Correction to note N: " prefix and shown as a correction again. A search or
export the service refuses (`SEARCH_TERM_TOO_SHORT`, `INVALID_DATE`,
`FILTER_TOO_BROAD`, `EXPORT_TOO_LARGE`) is explained above the list; if a trip's
history or notes cannot be read, the rest of the trip is still shown.

The "Vessel" filter on the vessels list uses an exact PLN match when one exists,
otherwise a name match. With no status filter, active and inactive vessels are
both listed. Mock vessel ids (not GUIDs) still open from the session data, so
links from the mock users pages keep working.

## Local Development

### Setup

Install application dependencies:

```bash
npm install
```

### Git hooks

Install git hooks (optional)

```bash
npm run git:hooks
```

### Development

To run the application in `development` mode run:

```bash
npm run dev
```

### Production

To mimic the application running in `production` mode locally run:

```bash
npm start
```

### Npm scripts

All available Npm scripts can be seen in [package.json](./package.json)
To view them in your command line run:

```bash
npm run
```

### Update dependencies

To update dependencies use [npm-check-updates](https://github.com/raineorshine/npm-check-updates):

> The following script is a good start. Check out all the options on
> the [npm-check-updates](https://github.com/raineorshine/npm-check-updates)

```bash
ncu --interactive --format group
```

### Formatting

#### Windows prettier issue

If you are having issues with formatting of line breaks on Windows update your global git config by running:

```bash
git config --global core.autocrlf false
```

## Docker

### Development image

> [!TIP]
> For Apple Silicon users, you may need to add `--platform linux/amd64` to the `docker run` command to ensure
> compatibility fEx: `docker build --platform=linux/arm64 --no-cache --tag mmo-cr-internal-admin-frontend`

Build:

```bash
docker build --target development --no-cache --tag mmo-cr-internal-admin-frontend:development .
```

Run:

```bash
docker run -p 3000:3000 mmo-cr-internal-admin-frontend:development
```

### Production image

Build:

```bash
docker build --no-cache --tag mmo-cr-internal-admin-frontend .
```

Run:

```bash
docker run -p 3000:3000 mmo-cr-internal-admin-frontend
```

### Docker Compose

A local environment with:

- Floci (replacing Localstack) for AWS services (S3, SQS)
- Redis
- MongoDB
- This service.
- A commented out backend example.

```bash
docker compose up --build -d
```

### Dependabot

We have added an example dependabot configuration file to the repository. You can enable it by renaming
the [.github/example.dependabot.yml](.github/example.dependabot.yml) to `.github/dependabot.yml`

### SonarCloud

Instructions for setting up SonarCloud can be found in [sonar-project.properties](./sonar-project.properties).

## Logging

Server-side code logs through `src/server/common/helpers/logging/trace-log.js` (`logInfo`, `logWarn`, `logDebug`,
`logError`), which writes bracketed messages: `[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION][MESSAGE][extra...]`, for example:

```js
logDebug({
  journey: 'CATCH-RECORD-VIEW',
  reference: trip.tripId,
  entity: 'FISHING-TRIP',
  fn: 'profileController',
  message: 'VIEWED',
  logger: request.logger
})
// [CATCH-RECORD-VIEW][A45352202606151201][FISHING-TRIP][profileController][VIEWED]
```

Journey, entity and message tokens are free-form literal strings chosen per function (upper-kebab-case recommended).
The `REFERENCE` token is omitted when no reference is known. Staff sign-in and session events use `authLog`, which logs
outcomes and reason codes only.

Never log search filter values, query strings, form fields, note text, session contents, cookies, tokens, OIDC
code/state/nonce/claims, user ids, staff names or emails, or the identities of impersonated or assisted users. See
[ADR 0003](docs/adr/0003-structured-traceable-log-message-format.md); the Catch Record reference is the only
vessel-derived value allowed in logs per [ADR 0005](docs/adr/0005-exception-log-catch-record-reference.md).

The log structure `[JOURNEY][REFERENCE][ENTITY][JS_FUNCTION]` reaches OpenSearch exactly as written, and everything
after it is masked for personal data first:

- **Structure tokens** must not contain words the CDP log pipeline masks: `user`, `USER`, `username`, `name`, `Name`,
  `NAME` (and surname/firstname/lastname), `address`, `street`, `postcode`, `pass` or `password`. Where a function name
  contains one, log a clear alias instead (for example `credential` for `password`, `account` for `user`).
  `src/server/common/helpers/logging/log-structure.cdp.test.js` fails the build if a token would be masked.
- **MESSAGE and data** (and `error.message` / `error.stack` in `logError`) have email addresses, UK phone numbers,
  postcodes, National Insurance numbers, bearer tokens/JWTs, URI credentials and MongoDB duplicate-key values masked
  by `pii-mask.js`, then go through the CDP pipeline as they are. CDP may mask further words there; that is expected.

## Licence

THIS INFORMATION IS LICENSED UNDER THE CONDITIONS OF THE OPEN GOVERNMENT LICENCE found at:

<http://www.nationalarchives.gov.uk/doc/open-government-licence/version/3>

The following attribution statement MUST be cited in your products and applications when using this information.

> Contains public sector information licensed under the Open Government license v3

### About the licence

The Open Government Licence (OGL) was developed by the Controller of Her Majesty's Stationery Office (HMSO) to enable
information providers in the public sector to license the use and re-use of their information under a common open
licence.

It is designed to encourage use and re-use of information freely and flexibly, with only a few conditions.
