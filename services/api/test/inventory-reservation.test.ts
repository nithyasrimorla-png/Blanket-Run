import * as assert from "node:assert/strict";
import { test } from "node:test";
import type { ShelterRecord } from "../src/models";
import { getInventoryReservationLimits } from "../src/services/plans";

test("reservation caps include current in-transit stock and leave no excess need", () => {
  const shelter: ShelterRecord = {
    id: "shelter-01",
    name: "Test shelter",
    organizationId: "org-01",
    hubId: "hub-01",
    headcount: 10,
    coldExposure: 50,
    vulnerablePeople: 2,
    daysSinceLastDelivery: 1,
    needs: [{ itemType: "blanket", targetPerPerson: 1 }],
    inventory: [{ itemType: "blanket", onHand: 3, inTransit: 2 }],
    demoData: false,
  };

  const limits = getInventoryReservationLimits(
    [
      { shelterId: "shelter-01", targetDemand: 10, allocatedQuantity: 2 },
      { shelterId: "shelter-02", targetDemand: 10, allocatedQuantity: 0 },
    ],
    [shelter],
    "blanket",
  );

  assert.deepEqual(limits, [
    {
      shelterId: "shelter-01",
      expectedOnHand: 3,
      maxInTransitBeforeAllocation: 5,
    },
  ]);
});
