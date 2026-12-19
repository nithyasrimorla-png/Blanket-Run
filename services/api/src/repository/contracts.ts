import type {
  DeliveryRun,
  IdempotencyRecord,
  PublishedPlan,
  ShelterRecord,
  StockRecord,
} from "../models";

export interface ClaimRepository {
  claimRun(runId: string, volunteerId: string): Promise<DeliveryRun>;
  releaseRun(runId: string, volunteerId: string): Promise<DeliveryRun>;
}

export interface InventoryReservationLimit {
  readonly shelterId: string;
  readonly expectedOnHand: number;
  readonly maxInTransitBeforeAllocation: number;
}

export interface ApiRepository extends ClaimRepository {
  listShelters(): Promise<ShelterRecord[]>;
  listStock(hubId?: string): Promise<StockRecord[]>;
  getStock(hubId: string, itemType: string): Promise<StockRecord | null>;
  getPlan(planId: string): Promise<PublishedPlan | null>;
  listRuns(): Promise<DeliveryRun[]>;
  getIdempotency(keyHash: string): Promise<IdempotencyRecord | null>;
  publishPlan(
    plan: PublishedPlan,
    keyHash: string,
    requestHash: string,
    inventoryLimits: readonly InventoryReservationLimit[],
  ): Promise<void>;
}
