# Blanket Run API and data layer

The API uses AWS SDK v3's DynamoDB document client and the SAM-managed
`BlanketRunTable`. It reads `TABLE_NAME` from the Lambda environment and uses
the standard AWS credential provider chain; credentials are never stored here.

## Single-table access patterns

Every item uses string partition/sort keys (`PK`, `SK`). The `GSI1` index uses
string `GSI1PK` and `GSI1SK` attributes:

| Access pattern | Key |
| --- | --- |
| Get organization or hub profile | `PK=ORG#id` or `HUB#id`, `SK=PROFILE` |
| List shelters | `GSI1PK=TYPE#SHELTER` |
| Get shelter profile, needs, and inventory | `PK=SHELTER#id`, `SK=PROFILE`, `NEED#item`, or `INVENTORY#item` |
| Get stock for a hub and item | `PK=HUB#id`, `SK=STOCK#item` |
| List stock | `GSI1PK=TYPE#STOCK` |
| Get an allocation plan | `PK=PLAN#id`, `SK=PLAN` |
| List plans (reserved access pattern) | `GSI1PK=TYPE#PLAN` |
| Get or list delivery runs | `PK=RUN#id`, `SK=PROFILE`; list by `GSI1PK=TYPE#RUN` |
| Check a volunteer's active-run lock | `PK=VOLUNTEER#id`, `SK=ACTIVE_RUN` |
| Check plan idempotency | `PK=IDEMPOTENCY#<sha256>`, `SK=PLAN` |

GSI queries are paginated. GSI reads are eventually consistent; transactional
claim, release, and publish writes use conditional expressions on the base
table. Publishing conditionally reserves each shelter's remaining inventory
capacity as well as hub stock, so concurrent plans cannot overfill a shelter.

## Endpoints

- `GET /shelters` returns shelter profiles with needs and inventory to
  authenticated members of the configured administrator or volunteer group.
- `GET /stock` lists stock to administrators; optional `hubId` filters the
  result.
- `POST /plans/preview` takes `{ "hubId": "...", "itemType": "..." }` and is
  administrator-only.
- `POST /plans` takes the same fields, is administrator-only, and requires an
  `Idempotency-Key` header. Allocations are recalculated by the API;
  client-supplied allocation fields are rejected.
- `GET /plans/{id}` retrieves a published plan and is administrator-only.
- `GET /runs` lists delivery runs to authenticated workspace members.
- `POST /runs/{id}/claim` and `/release` require Cognito authentication and
  take no request body. `volunteerId` is never accepted from the caller.

Errors use `{ "error": { "code": "...", "message": "..." } }`. Failed run
claims/releases and stock reservation conflicts return HTTP 409.

## Authentication

The SAM template requires `CognitoUserPoolArn` and configures a Cognito user
pool authorizer for all API routes except `GET /health`.
`ClaimAccessMode` defaults to `disabled`; set it to `cognito` for a deployment.
The Lambda uses only the authorizer-verified `sub` claim as the volunteer ID.
Provision a volunteer record whose ID is that Cognito subject before the user
can claim a run. Set `AdminCognitoGroup` and `VolunteerCognitoGroup` to the
exact names of existing Cognito groups. Only verified members of the
administrator group can publish plans; only verified members of the volunteer
group can claim or release runs. Missing group configuration fails closed. The
user pool, app client, groups, and user/group memberships are not created by
this template.

The current deployment scope is one organization's demonstration workspace.
Authenticated read endpoints are not organization-scoped. Do not use this
configuration for multiple organizations or real shelter/person data. The
seed fixtures are synthetic and the seed script's table-name guard does not
verify the AWS account; operators must verify their selected account/profile.

