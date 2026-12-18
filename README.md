# Blanket Run

Blanket Run is a winter-relief coordination platform. This repository is a
Block 0 project skeleton: it provides a React web app, a TypeScript AWS Lambda
health endpoint, a reserved shared-engine package, and AWS SAM infrastructure.
No relief-coordination behavior has been implemented yet.

## Repository layout

```text
apps/
  web/                 React, Vite, TypeScript, and Tailwind CSS
services/
  api/                 TypeScript Lambda handlers
packages/
  engine/              Reserved for shared, runtime-independent domain logic
infrastructure/
  template.yaml        AWS SAM template
```

The web app, API, shared engine, and infrastructure are kept separate so
product logic can be added without coupling it to the UI or AWS runtime.

## Prerequisites

- Node.js 20.19+ (or 22.12+) and npm
- AWS SAM CLI to run or build the Lambda locally
- Docker, when using `sam local`
- AWS CLI and an AWS account only when deploying

## Local setup

```sh
npm install
cp apps/web/.env.example apps/web/.env
```

Start the API and web app in separate terminals:

```sh
npm run sam:local
npm run dev:web
```

`npm run sam:local` builds the Lambda and serves the built template at
`http://127.0.0.1:3000`; the local `/health` route does not use the deployed
`/v1` stage prefix. In development, the web app requests `/health` from its own
origin and Vite proxies that request to the local SAM API. This works in
Codespaces while port 3000 remains private; no forwarded API URL or browser
CORS configuration is needed. Open the Vite URL printed in the web terminal.
For deployed builds, set `VITE_API_BASE_URL` to the deployed API base URL; the
deployed API continues to use the configured `WebOrigin` parameter.
The app checks `GET /health` and reports the actual API response or connection
failure; it does not simulate a healthy service.

Other useful commands:

```sh
npm run build       # Build all workspace packages that define a build script
npm run typecheck   # Type-check the web app, API, and shared engine
npm run sam:build   # Build the Lambda using AWS SAM
```

Override the API URL by setting `VITE_API_BASE_URL` in `apps/web/.env` and
restarting Vite. Vite environment variables are public and must never contain
credentials.

## AWS configuration and deployment

No AWS credentials are stored in this repository. Configure credentials using
your normal AWS CLI profile, environment, or approved credential provider, and
select the deployment region/account through your AWS CLI configuration or SAM
guided deploy prompts. Do not put credentials in `.env` files.

Build and deploy from the repository root:

```sh
npm run sam:build
sam deploy --guided --template-file .aws-sam/build/template.yaml
```

The SAM template currently allows browser requests from
`http://localhost:5173`. Before hosting the web app elsewhere, set the
`WebOrigin` CloudFormation parameter to the intended web origin during guided
deployment. The value configures both API Gateway CORS and the Lambda response.
Set `VITE_API_BASE_URL` to the deployed API base URL when building the web app.

AWS deployment, IAM policy review, domain/HTTPS setup, and production CORS
configuration require manual AWS account configuration. The deployment command
is documented only; no deployment has been run or assumed successful.

## Block 0 scope

This skeleton includes the web application layout and a real API health check.
It does not include authentication, persistence, relief requests, allocation,
volunteer workflows, or deployment automation.
