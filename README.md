# Blanket Run

Blanket Run is a winter-relief coordination platform. The repository provides
a React web app, an AWS Lambda API, a pure TypeScript allocation engine, and
AWS SAM infrastructure for a single-table DynamoDB data layer.

The hackathon deployment is a **single-organization demonstration workspace**.
All demo fixtures and cold-night scenarios are synthetic; multi-tenant data
isolation is not implemented, so do not load real or cross-organization data.

## Repository layout

```text
apps/
  web/                 React, Vite, TypeScript, and Tailwind CSS
services/
  api/                 TypeScript Lambda handlers and DynamoDB repository
packages/
  engine/              Shared allocation and urgency logic
infrastructure/
  template.yaml        AWS SAM template
```

The web app, API, shared engine, and infrastructure are kept separate so
product logic can be added without coupling it to the UI or AWS runtime.

## Prerequisites

- Node.js 20.19+ (or 22.12+) and npm

The local browser demo needs only Node.js and npm. AWS SAM CLI and Docker are
needed only for the separate SAM local API workflow; AWS CLI and an AWS account
are needed only when deploying.

## Local setup

```sh
npm install
npm run demo
```

Open the Vite URL printed in the terminal. The local demo includes synthetic
shelters and stock, allocation previews and publishing, delivery-run creation,
and volunteer claim/release interactions. Use the role selector in the header
to switch between the simulated administrator and volunteer roles.

This mode runs entirely in the browser and does not require Cognito, AWS
credentials, Docker, the SAM CLI, a backend, or network access to AWS. All
actions are simulated in temporary in-memory state and reset on page reload.
The dashboard displays a persistent local-demo notice; its fake roles and
interactions are not authentication or authorization and must not be used with
real data or for real deliveries.

### SAM local API (separate workflow)

This is not the credential-free browser demo. It runs the Lambda API, whose
repository is configured for DynamoDB; depending on your local AWS SDK
configuration, API actions may access a real AWS table. The `npm run demo`
workflow above avoids this API entirely.

To run the Lambda against the SAM template instead, copy
`apps/web/.env.example` to `apps/web/.env` and start the API and web app in
separate terminals:

```sh
npm run sam:local
npm run dev:web
```

`npm run sam:local` builds the Lambda and serves the built template at
`http://127.0.0.1:3000`; the local `/health` route does not use the deployed
`/v1` stage prefix. In development, Vite proxies `/health`, `/shelters`,
`/stock`, `/plans`, and `/runs` to the local SAM API. This works in Codespaces
while port 3000 remains private; no forwarded API URL or browser CORS
configuration is needed. Open the Vite URL printed in the web terminal. For
deployed builds, set `VITE_API_BASE_URL` to the deployed API base URL; the
deployed API continues to use the configured `WebOrigin` parameter.

The operations dashboard displays data returned by the API and shows loading,
empty, and error states rather than fabricated statistics. It uses Cognito
Hosted UI authorization-code flow with PKCE. Admins can view operations, preview
and publish plans, and run a simulated cold-night what-if using the shared
allocation engine. Volunteers can view, claim, and release delivery runs with
their verified Cognito identity. Demo fixture records are labeled synthetic.

The API supplies one shelter destination per delivery run; it does not supply
ordered multi-stop routes, shelter addresses, or distance estimates. The
dashboard does not invent these details or show a delivery-completed state.

For the cold-night simulation, each degree colder than the user-entered
reference adds two points to the shelter's current cold-exposure score, bounded
to 0–100. This is a transparent scenario assumption, not a weather model or
forecast.

Other useful commands:

```sh
npm run demo        # Fully local browser demo; no AWS services are used
npm run build       # Build all workspace packages that define a build script
npm run typecheck   # Type-check the web app, API, and shared engine
npm test            # Run allocation-engine and API tests
npm run sam:build   # Build the Lambda using AWS SAM
```

For the connected Cognito workflow, set the `VITE_COGNITO_*` public
configuration in `apps/web/.env` and restart Vite; without it, the app shows a
configuration screen rather than offering fake sign-in. The Cognito app client must be a public client with
authorization-code grant and PKCE enabled, and its callback/sign-out URLs must
match the dashboard origin. The OIDC session is stored in browser session
storage, never local storage. Vite variables are public and must never contain
secrets or tokens.

## AWS configuration and deployment

No AWS credentials are stored in this repository. Configure credentials using
your normal AWS CLI profile, environment, or approved credential provider, and
select the deployment region/account through your AWS CLI profile. Do not put
credentials in `.env` files.

The SAM template requires a Cognito user-pool ARN and the exact names of
existing administrator and volunteer groups. All API routes except
`GET /health` use its Cognito authorizer; claim identity comes from the verified
token `sub`, never a request body. Only members of the configured administrator
group can publish plans; only members of the volunteer group can claim or
release runs. The pool, app client, and groups must be configured separately.
`WebOrigin` must be set to the exact deployed frontend origin. This project is
for one organization and does not provide multi-tenant isolation. See the
[API deployment guide](services/api/README.md) for exact deployment, seed,
verification, and cleanup commands.

The deployment and AWS verification commands are documentation only. No
deployment, seed write, or live DynamoDB transaction has been performed.

## Block 3 dashboard scope

The dashboard uses shared API contracts and the allocation engine. Cognito
sign-in, the volunteer claim/release workflow, and the simulated cold-night
scenario are implemented; live Cognito configuration, AWS deployment,
multi-tenant isolation, and real-world weather integration are not verified or
claimed.
