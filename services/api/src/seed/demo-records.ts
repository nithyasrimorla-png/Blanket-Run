import { key, gsiPartition } from "../repository/keys";

export const DEMO_DATA_LABEL =
  "DEMO DATA: synthetic records, not real organizations, shelters, hubs, or people.";
export const DEMO_ORGANIZATION_ID = "demo-org-winter-relief";
export const DEMO_HUB_ID = "demo-hub-central";
export const DEMO_ITEM_TYPE = "blanket";
export const DEMO_SEED_TIMESTAMP = "2026-01-01T00:00:00.000Z";

export type SeedItem = {
  PK: string;
  SK: string;
  [attribute: string]: string | number | boolean;
};

const demoShelterFixtures = [
  {
    id: "demo-shelter-01",
    name: "DEMO Shelter North",
    headcount: 120,
    coldExposure: 85,
    vulnerablePeople: 44,
    daysSinceLastDelivery: 12,
    onHand: 32,
    inTransit: 8,
  },
  {
    id: "demo-shelter-02",
    name: "DEMO Shelter East",
    headcount: 80,
    coldExposure: 55,
    vulnerablePeople: 12,
    daysSinceLastDelivery: 4,
    onHand: 55,
    inTransit: 0,
  },
  {
    id: "demo-shelter-03",
    name: "DEMO Shelter South",
    headcount: 65,
    coldExposure: 72,
    vulnerablePeople: 25,
    daysSinceLastDelivery: 19,
    onHand: 14,
    inTransit: 3,
  },
  {
    id: "demo-shelter-04",
    name: "DEMO Shelter West",
    headcount: 50,
    coldExposure: 100,
    vulnerablePeople: 30,
    daysSinceLastDelivery: 24,
    onHand: 8,
    inTransit: 10,
  },
  {
    id: "demo-shelter-05",
    name: "DEMO Shelter Central",
    headcount: 100,
    coldExposure: 63,
    vulnerablePeople: 38,
    daysSinceLastDelivery: 8,
    onHand: 41,
    inTransit: 6,
  },
] as const;

export function buildDemoRecords(): SeedItem[] {
  const demoFields = {
    demoData: true,
    demoLabel: DEMO_DATA_LABEL,
  };

  const organization: SeedItem = {
    ...key.organization(DEMO_ORGANIZATION_ID),
    entityType: "ORGANIZATION",
    id: DEMO_ORGANIZATION_ID,
    name: "DEMO Winter Relief Organization",
    GSI1PK: gsiPartition.organizations,
    GSI1SK: `ORGANIZATION#${DEMO_ORGANIZATION_ID}`,
    createdAt: DEMO_SEED_TIMESTAMP,
    ...demoFields,
  };
  const hub: SeedItem = {
    ...key.hub(DEMO_HUB_ID),
    entityType: "HUB",
    id: DEMO_HUB_ID,
    organizationId: DEMO_ORGANIZATION_ID,
    name: "DEMO Central Donation Hub",
    GSI1PK: gsiPartition.hubs,
    GSI1SK: `HUB#${DEMO_HUB_ID}`,
    createdAt: DEMO_SEED_TIMESTAMP,
    ...demoFields,
  };
  const shelterItems = demoShelterFixtures.flatMap((shelter) => [
    {
      ...key.shelter(shelter.id),
      entityType: "SHELTER",
      id: shelter.id,
      name: shelter.name,
      organizationId: DEMO_ORGANIZATION_ID,
      hubId: DEMO_HUB_ID,
      headcount: shelter.headcount,
      coldExposure: shelter.coldExposure,
      vulnerablePeople: shelter.vulnerablePeople,
      daysSinceLastDelivery: shelter.daysSinceLastDelivery,
      GSI1PK: gsiPartition.shelters,
      GSI1SK: `SHELTER#${shelter.id}`,
      ...demoFields,
    },
    {
      ...key.need(shelter.id, DEMO_ITEM_TYPE),
      entityType: "SHELTER_NEED",
      itemType: DEMO_ITEM_TYPE,
      targetPerPerson: 1,
      ...demoFields,
    },
    {
      ...key.inventory(shelter.id, DEMO_ITEM_TYPE),
      entityType: "SHELTER_INVENTORY",
      itemType: DEMO_ITEM_TYPE,
      onHand: shelter.onHand,
      inTransit: shelter.inTransit,
      ...demoFields,
    },
  ]);
  const stock: SeedItem = {
    ...key.stock(DEMO_HUB_ID, DEMO_ITEM_TYPE),
    entityType: "STOCK",
    hubId: DEMO_HUB_ID,
    itemType: DEMO_ITEM_TYPE,
    availableQuantity: 160,
    GSI1PK: gsiPartition.stock,
    GSI1SK: `STOCK#${DEMO_ITEM_TYPE}#HUB#${DEMO_HUB_ID}`,
    ...demoFields,
  };
  const volunteers: SeedItem[] = [1, 2, 3].map((number) => {
    const id = `demo-volunteer-${String(number).padStart(2, "0")}`;
    return {
      ...key.volunteer(id),
      entityType: "VOLUNTEER",
      id,
      name: `DEMO Volunteer ${String(number).padStart(2, "0")}`,
      GSI1PK: "TYPE#VOLUNTEER",
      GSI1SK: `VOLUNTEER#${id}`,
      createdAt: DEMO_SEED_TIMESTAMP,
      ...demoFields,
    };
  });

  return [organization, hub, ...shelterItems, stock, ...volunteers];
}