The web app uses `oidc-client-ts` for Cognito Hosted UI authorization-code
sign-in with PKCE. Configure a public app client with no client secret, code
grant enabled, and `openid email profile` scopes. The `VITE_COGNITO_AUTHORITY`
value is the user-pool issuer URL; `VITE_COGNITO_HOSTED_UI_DOMAIN` is the
Hosted UI domain used for logout. Configure callback and sign-out URLs to the
dashboard's exact origin. `VITE_COGNITO_ADMIN_GROUP` must match
`AdminCognitoGroup`, and `VITE_COGNITO_VOLUNTEER_GROUP` must match
`VolunteerCognitoGroup`. The browser stores OIDC state/session data in
`sessionStorage`, not `localStorage`; no client secret belongs in Vite config.
The optional `VITE_COGNITO_REDIRECT_URI` and
`VITE_COGNITO_SIGN_OUT_REDIRECT_URI` default to the dashboard root and must stay
on the dashboard's origin. Copy [apps/web/.env.example](../../apps/web/.env.example)
to `apps/web/.env` and fill in values from the actual Cognito setup.

The dashboard's cold-night what-if is simulated: it adds two cold-exposure
points for each degree colder than a user-entered reference temperature and
reuses the shared engine for urgency and allocation. It does not fetch or claim
real weather data. Delivery runs each contain one shelter destination; the API
does not provide route stops, location, distance, or completion operations.

The local SAM command explicitly sets `ClaimAccessMode=local-demo`. In this
mode, claim/release works only when `AWS_SAM_LOCAL=true` and API Gateway reports
a loopback source IP; it always uses the fixed synthetic identity
`demo-volunteer-01`. Requests with a body are rejected, and this mode is denied
in deployed Lambda environments. The local script passes a placeholder pool
ARN only to satisfy the SAM parameter; never use it for deployment. Do not set
`AWS_SAM_LOCAL` in a deployment.
API Gateway authorizers validate deployed Cognito tokens; the Lambda does not
decode or trust tokens supplied in ordinary headers.

## Deployment and verification

Create/configure a Cognito user pool, public app client, Hosted UI domain,
administrator group, volunteer group, and group memberships separately. Add
the dashboard's callback and sign-out URLs to the app client. The
`VITE_COGNITO_ADMIN_GROUP` value must match the SAM `AdminCognitoGroup`
parameter; the volunteer group must match `VolunteerCognitoGroup`. Then build
and deploy a dedicated development stack (these commands are examples; inspect
the account and change the origin/region/stack name before running):

```sh
export AWS_PROFILE=blanket-run-dev
export AWS_REGION=us-east-1
export STACK_NAME=blanket-run-dev
export WEB_ORIGIN=https://your-frontend.example
export COGNITO_USER_POOL_ARN=arn:aws:cognito-idp:us-east-1:123456789012:userpool/us-east-1_example
export ADMIN_COGNITO_GROUP=BlanketRunAdmins
export VOLUNTEER_COGNITO_GROUP=BlanketRunVolunteers

aws sts get-caller-identity --profile "$AWS_PROFILE"
npm run sam:build
sam deploy \
  --template-file .aws-sam/build/template.yaml \
  --stack-name "$STACK_NAME" \
  --region "$AWS_REGION" \
  --profile "$AWS_PROFILE" \
  --capabilities CAPABILITY_IAM \
  --resolve-s3 \
  --parameter-overrides \
    WebOrigin="$WEB_ORIGIN" \
    CognitoUserPoolArn="$COGNITO_USER_POOL_ARN" \
    AdminCognitoGroup="$ADMIN_COGNITO_GROUP" \
    VolunteerCognitoGroup="$VOLUNTEER_COGNITO_GROUP" \
    ClaimAccessMode=cognito
```

