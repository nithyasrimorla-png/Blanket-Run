import type {
  APIGatewayProxyEvent,
  APIGatewayProxyHandler,
  APIGatewayProxyResult,
} from "aws-lambda";
import { ApiError, RepositoryConflictError, RepositoryNotFoundError } from "../errors";
import type { PlanRequest } from "../models";
import { DynamoRepository } from "../repository/dynamo-repository";
import type { ApiRepository } from "../repository/contracts";
import { publishPlan, previewPlan } from "../services/plans";

const identifierPattern = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/;
const idempotencyKeyPattern = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;
const localDemoVolunteerId = "demo-volunteer-01";
const loopbackAddresses = new Set(["127.0.0.1", "::1", "::ffff:127.0.0.1"]);

export type ApiRequestHandler = (
  event: APIGatewayProxyEvent,
) => Promise<APIGatewayProxyResult>;

export function createApiHandler(
  repository: ApiRepository,
): ApiRequestHandler {
  return async (event) => {
    try {
      return await routeRequest(repository, event);
    } catch (error) {
      if (error instanceof ApiError) {
        return jsonResponse(error.statusCode, {
          error: { code: error.code, message: error.message },
        });
      }
      if (error instanceof RepositoryNotFoundError) {
        return jsonResponse(404, {
          error: { code: "NOT_FOUND", message: error.message },
        });
      }
      if (error instanceof RepositoryConflictError) {
        return jsonResponse(409, {
          error: { code: "CONFLICT", message: error.message },
        });
      }

      console.error("Unhandled API error", error);
      return jsonResponse(500, {
        error: {
          code: "INTERNAL_ERROR",
          message: "An unexpected server error occurred",
        },
      });
    }
  };
}

let defaultRepository: ApiRepository | undefined;

export const handler: APIGatewayProxyHandler = async (event) => {
  try {
    defaultRepository ??= new DynamoRepository();
    return await createApiHandler(defaultRepository)(event);
  } catch (error) {
    console.error("Unable to initialize API repository", error);
    return jsonResponse(500, {
      error: {
        code: "INTERNAL_ERROR",
        message: "An unexpected server error occurred",
      },
    });
  }
};

async function routeRequest(
  repository: ApiRepository,
  event: APIGatewayProxyEvent,
): Promise<APIGatewayProxyResult> {
  const method = event.httpMethod.toUpperCase();
  const route = event.resource ?? stripApiStage(event.path);

  if (method === "OPTIONS") {
    return jsonResponse(204, null);
  }
  if (method === "GET" && route === "/shelters") {
    assertWorkspaceMember(event);
    return jsonResponse(200, { shelters: await repository.listShelters() });
  }
  if (method === "GET" && route === "/stock") {
    assertPlanPublisher(event);
    const hubId = event.queryStringParameters?.hubId;
    return jsonResponse(200, {
      stock: await repository.listStock(
        hubId === undefined ? undefined : readIdentifier(hubId, "hubId"),
      ),
    });
  }
  if (method === "POST" && route === "/plans/preview") {
    assertPlanPublisher(event);
    const request = parsePlanRequest(event);
    return jsonResponse(200, {
      preview: await previewPlan(repository, request),
    });
  }
  if (method === "POST" && route === "/plans") {
    assertPlanPublisher(event);
    const request = parsePlanRequest(event);
    const idempotencyKey = readIdempotencyKey(event);
    const plan = await publishPlan(repository, request, idempotencyKey);
    return jsonResponse(201, { plan });
  }
  if (method === "GET" && (route === "/plans/{id}" || route.startsWith("/plans/"))) {
    assertPlanPublisher(event);
    const planId = readPathIdentifier(event, "id", /^\/plans\/([^/]+)$/);
    const plan = await repository.getPlan(planId);
    if (!plan) {
      throw new RepositoryNotFoundError("Allocation plan was not found");
    }
    return jsonResponse(200, { plan });
  }
  if (method === "GET" && route === "/runs") {
    assertWorkspaceMember(event);
    return jsonResponse(200, { runs: await repository.listRuns() });
  }
  if (
    method === "POST" &&
    (route === "/runs/{id}/claim" ||
      /^\/runs\/[^/]+\/claim$/.test(route))
  ) {
    const runId = readPathIdentifier(event, "id", /^\/runs\/([^/]+)\/claim$/);
    assertNoRequestBody(event);
    const volunteerId = getVolunteerIdentity(event);
    return jsonResponse(200, {
      run: await repository.claimRun(runId, volunteerId),
    });
  }
  if (
    method === "POST" &&
    (route === "/runs/{id}/release" ||
      /^\/runs\/[^/]+\/release$/.test(route))
  ) {
    const runId = readPathIdentifier(event, "id", /^\/runs\/([^/]+)\/release$/);
    assertNoRequestBody(event);
    const volunteerId = getVolunteerIdentity(event);
    return jsonResponse(200, {
      run: await repository.releaseRun(runId, volunteerId),
    });
  }

  throw new ApiError(404, "NOT_FOUND", "API route was not found");
}

