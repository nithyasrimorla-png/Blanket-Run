export const GSI_NAME = "GSI1";

export const gsiPartition = {
  organizations: "TYPE#ORGANIZATION",
  hubs: "TYPE#HUB",
  shelters: "TYPE#SHELTER",
  stock: "TYPE#STOCK",
  plans: "TYPE#PLAN",
  runs: "TYPE#RUN",
} as const;

export const key = {
  organization: (id: string) => ({ PK: `ORG#${id}`, SK: "PROFILE" }),
  hub: (id: string) => ({ PK: `HUB#${id}`, SK: "PROFILE" }),
  shelter: (id: string) => ({ PK: `SHELTER#${id}`, SK: "PROFILE" }),
  shelterCollection: (id: string) => ({ PK: `SHELTER#${id}` }),
  need: (shelterId: string, itemType: string) => ({
    PK: `SHELTER#${shelterId}`,
    SK: `NEED#${itemType}`,
  }),
  inventory: (shelterId: string, itemType: string) => ({
    PK: `SHELTER#${shelterId}`,
    SK: `INVENTORY#${itemType}`,
  }),
  stock: (hubId: string, itemType: string) => ({
    PK: `HUB#${hubId}`,
    SK: `STOCK#${itemType}`,
  }),
  plan: (id: string) => ({ PK: `PLAN#${id}`, SK: "PLAN" }),
  idempotency: (keyHash: string) => ({
    PK: `IDEMPOTENCY#${keyHash}`,
    SK: "PLAN",
  }),
  run: (id: string) => ({ PK: `RUN#${id}`, SK: "PROFILE" }),
  volunteer: (id: string) => ({
    PK: `VOLUNTEER#${id}`,
    SK: "PROFILE",
  }),
  volunteerActiveRun: (id: string) => ({
    PK: `VOLUNTEER#${id}`,
    SK: "ACTIVE_RUN",
  }),
};
