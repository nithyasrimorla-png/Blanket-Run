import type { AllocationPlan } from "@blanket-run/engine";

export interface ShelterNeed {
  readonly itemType: string;
  readonly targetPerPerson: number;
}

export interface ShelterInventory {
  readonly itemType: string;
  readonly onHand: number;
  readonly inTransit: number;
}

export interface ShelterRecord {
  readonly id: string;
  readonly name: string;
  readonly organizationId: string;
  readonly hubId: string;
  readonly headcount: number;
  readonly coldExposure: number;
  readonly vulnerablePeople: number;
  readonly daysSinceLastDelivery: number;
  readonly needs: readonly ShelterNeed[];
  readonly inventory: readonly ShelterInventory[];
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface StockRecord {
  readonly hubId: string;
  readonly itemType: string;
  readonly availableQuantity: number;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface PublishedPlan extends AllocationPlan {
  readonly id: string;
  readonly hubId: string;
  readonly itemType: string;
  readonly createdAt: string;
  readonly status: "PUBLISHED";
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface DeliveryRun {
  readonly id: string;
  readonly planId: string;
  readonly shelterId: string;
  readonly hubId: string;
  readonly itemType: string;
  readonly quantity: number;
  readonly status: "OPEN" | "CLAIMED";
  readonly claimedBy?: string;
  readonly createdAt: string;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface IdempotencyRecord {
  readonly planId: string;
  readonly requestHash: string;
}

export interface PlanRequest {
  readonly hubId: string;
  readonly itemType: string;
}

export interface PlanPreview extends AllocationPlan {
  readonly hubId: string;
  readonly itemType: string;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}