function parsePlanRequest(event: APIGatewayProxyEvent): PlanRequest {
  const body = parseJsonObject(event);
  rejectUnknownFields(body, ["hubId", "itemType"]);
  return {
    hubId: readIdentifier(body.hubId, "hubId"),
    itemType: readIdentifier(body.itemType, "itemType"),
  };
}

function assertNoRequestBody(event: APIGatewayProxyEvent): void {
  if (event.body !== null && event.body.trim().length > 0) {
    throw new ApiError(
      400,
      "INVALID_BODY",
      "Claim and release requests must not include a request body",
    );
  }
}

function getVolunteerIdentity(event: APIGatewayProxyEvent): string {
  const mode = process.env.CLAIM_ACCESS_MODE ?? "disabled";
  if (mode === "disabled") {
    throw new ApiError(
      503,
      "CLAIMS_DISABLED",
      "Volunteer claims are not enabled",
    );
  }
  if (mode === "local-demo") {
    const sourceIp = event.requestContext.identity.sourceIp;
    if (
      process.env.AWS_SAM_LOCAL !== "true" ||
      !loopbackAddresses.has(sourceIp)
    ) {
      throw new ApiError(
        403,
        "LOCAL_CLAIMS_ONLY",
        "Demo claims are restricted to local SAM requests",
      );
    }
    return localDemoVolunteerId;
  }
  if (mode !== "cognito") {
    throw new ApiError(
      503,
      "CLAIMS_DISABLED",
      "Volunteer claim authentication is not configured",
    );
  }

  assertVolunteer(event);
  const claims = getCognitoClaims(event);
  const subject = claims?.sub;
  if (typeof subject !== "string" || !identifierPattern.test(subject)) {
    throw new ApiError(
      401,
      "UNAUTHENTICATED",
      "A valid Cognito identity is required",
    );
  }
  return subject;
}

function assertPlanPublisher(event: APIGatewayProxyEvent): void {
  const requiredGroup = process.env.ADMIN_COGNITO_GROUP?.trim();
  if (!requiredGroup) {
    throw new ApiError(
      503,
      "ADMIN_ROLE_NOT_CONFIGURED",
      "Plan publishing is disabled until an administrator group is configured",
    );
  }

  if (!getCognitoGroups(getCognitoClaims(event)).includes(requiredGroup)) {
    throw new ApiError(
      403,
      "ADMIN_REQUIRED",
      "An authorized administrator is required to publish plans",
    );
  }
}

function assertVolunteer(event: APIGatewayProxyEvent): void {
  const requiredGroup = process.env.VOLUNTEER_COGNITO_GROUP?.trim();
  if (!requiredGroup) {
    throw new ApiError(
      503,
      "VOLUNTEER_ROLE_NOT_CONFIGURED",
      "Volunteer run access is disabled until a volunteer group is configured",
    );
  }
  if (!getCognitoGroups(getCognitoClaims(event)).includes(requiredGroup)) {
    throw new ApiError(
      403,
      "VOLUNTEER_REQUIRED",
      "An authorized volunteer is required for delivery runs",
    );
  }
}

function assertWorkspaceMember(event: APIGatewayProxyEvent): void {
  const adminGroup = process.env.ADMIN_COGNITO_GROUP?.trim();
  const volunteerGroup = process.env.VOLUNTEER_COGNITO_GROUP?.trim();
  if (!adminGroup || !volunteerGroup) {
    throw new ApiError(
      503,
      "ROLE_ACCESS_NOT_CONFIGURED",
      "Workspace access requires configured Cognito administrator and volunteer groups",
    );
  }
  const groups = getCognitoGroups(getCognitoClaims(event));
  if (!groups.includes(adminGroup) && !groups.includes(volunteerGroup)) {
    throw new ApiError(
      403,
      "WORKSPACE_ROLE_REQUIRED",
      "A configured administrator or volunteer role is required",
    );
  }
}

