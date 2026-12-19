import { allocateStock, DEMO_DATA_LABEL, type Shelter } from "@blanket-run/engine";
import { ApiRequestError } from "./api-error";
import type {
  DeliveryRun,
  PlanPreview,
  PlanRequest,
  PublishedPlan,
  ShelterRecord,
  StockRecord,
} from "./api";

const demoLabel = `${DEMO_DATA_LABEL} This local demo is simulated in this browser; no AWS services or persistent storage are used.`;
const demoVolunteerId = "demo-volunteer-01";
const demoOrganizationId = "demo-org-winter-relief";
const demoHubId = "demo-hub-central";
const demoItemType = "blanket";

let shelters: ShelterRecord[] = [
  {
    id: "demo-shelter-01",
    name: "DEMO Shelter North",
    organizationId: demoOrganizationId,
    hubId: demoHubId,
    headcount: 120,
    coldExposure: 85,
    vulnerablePeople: 44,
    daysSinceLastDelivery: 12,
    needs: [{ itemType: demoItemType, targetPerPerson: 1 }],
    inventory: [{ itemType: demoItemType, onHand: 32, inTransit: 8 }],
    demoData: true,
    demoLabel,
  },
  {
    id: "demo-shelter-02",
    name: "DEMO Shelter East",
    organizationId: demoOrganizationId,
    hubId: demoHubId,
    headcount: 80,
    coldExposure: 55,
    vulnerablePeople: 12,
    daysSinceLastDelivery: 4,
    needs: [{ itemType: demoItemType, targetPerPerson: 1 }],
    inventory: [{ itemType: demoItemType, onHand: 55, inTransit: 0 }],
    demoData: true,
    demoLabel,
  },
  {
    id: "demo-shelter-03",
    name: "DEMO Shelter South",
    organizationId: demoOrganizationId,
    hubId: demoHubId,
    headcount: 65,
    coldExposure: 72,
    vulnerablePeople: 25,
    daysSinceLastDelivery: 19,
    needs: [{ itemType: demoItemType, targetPerPerson: 1 }],
    inventory: [{ itemType: demoItemType, onHand: 14, inTransit: 3 }],
    demoData: true,
    demoLabel,
  },
  {
    id: "demo-shelter-04",
    name: "DEMO Shelter West",
    organizationId: demoOrganizationId,
    hubId: demoHubId,
    headcount: 50,
    coldExposure: 100,
    vulnerablePeople: 30,
    daysSinceLastDelivery: 24,
    needs: [{ itemType: demoItemType, targetPerPerson: 1 }],
    inventory: [{ itemType: demoItemType, onHand: 8, inTransit: 10 }],
    demoData: true,
    demoLabel,
  },
  {
    id: "demo-shelter-05",
    name: "DEMO Shelter Central",
    organizationId: demoOrganizationId,
    hubId: demoHubId,
    headcount: 100,
    coldExposure: 63,
    vulnerablePeople: 38,
    daysSinceLastDelivery: 8,
    needs: [{ itemType: demoItemType, targetPerPerson: 1 }],
    inventory: [{ itemType: demoItemType, onHand: 41, inTransit: 6 }],
    demoData: true,
    demoLabel,
  },
];

let stock: StockRecord[] = [
  {
    hubId: demoHubId,
    itemType: demoItemType,
    availableQuantity: 160,
    demoData: true,
    demoLabel,
  },
];
let runs: DeliveryRun[] = [];
const plansByIdempotencyKey = new Map<string, PublishedPlan>();

export async function getDemoShelters(): Promise<ShelterRecord[]> {
  return shelters.map((shelter) => ({
    ...shelter,
    needs: shelter.needs.map((need) => ({ ...need })),
    inventory: shelter.inventory.map((item) => ({ ...item })),
  }));
}

export async function getDemoStock(): Promise<StockRecord[]> {
  return stock.map((record) => ({ ...record }));
}

export async function getDemoRuns(): Promise<DeliveryRun[]> {
  return runs.map((run) => ({ ...run }));
}

export async function claimDemoRun(runId: string): Promise<DeliveryRun> {
  const run = runs.find((candidate) => candidate.id === runId);
  if (!run) {
    throw new ApiRequestError("Delivery run was not found", 404);
  }
  if (
    run.status === "CLAIMED" ||
    runs.some(
      (candidate) =>
        candidate.status === "CLAIMED" &&
        candidate.claimedBy === demoVolunteerId,
    )
  ) {
    throw new ApiRequestError(
      "Run is claimed or volunteer already has an active run",
      409,
    );
  }
  const claimed = {
    ...run,
    status: "CLAIMED" as const,
    claimedBy: demoVolunteerId,
  };
  runs = runs.map((candidate) => (candidate.id === runId ? claimed : candidate));
  return { ...claimed };
}

