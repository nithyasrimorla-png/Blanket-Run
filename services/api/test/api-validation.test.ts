import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { APIGatewayProxyEvent } from "aws-lambda";
import { createApiHandler } from "../src/handlers/api";
import { RepositoryConflictError } from "../src/errors";
import type { ApiRepository } from "../src/repository/contracts";

const stubRepository: ApiRepository = {
  listShelters: async () => [],
  listStock: async () => [],
  getStock: async () => null,
  getPlan: async () => null,
  listRuns: async () => [],
  getIdempotency: async () => null,
  publishPlan: async () => undefined,
  claimRun: async () => {
    throw new RepositoryConflictError("Run is already claimed");
  },
  releaseRun: async () => {
    throw new RepositoryConflictError("Run is not claimed by this volunteer");
  },
};

function makeEvent(
  overrides: Partial<APIGatewayProxyEvent>,
): APIGatewayProxyEvent {
  return {
    body: null,
    headers: {},
    multiValueHeaders: {},
    httpMethod: "POST",
    isBase64Encoded: false,
    path: "/v1/plans/preview",
    pathParameters: null,
    queryStringParameters: null,
    multiValueQueryStringParameters: null,
    stageVariables: null,
    requestContext: {} as APIGatewayProxyEvent["requestContext"],
    resource: "/plans/preview",
    ...overrides,
  };
}

function makePlanEvent(groups: string): APIGatewayProxyEvent {
  return makeEvent({
    body: JSON.stringify({ hubId: "demo-hub-central", itemType: "blanket" }),
    headers: { "Idempotency-Key": "plan-publish-01" },
    path: "/v1/plans",
    resource: "/plans",
    requestContext: {
      ...makeEvent({}).requestContext,
      authorizer: { claims: { "cognito:groups": groups } },
    },
  });
}

test("API rejects frontend-supplied allocation quantities with a JSON error", async () => {
  const previousGroup = process.env.ADMIN_COGNITO_GROUP;
  process.env.ADMIN_COGNITO_GROUP = "BlanketRunAdmins";
  try {
    const response = await createApiHandler(stubRepository)(
      makeEvent({
        body: JSON.stringify({
          hubId: "demo-hub-central",
          itemType: "blanket",
          allocations: [{ shelterId: "demo-shelter-01", quantity: 99 }],
        }),
        requestContext: {
          ...makeEvent({}).requestContext,
          authorizer: {
            claims: { "cognito:groups": "BlanketRunAdmins" },
          },
        },
      }),
    );

    assert.equal(response.statusCode, 400);
    assert.deepEqual(JSON.parse(response.body), {
      error: {
        code: "INVALID_BODY",
        message: "Unexpected request field: allocations",
      },
    });
  } finally {
    if (previousGroup === undefined) {
      delete process.env.ADMIN_COGNITO_GROUP;
    } else {
      process.env.ADMIN_COGNITO_GROUP = previousGroup;
    }
  }
});

test("claim and release endpoints reject caller-supplied volunteer IDs", async () => {
  for (const action of ["claim", "release"] as const) {
    const response = await createApiHandler(stubRepository)(
      makeEvent({
        resource: `/runs/{id}/${action}`,
        path: `/v1/runs/demo-run-01/${action}`,
        pathParameters: { id: "demo-run-01" },
        body: JSON.stringify({ volunteerId: "attacker-selected-id" }),
      }),
    );

    assert.equal(response.statusCode, 400);
    assert.equal(JSON.parse(response.body).error.code, "INVALID_BODY");
  }
});

