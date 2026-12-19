import {
  DynamoDBClient,
} from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  GetCommand,
  PutCommand,
  QueryCommand,
  TransactWriteCommand,
  type TransactWriteCommandInput,
  UpdateCommand,
} from "@aws-sdk/lib-dynamodb";
import { randomUUID } from "node:crypto";
import {
  isTransactionConflict,
  RepositoryConflictError,
  RepositoryNotFoundError,
} from "../errors";
import type {
  DeliveryRun,
  IdempotencyRecord,
  PublishedPlan,
  ShelterInventory,
  ShelterNeed,
  ShelterRecord,
  StockRecord,
} from "../models";
import type {
  ApiRepository,
  InventoryReservationLimit,
} from "./contracts";
import { GSI_NAME, gsiPartition, key } from "./keys";

type DbItem = Record<string, unknown>;

const MAX_PUBLISHED_SHELTERS = 48;

export class DynamoRepository implements ApiRepository {
  private readonly client: DynamoDBDocumentClient;

  constructor(
    private readonly tableName = process.env.TABLE_NAME,
    client?: DynamoDBDocumentClient,
  ) {
    if (!tableName) {
      throw new Error("TABLE_NAME must be configured for the DynamoDB repository");
    }

    this.client =
      client ??
      DynamoDBDocumentClient.from(new DynamoDBClient({}), {
        marshallOptions: { removeUndefinedValues: true },
      });
  }

  async listShelters(): Promise<ShelterRecord[]> {
    const profiles = await this.queryIndex(gsiPartition.shelters);
    const shelters = await Promise.all(
      profiles.map((profile) => this.getShelter(readString(profile, "id"))),
    );
    return shelters.filter((shelter): shelter is ShelterRecord => shelter !== null);
  }

  async getShelter(shelterId: string): Promise<ShelterRecord | null> {
    const items = await this.queryShelterItems(shelterId);
    const profile = items.find(
      (item) => item.SK === "PROFILE" && item.entityType === "SHELTER",
    );
    if (!profile) {
      return null;
    }

    const needs: ShelterNeed[] = items
      .filter((item) => typeof item.SK === "string" && item.SK.startsWith("NEED#"))
      .map((item) => ({
        itemType: readString(item, "itemType"),
        targetPerPerson: readNumber(item, "targetPerPerson"),
      }));
    const inventory: ShelterInventory[] = items
      .filter(
        (item) =>
          typeof item.SK === "string" && item.SK.startsWith("INVENTORY#"),
      )
      .map((item) => ({
        itemType: readString(item, "itemType"),
        onHand: readNumber(item, "onHand"),
        inTransit: readNumber(item, "inTransit"),
      }));

    return {
      id: readString(profile, "id"),
      name: readString(profile, "name"),
      organizationId: readString(profile, "organizationId"),
      hubId: readString(profile, "hubId"),
      headcount: readNumber(profile, "headcount"),
      coldExposure: readNumber(profile, "coldExposure"),
      vulnerablePeople: readNumber(profile, "vulnerablePeople"),
      daysSinceLastDelivery: readNumber(profile, "daysSinceLastDelivery"),
      needs,
      inventory,
      demoData: readBoolean(profile, "demoData"),
      demoLabel: readOptionalString(profile, "demoLabel"),
    };
  }

  async listStock(hubId?: string): Promise<StockRecord[]> {
    const items = await this.queryIndex(gsiPartition.stock);
    return items
      .filter((item) => hubId === undefined || item.hubId === hubId)
      .map(parseStock);
  }