function getCognitoGroups(
  claims: Record<string, unknown> | undefined,
): string[] {
  const value = claims?.["cognito:groups"];
  if (Array.isArray(value)) {
    return value.filter((group): group is string => typeof group === "string");
  }
  if (typeof value !== "string") {
    return [];
  }
  const groupList = value.trim();
  if (groupList.startsWith("[") && groupList.endsWith("]")) {
    try {
      const parsed: unknown = JSON.parse(groupList);
      if (Array.isArray(parsed)) {
        return parsed.filter(
          (group): group is string => typeof group === "string",
        );
      }
    } catch {
      // Some authorizer event shapes encode group lists without JSON quoting.
    }
  }
  const normalized = groupList.startsWith("[") && groupList.endsWith("]")
    ? groupList.slice(1, -1)
    : groupList;
  return normalized
    .split(",")
    .map((group) => group.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

function getCognitoClaims(
  event: APIGatewayProxyEvent,
): Record<string, unknown> | undefined {
  const authorizer = event.requestContext.authorizer;
  if (authorizer === null || typeof authorizer !== "object") {
    return undefined;
  }
  const claims = (authorizer as Record<string, unknown>).claims;
  return claims !== null &&
    typeof claims === "object" &&
    !Array.isArray(claims)
    ? (claims as Record<string, unknown>)
    : undefined;
}

function parseJsonObject(event: APIGatewayProxyEvent): Record<string, unknown> {
  if (event.body === null) {
    throw new ApiError(400, "INVALID_BODY", "A JSON request body is required");
  }

  const rawBody = event.isBase64Encoded
    ? Buffer.from(event.body, "base64").toString("utf8")
    : event.body;
  let value: unknown;
  try {
    value = JSON.parse(rawBody);
  } catch {
    throw new ApiError(400, "INVALID_JSON", "Request body must be valid JSON");
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ApiError(400, "INVALID_BODY", "Request body must be a JSON object");
  }
  return value as Record<string, unknown>;
}

function rejectUnknownFields(
  body: Record<string, unknown>,
  allowedFields: readonly string[],
): void {
  const unknownFields = Object.keys(body).filter(
    (field) => !allowedFields.includes(field),
  );
  if (unknownFields.length > 0) {
    throw new ApiError(
      400,
      "INVALID_BODY",
      `Unexpected request field: ${unknownFields[0]}`,
    );
  }
}

function readIdentifier(value: unknown, field: string): string {
  if (typeof value !== "string" || !identifierPattern.test(value)) {
    throw new ApiError(
      400,
      "INVALID_BODY",
      `${field} must be a valid identifier`,
    );
  }
  return value;
}

function readIdempotencyKey(event: APIGatewayProxyEvent): string {
  const header = Object.entries(event.headers ?? {}).find(
    ([name]) => name.toLowerCase() === "idempotency-key",
  )?.[1];
  if (typeof header !== "string" || !idempotencyKeyPattern.test(header)) {
    throw new ApiError(
      400,
      "INVALID_IDEMPOTENCY_KEY",
      "Idempotency-Key header is required and must be valid",
    );
  }
  return header;
}

function readPathIdentifier(
  event: APIGatewayProxyEvent,
  name: string,
  fallbackPattern: RegExp,
): string {
  const parameter = event.pathParameters?.[name];
  if (parameter !== undefined && parameter !== null) {
    return readIdentifier(parameter, name);
  }
  const match = stripApiStage(event.path).match(fallbackPattern);
  if (!match) {
    throw new ApiError(400, "INVALID_PATH", `Missing path parameter ${name}`);
  }
  return readIdentifier(match[1], name);
}

function stripApiStage(path: string): string {
  return path.replace(/^\/v1(?=\/)/, "") || "/";
}

function jsonResponse(
  statusCode: number,
  body: unknown,
): APIGatewayProxyResult {
  return {
    statusCode,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin":
        process.env.ALLOWED_ORIGIN ?? "http://localhost:5173",
      "Access-Control-Allow-Methods": "GET,POST,OPTIONS",
      "Access-Control-Allow-Headers":
        "Authorization,Content-Type,Idempotency-Key",
    },
    body: body === null ? "" : JSON.stringify(body),
  };
}