export async function releaseDemoRun(runId: string): Promise<DeliveryRun> {
  const run = runs.find((candidate) => candidate.id === runId);
  if (!run) {
    throw new ApiRequestError("Delivery run was not found", 404);
  }
  if (run.status !== "CLAIMED" || run.claimedBy !== demoVolunteerId) {
    throw new ApiRequestError(
      "Run is not actively claimed by this demo volunteer",
      409,
    );
  }
  const { claimedBy: _claimedBy, ...released } = run;
  const updated = { ...released, status: "OPEN" as const };
  runs = runs.map((candidate) => (candidate.id === runId ? updated : candidate));
  return { ...updated };
}

export async function previewDemoPlan(
  request: PlanRequest,
): Promise<PlanPreview> {
  return calculateDemoPlan(request);
}

export async function publishDemoPlan(
  request: PlanRequest,
  idempotencyKey: string,
): Promise<PublishedPlan> {
  const previous = plansByIdempotencyKey.get(idempotencyKey);
  if (previous) {
    if (
      previous.hubId !== request.hubId ||
      previous.itemType !== request.itemType
    ) {
      throw new ApiRequestError(
        "This idempotency key was already used for a different request",
        409,
      );
    }
    return {
      ...previous,
      explanations: previous.explanations.map((item) => ({ ...item })),
    };
  }

  const preview = calculateDemoPlan(request);
  if (preview.allocatedQuantity === 0) {
    throw new ApiRequestError(
      "There is no available stock for unmet shelter needs",
      409,
    );
  }

  const plan: PublishedPlan = {
    ...preview,
    id: globalThis.crypto.randomUUID(),
    createdAt: new Date().toISOString(),
    status: "PUBLISHED",
  };
  stock = stock.map((record) =>
    record.hubId === request.hubId && record.itemType === request.itemType
      ? {
          ...record,
          availableQuantity: record.availableQuantity - plan.allocatedQuantity,
        }
      : record,
  );
  const allocations = new Map(
    plan.explanations.map((item) => [item.shelterId, item.allocatedQuantity]),
  );
  shelters = shelters.map((shelter) => ({
    ...shelter,
    inventory: shelter.inventory.map((item) => ({
      ...item,
      inTransit:
        item.itemType === request.itemType
          ? item.inTransit + (allocations.get(shelter.id) ?? 0)
          : item.inTransit,
    })),
  }));
  runs = [
    ...runs,
    ...plan.explanations
      .filter((item) => item.allocatedQuantity > 0)
      .map((item): DeliveryRun => ({
        id: globalThis.crypto.randomUUID(),
        planId: plan.id,
        shelterId: item.shelterId,
        hubId: plan.hubId,
        itemType: plan.itemType,
        quantity: item.allocatedQuantity,
        status: "OPEN",
        createdAt: plan.createdAt,
        demoData: true,
        demoLabel,
      })),
  ];
  plansByIdempotencyKey.set(idempotencyKey, plan);
  return {
    ...plan,
    explanations: plan.explanations.map((item) => ({ ...item })),
  };
}

function calculateDemoPlan(request: PlanRequest): PlanPreview {
  const matchingStock = stock.find(
    (record) =>
      record.hubId === request.hubId && record.itemType === request.itemType,
  );
  if (!matchingStock) {
    throw new ApiRequestError("No matching stock record exists", 404);
  }

  const matchingShelters = shelters.filter(
    (shelter) =>
      shelter.hubId === request.hubId &&
      shelter.needs.some((need) => need.itemType === request.itemType),
  );
  const allocationShelters: Shelter[] = matchingShelters.map((shelter) => {
    const need = shelter.needs.find(
      (item) => item.itemType === request.itemType,
    );
    const inventory = shelter.inventory.find(
      (item) => item.itemType === request.itemType,
    );
    if (!need) {
      throw new Error("Matching demo shelter need disappeared during planning");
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
  return {
    ...allocateStock(allocationShelters, matchingStock.availableQuantity),
    hubId: request.hubId,
    itemType: request.itemType,
    demoData: true,
    demoLabel,
  };
}