Replace the example group name with the exact name provisioned in the user
pool. The required pool ARN and role groups prevent deployment without
the authentication configuration.
`WebOrigin` controls API Gateway CORS and Lambda response headers; use the
exact HTTPS origin of the deployed web app, without a path or trailing slash.
The template does not create Cognito users, clients, groups, or volunteer
profiles. Set the documented `VITE_COGNITO_*` variables when building the web
app; the client ID is public, and no client secret or token should be added to
the frontend configuration. The dashboard sends the Cognito ID token to the
API and signs out through the Hosted UI. Live sign-in remains unverified until
tested with an actual configured app client. Volunteer records must be
provisioned with the same ID as each volunteer's Cognito `sub` before run
claims can succeed.

Get the deployed API/table outputs and verify the unauthenticated health route:

```sh
API_BASE_URL="$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$AWS_REGION" --profile "$AWS_PROFILE" \
  --query "Stacks[0].Outputs[?OutputKey=='ApiBaseUrl'].OutputValue | [0]" \
  --output text)"
TABLE_NAME="$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$AWS_REGION" --profile "$AWS_PROFILE" \
  --query "Stacks[0].Outputs[?OutputKey=='BlanketRunTableName'].OutputValue | [0]" \
  --output text)"
curl --fail-with-body --show-error "$API_BASE_URL/health"
aws dynamodb describe-table --table-name "$TABLE_NAME" \
  --region "$AWS_REGION" --profile "$AWS_PROFILE"
```

Use an ID token obtained through the configured Cognito sign-in flow. Do not
paste credentials or tokens into committed files. The following requests should
reject a missing token at API Gateway and use the authenticated `sub` when a
valid token is supplied:

```sh
curl -i -X POST "$API_BASE_URL/runs/$RUN_ID/claim" \
  -H 'Content-Type: application/json' --data '{}'
curl -i -X POST "$API_BASE_URL/runs/$RUN_ID/claim" \
  -H "Authorization: Bearer $COGNITO_ID_TOKEN" \
  -H 'Content-Type: application/json'
```

For publishing/idempotency checks, use only a disposable development table:

```sh
curl --fail-with-body --show-error -X POST "$API_BASE_URL/plans" \
  -H "Authorization: Bearer $COGNITO_ID_TOKEN" \
  -H "Idempotency-Key: dev-verification-001" \
  -H 'Content-Type: application/json' \
  --data '{"hubId":"demo-hub-central","itemType":"blanket"}'
```

Repeating the same request with the same key should return the same plan. This
publishes a plan and reserves stock, so do not run it against production.

## Demo records and tests

The seed script is for an isolated development/demo table only. It refuses to
run unless `SEED_ENVIRONMENT=demo` is set and `TABLE_NAME` clearly identifies a
development/demo table; production-named tables are rejected. Choose and verify
the AWS profile and stack yourself before running it. Never set this opt-in for
a production table.

The script uses the AWS SDK credential provider chain and stores no credentials.
It conditionally inserts each record; existing records are reported as skipped
and are never updated or deleted. If a write fails partway through, the error
reports the failed key and progress. Fix the cause and rerun: previously written
records are skipped and missing records are attempted.

To seed, first set `TABLE_NAME` to the table output from an isolated
development stack and explicitly opt in:

```sh
export SEED_ENVIRONMENT=demo
export TABLE_NAME="$(aws cloudformation describe-stacks \
  --stack-name "$STACK_NAME" --region "$AWS_REGION" --profile "$AWS_PROFILE" \
  --query "Stacks[0].Outputs[?OutputKey=='BlanketRunTableName'].OutputValue | [0]" \
  --output text)"
npm run seed:demo --workspace @blanket-run/api
```

`npm test` includes a 100-way claim race against a local in-memory adapter and
is not a DynamoDB integration test. `sam local` and unit tests do not verify
real IAM, Cognito token validation, or DynamoDB transaction behavior. No AWS
deployment, seeding, or live transaction has been performed for this review.

After testing, delete only the disposable stack created above (this deletes its
DynamoDB table and all data):

```sh
sam delete --stack-name "$STACK_NAME" \
  --region "$AWS_REGION" --profile "$AWS_PROFILE" --no-prompts
```
