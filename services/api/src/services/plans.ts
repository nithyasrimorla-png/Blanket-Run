import { createHash, randomUUID } from "node:crypto";
import type { AllocationExplanation, Shelter } from "@blanket-run/engine";
import { ApiError, RepositoryConflictError } from "../errors";
import type {
  PlanPreview,
  PlanRequest,
  PublishedPlan,
  ShelterRecord,
} from "../models";
import type {
  ApiRepository,
  InventoryReservationLimit,
} from "../repository/contracts";

const MAX_PUBLISHED_SHELTERS = 48;

export async function previewPlan(
  repository: ApiRepository,
  request: PlanRequest,
): Promise<PlanPreview> {
  return (await calculatePlan(repository, request)).preview;
}

interface CalculatedPlan {
  readonly preview: PlanPreview;
  readonly inventoryLimits: readonly InventoryReservationLimit[];
}

async function calculatePlan(
  repository: ApiRepository,
  request: PlanRequest,
): Promise<CalculatedPlan> {
  const { allocateStock, DEMO_DATA_LABEL } = await import("@blanket-run/engine");
  const [stock, shelterRecords] = await Promise.all([
    repository.getStock(request.hubId, request.itemType),
    repository.listShelters(),
  ]);
  if (!stock) {
    throw new ApiError(404, "STOCK_NOT_FOUND", "No matching stock record exists");
  }

  const matchingShelters = shelterRecords.filter(
    (shelter) =>
      shelter.hubId === request.hubId &&
      shelter.needs.some((need) => need.itemType === request.itemType),
  );
  const allocationShelters: Shelter[] = matchingShelters.map((shelter) => {
    const need = shelter.needs.find(
      (candidate) => candidate.itemType === request.itemType,
    );
    const inventory = shelter.inventory.find(
      (candidate) => candidate.itemType === request.itemType,
    );

    if (!need) {
      throw new Error("Matching shelter need disappeared during plan creation");
    }

    return {
      id: shelter.id,
      headcount: shelter.headcount,
      targetPerPerson: need.targetPerPerson,
      onHand: inventory?.onHand ?? 0,
      inTransit: inventory?.inTransit ?? 0,
      coldExposure: shelter.coldExposure,
      vulnerablePeople: shelter.vulnerablePeople,
      daysSinceLastDelivery: shelter.daysSinceLastDelivery,
    };
  });
  const allocation = allocateStock(
    allocationShelters,
    stock.availableQuantity,
  );
  const inventoryLimits = getInventoryReservationLimits(
    allocation.explanations,
    matchingShelters,
    request.itemType,
  );
  const demoData =
    stock.demoData && matchingShelters.every((shelter) => shelter.demoData);

  return {
    preview: {
      ...allocation,
      hubId: request.hubId,
      itemType: request.itemType,
      demoData,
      ...(demoData ? { demoLabel: DEMO_DATA_LABEL } : {}),
    },
    inventoryLimits,
  };
}

export function getInventoryReservationLimits(
  explanations: readonly Pick<
    AllocationExplanation,
    "shelterId" | "targetDemand" | "allocatedQuantity"
  >[],
  shelters: readonly ShelterRecord[],
  itemType: string,
): InventoryReservationLimit[] {
  return explanations.flatMap((explanation) => {
    if (explanation.allocatedQuantity === 0) {
      return [];
    }
    const shelter = shelters.find(
      (candidate) => candidate.id === explanation.shelterId,
    );
    if (!shelter) {
      throw new Error(
        `Allocated shelter ${explanation.shelterId} was not found`,
      );
    }
    const inventory = shelter.inventory.find(
      (candidate) => candidate.itemType === itemType,
    );
    return [
      {
        shelterId: shelter.id,
        expectedOnHand: inventory?.onHand ?? 0,
        maxInTransitBeforeAllocation:
          explanation.targetDemand -
          (inventory?.onHand ?? 0) -
          explanation.allocatedQuantity,
      },
    ];
  });
}

export async function publishPlan(
  repository: ApiRepository,
  request: PlanRequest,
  idempotencyKey: string,
): Promise<PublishedPlan> {
  const keyHash = hash(idempotencyKey);
  const requestHash = hash(JSON.stringify(request));
  const existing = await getExistingPlan(repository, keyHash, requestHash);
  if (existing) {
    return existing;
  }

  const { preview, inventoryLimits } = await calculatePlan(
    repository,
    request,
  );
  if (preview.allocatedQuantity === 0) {
    throw new ApiError(
      409,
      "NO_ALLOCATABLE_STOCK",
      "There is no available stock for unmet shelter needs",
    );
  }
  const positiveAllocations = preview.explanations.filter(
    (explanation) => explanation.allocatedQuantity > 0,
  );
  if (positiveAllocations.length > MAX_PUBLISHED_SHELTERS) {
    throw new ApiError(
      422,
      "PLAN_TOO_LARGE",
      `A plan may allocate to at most ${MAX_PUBLISHED_SHELTERS} shelters`,
    );
  }

  const plan: PublishedPlan = {
    ...preview,
    id: randomUUID(),
    createdAt: new Date().toISOString(),
    status: "PUBLISHED",
  };

  try {
    await repository.publishPlan(
      plan,
      keyHash,
      requestHash,
      inventoryLimits,
    );
  } catch (error) {
    const retry = await getExistingPlan(repository, keyHash, requestHash);
    if (retry) {
      return retry;
    }
    if (error instanceof RepositoryConflictError) {
      throw new ApiError(
        409,
        "PLAN_CONFLICT",
        "Stock changed or the plan could not be published; refresh and retry",
      );
    }
    throw error;
  }

  return plan;
}

async function getExistingPlan(
  repository: ApiRepository,
  keyHash: string,
  requestHash: string,
): Promise<PublishedPlan | null> {
  const idempotency = await repository.getIdempotency(keyHash);
  if (!idempotency) {
    return null;
  }
  if (idempotency.requestHash !== requestHash) {
    throw new ApiError(
      409,
      "IDEMPOTENCY_KEY_REUSED",
      "This idempotency key was already used for a different request",
    );
  }

  const plan = await repository.getPlan(idempotency.planId);
  if (!plan) {
    throw new Error("Idempotency record points to a missing plan");
  }
  return plan;
}

function hash(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}