test("claim identity comes from the Cognito authorizer subject", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  const previousVolunteerGroup = process.env.VOLUNTEER_COGNITO_GROUP;
  const claimedVolunteerIds: string[] = [];
  process.env.CLAIM_ACCESS_MODE = "cognito";
  process.env.VOLUNTEER_COGNITO_GROUP = "BlanketRunVolunteers";
  try {
    const repository: ApiRepository = {
      ...stubRepository,
      claimRun: async (_runId, volunteerId) => {
        claimedVolunteerIds.push(volunteerId);
        throw new RepositoryConflictError("Run is already claimed");
      },
    };
    const response = await createApiHandler(repository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
        requestContext: {
          ...makeEvent({}).requestContext,
          authorizer: {
            claims: {
              sub: "cognito-user-123",
              "cognito:groups": "BlanketRunVolunteers",
            },
          },
        },
      }),
    );

    assert.equal(response.statusCode, 409);
    assert.deepEqual(claimedVolunteerIds, ["cognito-user-123"]);
  } finally {
    if (previousMode === undefined) {
      delete process.env.CLAIM_ACCESS_MODE;
    } else {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
    if (previousVolunteerGroup === undefined) {
      delete process.env.VOLUNTEER_COGNITO_GROUP;
    } else {
      process.env.VOLUNTEER_COGNITO_GROUP = previousVolunteerGroup;
    }
  }
});

test("claim routes fail closed when no volunteer group is configured", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  const previousGroup = process.env.VOLUNTEER_COGNITO_GROUP;
  process.env.CLAIM_ACCESS_MODE = "cognito";
  delete process.env.VOLUNTEER_COGNITO_GROUP;
  try {
    const response = await createApiHandler(stubRepository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
        requestContext: {
          ...makeEvent({}).requestContext,
          authorizer: {
            claims: {
              sub: "cognito-user-123",
              "cognito:groups": "BlanketRunVolunteers",
            },
          },
        },
      }),
    );

    assert.equal(response.statusCode, 503);
    assert.equal(
      JSON.parse(response.body).error.code,
      "VOLUNTEER_ROLE_NOT_CONFIGURED",
    );
  } finally {
    if (previousMode === undefined) {
      delete process.env.CLAIM_ACCESS_MODE;
    } else {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
    if (previousGroup === undefined) {
      delete process.env.VOLUNTEER_COGNITO_GROUP;
    } else {
      process.env.VOLUNTEER_COGNITO_GROUP = previousGroup;
    }
  }
});

test("claim routes reject authenticated accounts outside the volunteer group", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  const previousGroup = process.env.VOLUNTEER_COGNITO_GROUP;
  const claimedVolunteerIds: string[] = [];
  process.env.CLAIM_ACCESS_MODE = "cognito";
  process.env.VOLUNTEER_COGNITO_GROUP = "BlanketRunVolunteers";
  try {
    const repository: ApiRepository = {
      ...stubRepository,
      claimRun: async (_runId, volunteerId) => {
        claimedVolunteerIds.push(volunteerId);
        throw new RepositoryConflictError("Run is already claimed");
      },
    };
    const response = await createApiHandler(repository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
        requestContext: {
          ...makeEvent({}).requestContext,
          authorizer: {
            claims: {
              sub: "cognito-user-123",
              "cognito:groups": "BlanketRunAdmins",
            },
          },
        },
      }),
    );

    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).error.code, "VOLUNTEER_REQUIRED");
    assert.deepEqual(claimedVolunteerIds, []);
  } finally {
    if (previousMode === undefined) {
      delete process.env.CLAIM_ACCESS_MODE;
    } else {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
    if (previousGroup === undefined) {
      delete process.env.VOLUNTEER_COGNITO_GROUP;
    } else {
      process.env.VOLUNTEER_COGNITO_GROUP = previousGroup;
    }
  }
});

