import type { Shelter } from "./index";

export const DEMO_DATA_LABEL = "DEMO DATA: synthetic examples only.";

export const DEMO_SHELTERS: readonly Shelter[] = Object.freeze([
  Object.freeze({
    id: "shelter-north",
    headcount: 120,
    targetPerPerson: 1,
    onHand: 32,
    inTransit: 8,
    coldExposure: 85,
    vulnerablePeople: 44,
    daysSinceLastDelivery: 12,
  }),
  Object.freeze({
    id: "shelter-east",
    headcount: 80,
    targetPerPerson: 1,
    onHand: 55,
    inTransit: 0,
    coldExposure: 55,
    vulnerablePeople: 12,
    daysSinceLastDelivery: 4,
  }),
  Object.freeze({
    id: "shelter-west",
    headcount: 50,
    targetPerPerson: 1,
    onHand: 8,
    inTransit: 10,
    coldExposure: 100,
    vulnerablePeople: 30,
    daysSinceLastDelivery: 24,
  }),
]);

export const DEMO_AVAILABLE_STOCK = 90;