  async getStock(hubId: string, itemType: string): Promise<StockRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: key.stock(hubId, itemType),
        ConsistentRead: true,
      }),
    );
    return result.Item ? parseStock(result.Item as DbItem) : null;
  }

  async getPlan(planId: string): Promise<PublishedPlan | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: key.plan(planId),
        ConsistentRead: true,
      }),
    );
    if (!result.Item) {
      return null;
    }

    const payload = result.Item.plan;
    if (!payload || typeof payload !== "object") {
      throw new Error(`Stored plan ${planId} has an invalid payload`);
    }
    return payload as PublishedPlan;
  }

  async listRuns(): Promise<DeliveryRun[]> {
    return (await this.queryIndex(gsiPartition.runs)).map(parseRun);
  }

  async getIdempotency(keyHash: string): Promise<IdempotencyRecord | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: key.idempotency(keyHash),
        ConsistentRead: true,
      }),
    );
    if (!result.Item) {
      return null;
    }

    return {
      planId: readString(result.Item as DbItem, "planId"),
      requestHash: readString(result.Item as DbItem, "requestHash"),
    };
  }

  async publishPlan(
    plan: PublishedPlan,
    keyHash: string,
    requestHash: string,
    inventoryLimits: readonly InventoryReservationLimit[],
  ): Promise<void> {
    const allocations = plan.explanations.filter(
      (explanation) => explanation.allocatedQuantity > 0,
    );
    if (allocations.length > MAX_PUBLISHED_SHELTERS) {
      throw new RepositoryConflictError(
        `A published plan can allocate to at most ${MAX_PUBLISHED_SHELTERS} shelters`,
      );
    }

    const createdAt = plan.createdAt;
    const transactionItems: NonNullable<
      TransactWriteCommandInput["TransactItems"]
    > = [
      {
        Update: {
          TableName: this.tableName,
          Key: key.stock(plan.hubId, plan.itemType),
          UpdateExpression: "SET #available = #available - :quantity",
          ConditionExpression:
            "attribute_exists(PK) AND #available >= :quantity",
          ExpressionAttributeNames: { "#available": "availableQuantity" },
          ExpressionAttributeValues: {
            ":quantity": plan.allocatedQuantity,
          },
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...key.plan(plan.id),
            entityType: "PLAN",
            id: plan.id,
            GSI1PK: gsiPartition.plans,
            GSI1SK: `PLAN#${createdAt}#${plan.id}`,
            demoData: plan.demoData,
            ...(plan.demoLabel ? { demoLabel: plan.demoLabel } : {}),
            plan,
          },
          ConditionExpression: "attribute_not_exists(PK)",
        },
      },
      {
        Put: {
          TableName: this.tableName,
          Item: {
            ...key.idempotency(keyHash),
            entityType: "IDEMPOTENCY",
            planId: plan.id,
            requestHash,
            demoData: plan.demoData,
            ...(plan.demoLabel ? { demoLabel: plan.demoLabel } : {}),
          },
          ConditionExpression: "attribute_not_exists(PK)",
        },
      },
    ];

    for (const explanation of allocations) {
      const runId = randomUUID();
      const inventoryLimit = inventoryLimits.find(
        (limit) => limit.shelterId === explanation.shelterId,
      );
      if (!inventoryLimit) {
        throw new Error(
          `Missing inventory reservation limit for ${explanation.shelterId}`,
        );
      }
      transactionItems.push(
        {
          Update: {
            TableName: this.tableName,
            Key: key.inventory(explanation.shelterId, plan.itemType),
            UpdateExpression:
              "SET #inTransit = if_not_exists(#inTransit, :zero) + :quantity",
            ConditionExpression:
              "attribute_exists(PK) AND #onHand = :expectedOnHand AND (attribute_not_exists(#inTransit) OR #inTransit <= :maxInTransit)",
            ExpressionAttributeNames: {
              "#inTransit": "inTransit",
              "#onHand": "onHand",
            },
            ExpressionAttributeValues: {
              ":zero": 0,
              ":quantity": explanation.allocatedQuantity,
              ":expectedOnHand": inventoryLimit.expectedOnHand,
              ":maxInTransit":
                inventoryLimit.maxInTransitBeforeAllocation,
            },
          },
        },
        {
          Put: {
            TableName: this.tableName,
            Item: {
              ...key.run(runId),
              entityType: "RUN",
              id: runId,
              planId: plan.id,
              shelterId: explanation.shelterId,
              hubId: plan.hubId,
              itemType: plan.itemType,
              quantity: explanation.allocatedQuantity,
              status: "OPEN",
              createdAt,
              GSI1PK: gsiPartition.runs,
              GSI1SK: `RUN#OPEN#${createdAt}#${runId}`,
              demoData: plan.demoData,
              ...(plan.demoLabel ? { demoLabel: plan.demoLabel } : {}),
            },
            ConditionExpression: "attribute_not_exists(PK)",
          },
        },
      );
    }

    try {
      await this.client.send(
        new TransactWriteCommand({ TransactItems: transactionItems }),
      );
    } catch (error) {
      if (isTransactionConflict(error)) {
        throw new RepositoryConflictError(
          "Stock changed or the plan was already published",
        );
      }
      throw error;
    }
  }

  async claimRun(runId: string, volunteerId: string): Promise<DeliveryRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new RepositoryNotFoundError("Delivery run was not found");
    }
    const claimedAt = new Date().toISOString();

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              ConditionCheck: {
                TableName: this.tableName,
                Key: key.volunteer(volunteerId),
                ConditionExpression: "attribute_exists(PK)",
              },
            },
            {
              Update: {
                TableName: this.tableName,
                Key: key.run(runId),
                UpdateExpression:
                  "SET #status = :claimed, claimedBy = :volunteerId, claimedAt = :claimedAt, GSI1SK = :gsi1sk",
                ConditionExpression:
                  "#status = :open AND attribute_not_exists(claimedBy)",
                ExpressionAttributeNames: { "#status": "status" },
                ExpressionAttributeValues: {
                  ":claimed": "CLAIMED",
                  ":open": "OPEN",
                  ":volunteerId": volunteerId,
                  ":claimedAt": claimedAt,
                  ":gsi1sk": `RUN#CLAIMED#${runId}`,
                },
              },
            },
            {
              Put: {
                TableName: this.tableName,
                Item: {
                  ...key.volunteerActiveRun(volunteerId),
                  entityType: "ACTIVE_RUN",
                  runId,
                  claimedAt,
                  demoData: run.demoData,
                  ...(run.demoLabel ? { demoLabel: run.demoLabel } : {}),
                },
                ConditionExpression: "attribute_not_exists(PK)",
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (isTransactionConflict(error)) {
        throw new RepositoryConflictError(
          "Run is claimed or volunteer already has an active run",
        );
      }
      throw error;
    }

    return { ...run, status: "CLAIMED", claimedBy: volunteerId };
  }

  async releaseRun(runId: string, volunteerId: string): Promise<DeliveryRun> {
    const run = await this.getRun(runId);
    if (!run) {
      throw new RepositoryNotFoundError("Delivery run was not found");
    }

    try {
      await this.client.send(
        new TransactWriteCommand({
          TransactItems: [
            {
              Update: {
                TableName: this.tableName,
                Key: key.run(runId),
                UpdateExpression:
                  "SET #status = :open, GSI1SK = :gsi1sk REMOVE claimedBy, claimedAt",
                ConditionExpression:
                  "#status = :claimed AND claimedBy = :volunteerId",
                ExpressionAttributeNames: { "#status": "status" },
                ExpressionAttributeValues: {
                  ":claimed": "CLAIMED",
                  ":open": "OPEN",
                  ":volunteerId": volunteerId,
                  ":gsi1sk": `RUN#OPEN#${run.createdAt}#${runId}`,
                },
              },
            },
            {
              Delete: {
                TableName: this.tableName,
                Key: key.volunteerActiveRun(volunteerId),
                ConditionExpression: "runId = :runId",
                ExpressionAttributeValues: { ":runId": runId },
              },
            },
          ],
        }),
      );
    } catch (error) {
      if (isTransactionConflict(error)) {
        throw new RepositoryConflictError(
          "Run is not actively claimed by this volunteer",
        );
      }
      throw error;
    }

    const { claimedBy: _claimedBy, ...releasedRun } = run;
    return { ...releasedRun, status: "OPEN" };
  }

  private async getRun(runId: string): Promise<DeliveryRun | null> {
    const result = await this.client.send(
      new GetCommand({
        TableName: this.tableName,
        Key: key.run(runId),
        ConsistentRead: true,
      }),
    );
    return result.Item ? parseRun(result.Item as DbItem) : null;
  }

  private async queryIndex(partition: string): Promise<DbItem[]> {
    const items: DbItem[] = [];
    let lastEvaluatedKey: Record<string, unknown> | undefined;

    do {
      const result = await this.client.send(
        new QueryCommand({
          TableName: this.tableName,
          IndexName: GSI_NAME,
          KeyConditionExpression: "GSI1PK = :partition",
          ExpressionAttributeValues: { ":partition": partition },
          ExclusiveStartKey: lastEvaluatedKey,
        }),
      );
      items.push(...((result.Items ?? []) as DbItem[]));
      lastEvaluatedKey = result.LastEvaluatedKey as
        | Record<string, unknown>
        | undefined;
    } while (lastEvaluatedKey);

    return items;
  }

  private async queryShelterItems(shelterId: string): Promise<DbItem[]> {
    const items: DbItem[] = [];
    let lastEvaluatedKey: Record<string, unknown> | undefined;

    do {
      const result = await this.client.send(
        new QueryCommand({
          TableName: this.tableName,
          KeyConditionExpression: "PK = :pk",
          ExpressionAttributeValues: { ":pk": `SHELTER#${shelterId}` },
          ConsistentRead: true,
          ExclusiveStartKey: lastEvaluatedKey,
        }),
      );
      items.push(...((result.Items ?? []) as DbItem[]));
      lastEvaluatedKey = result.LastEvaluatedKey as
        | Record<string, unknown>
        | undefined;
    } while (lastEvaluatedKey);

    return items;
  }
}