test("API roles protect admin operations while allowing volunteers to read run destinations", async () => {
  const previousAdminGroup = process.env.ADMIN_COGNITO_GROUP;
  const previousVolunteerGroup = process.env.VOLUNTEER_COGNITO_GROUP;
  process.env.ADMIN_COGNITO_GROUP = "BlanketRunAdmins";
  process.env.VOLUNTEER_COGNITO_GROUP = "BlanketRunVolunteers";
  const volunteerClaims = {
    ...makeEvent({}).requestContext,
    authorizer: {
      claims: { "cognito:groups": "BlanketRunVolunteers" },
    },
  };
  try {
    const stockResponse = await createApiHandler(stubRepository)(
      makeEvent({
        httpMethod: "GET",
        path: "/v1/stock",
        resource: "/stock",
        requestContext: volunteerClaims,
      }),
    );
    const previewResponse = await createApiHandler(stubRepository)(
      makeEvent({
        path: "/v1/plans/preview",
        resource: "/plans/preview",
        requestContext: volunteerClaims,
      }),
    );
    const runsResponse = await createApiHandler(stubRepository)(
      makeEvent({
        httpMethod: "GET",
        path: "/v1/runs",
        resource: "/runs",
        requestContext: volunteerClaims,
      }),
    );
    const sheltersResponse = await createApiHandler(stubRepository)(
      makeEvent({
        httpMethod: "GET",
        path: "/v1/shelters",
        resource: "/shelters",
        requestContext: volunteerClaims,
      }),
    );
    const unassignedResponse = await createApiHandler(stubRepository)(
      makeEvent({
        httpMethod: "GET",
        path: "/v1/shelters",
        resource: "/shelters",
        requestContext: {
          ...makeEvent({}).requestContext,
          authorizer: { claims: { "cognito:groups": "UnassignedUsers" } },
        },
      }),
    );

    assert.equal(stockResponse.statusCode, 403);
    assert.equal(JSON.parse(stockResponse.body).error.code, "ADMIN_REQUIRED");
    assert.equal(previewResponse.statusCode, 403);
    assert.equal(JSON.parse(previewResponse.body).error.code, "ADMIN_REQUIRED");
    assert.equal(runsResponse.statusCode, 200);
    assert.equal(sheltersResponse.statusCode, 200);
    assert.equal(unassignedResponse.statusCode, 403);
    assert.equal(
      JSON.parse(unassignedResponse.body).error.code,
      "WORKSPACE_ROLE_REQUIRED",
    );
  } finally {
    if (previousAdminGroup === undefined) {
      delete process.env.ADMIN_COGNITO_GROUP;
    } else {
      process.env.ADMIN_COGNITO_GROUP = previousAdminGroup;
    }
    if (previousVolunteerGroup === undefined) {
      delete process.env.VOLUNTEER_COGNITO_GROUP;
    } else {
      process.env.VOLUNTEER_COGNITO_GROUP = previousVolunteerGroup;
    }
  }
});

test("claim routes deny missing Cognito identity by default", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  delete process.env.CLAIM_ACCESS_MODE;
  try {
    const response = await createApiHandler(stubRepository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
      }),
    );

    assert.equal(response.statusCode, 503);
    assert.equal(JSON.parse(response.body).error.code, "CLAIMS_DISABLED");
  } finally {
    if (previousMode !== undefined) {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
  }
});

test("plan publishing is denied when the Cognito administrator group is missing", async () => {
  const previousGroup = process.env.ADMIN_COGNITO_GROUP;
  delete process.env.ADMIN_COGNITO_GROUP;
  let publishCalls = 0;
  try {
    const repository: ApiRepository = {
      ...stubRepository,
      publishPlan: async () => {
        publishCalls += 1;
      },
    };
    const response = await createApiHandler(repository)(
      makePlanEvent("BlanketRunAdmins"),
    );

    assert.equal(response.statusCode, 503);
    assert.equal(
      JSON.parse(response.body).error.code,
      "ADMIN_ROLE_NOT_CONFIGURED",
    );
    assert.equal(publishCalls, 0);
  } finally {
    if (previousGroup === undefined) {
      delete process.env.ADMIN_COGNITO_GROUP;
    } else {
      process.env.ADMIN_COGNITO_GROUP = previousGroup;
    }
  }
});

test("plan publishing rejects authenticated users outside the configured admin group", async () => {
  const previousGroup = process.env.ADMIN_COGNITO_GROUP;
  process.env.ADMIN_COGNITO_GROUP = "BlanketRunAdmins";
  let publishCalls = 0;
  try {
    const repository: ApiRepository = {
      ...stubRepository,
      publishPlan: async () => {
        publishCalls += 1;
      },
    };
    const response = await createApiHandler(repository)(
      makePlanEvent("BlanketRunVolunteers"),
    );

    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).error.code, "ADMIN_REQUIRED");
    assert.equal(publishCalls, 0);
  } finally {
    if (previousGroup === undefined) {
      delete process.env.ADMIN_COGNITO_GROUP;
    } else {
      process.env.ADMIN_COGNITO_GROUP = previousGroup;
    }
  }
});

test("Cognito administrator members pass the plan-publishing role check", async () => {
  const previousGroup = process.env.ADMIN_COGNITO_GROUP;
  process.env.ADMIN_COGNITO_GROUP = "BlanketRunAdmins";
  try {
    const event = makePlanEvent(
      JSON.stringify(["BlanketRunVolunteers", "BlanketRunAdmins"]),
    );
    event.headers = {};
    const response = await createApiHandler(stubRepository)(
      event,
    );

    assert.equal(response.statusCode, 400);
    assert.equal(
      JSON.parse(response.body).error.code,
      "INVALID_IDEMPOTENCY_KEY",
    );
  } finally {
    if (previousGroup === undefined) {
      delete process.env.ADMIN_COGNITO_GROUP;
    } else {
      process.env.ADMIN_COGNITO_GROUP = previousGroup;
    }
  }
});

test("local demo identity is rejected outside loopback SAM requests", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  const previousSamLocal = process.env.AWS_SAM_LOCAL;
  process.env.CLAIM_ACCESS_MODE = "local-demo";
  process.env.AWS_SAM_LOCAL = "true";
  try {
    const response = await createApiHandler(stubRepository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
        requestContext: {
          ...makeEvent({}).requestContext,
          identity: {
            ...makeEvent({}).requestContext.identity,
            sourceIp: "203.0.113.10",
          },
        },
      }),
    );

    assert.equal(response.statusCode, 403);
    assert.equal(JSON.parse(response.body).error.code, "LOCAL_CLAIMS_ONLY");
  } finally {
    if (previousMode === undefined) {
      delete process.env.CLAIM_ACCESS_MODE;
    } else {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
    if (previousSamLocal === undefined) {
      delete process.env.AWS_SAM_LOCAL;
    } else {
      process.env.AWS_SAM_LOCAL = previousSamLocal;
    }
  }
});

test("local SAM demo claims use only the fixed demo identity", async () => {
  const previousMode = process.env.CLAIM_ACCESS_MODE;
  const previousSamLocal = process.env.AWS_SAM_LOCAL;
  const claimedVolunteerIds: string[] = [];
  process.env.CLAIM_ACCESS_MODE = "local-demo";
  process.env.AWS_SAM_LOCAL = "true";
  try {
    const repository: ApiRepository = {
      ...stubRepository,
      claimRun: async (_runId, volunteerId) => {
        claimedVolunteerIds.push(volunteerId);
        throw new RepositoryConflictError("Run is already claimed");
      },
    };
    const response = await createApiHandler(repository)(
      makeEvent({
        resource: "/runs/{id}/claim",
        path: "/v1/runs/demo-run-01/claim",
        pathParameters: { id: "demo-run-01" },
        requestContext: {
          ...makeEvent({}).requestContext,
          identity: {
            ...makeEvent({}).requestContext.identity,
            sourceIp: "127.0.0.1",
          },
        },
      }),
    );

    assert.equal(response.statusCode, 409);
    assert.deepEqual(claimedVolunteerIds, ["demo-volunteer-01"]);
  } finally {
    if (previousMode === undefined) {
      delete process.env.CLAIM_ACCESS_MODE;
    } else {
      process.env.CLAIM_ACCESS_MODE = previousMode;
    }
    if (previousSamLocal === undefined) {
      delete process.env.AWS_SAM_LOCAL;
    } else {
      process.env.AWS_SAM_LOCAL = previousSamLocal;
    }
  }
});