function parseStock(item: DbItem): StockRecord {
  return {
    hubId: readString(item, "hubId"),
    itemType: readString(item, "itemType"),
    availableQuantity: readNumber(item, "availableQuantity"),
    demoData: readBoolean(item, "demoData"),
    demoLabel: readOptionalString(item, "demoLabel"),
  };
}

function parseRun(item: DbItem): DeliveryRun {
  const status = readString(item, "status");
  if (status !== "OPEN" && status !== "CLAIMED") {
    throw new Error("Stored delivery run has an invalid status");
  }
  return {
    id: readString(item, "id"),
    planId: readString(item, "planId"),
    shelterId: readString(item, "shelterId"),
    hubId: readString(item, "hubId"),
    itemType: readString(item, "itemType"),
    quantity: readNumber(item, "quantity"),
    status,
    claimedBy: readOptionalString(item, "claimedBy"),
    createdAt: readString(item, "createdAt"),
    demoData: readBoolean(item, "demoData"),
    demoLabel: readOptionalString(item, "demoLabel"),
  };
}

function readString(item: DbItem, field: string): string {
  const value = item[field];
  if (typeof value !== "string") {
    throw new Error(`Stored item field ${field} must be a string`);
  }
  return value;
}

function readOptionalString(item: DbItem, field: string): string | undefined {
  const value = item[field];
  if (value === undefined) {
    return undefined;
  }
  if (typeof value !== "string") {
    throw new Error(`Stored item field ${field} must be a string`);
  }
  return value;
}

function readNumber(item: DbItem, field: string): number {
  const value = item[field];
  if (typeof value !== "number" || !Number.isFinite(value)) {
    throw new Error(`Stored item field ${field} must be a finite number`);
  }
  return value;
}

function readBoolean(item: DbItem, field: string): boolean {
  const value = item[field];
  if (typeof value !== "boolean") {
    throw new Error(`Stored item field ${field} must be a boolean`);
  }
  return value;
}
