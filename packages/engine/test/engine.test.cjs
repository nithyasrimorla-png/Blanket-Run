const assert = require("node:assert/strict");
const test = require("node:test");
const {
  allocateStock,
  calculateDemandGap,
  DEMO_AVAILABLE_STOCK,
  DEMO_DATA_LABEL,
  DEMO_SHELTERS,
  simulateColdExposure,
  scoreUrgency,
} = require("../dist/index.js");

function makeShelter(overrides = {}) {
  return {
    id: "shelter-a",
    headcount: 100,
    targetPerPerson: 1,
    onHand: 0,
    inTransit: 0,
    coldExposure: 50,
    vulnerablePeople: 20,
    daysSinceLastDelivery: 10,
    ...overrides,
  };
}

test("demand gap rounds target demand up and subtracts inventory", () => {
  assert.equal(
    calculateDemandGap(
      makeShelter({
        headcount: 3,
        targetPerPerson: 0.5,
        onHand: 1,
        inTransit: 0,
      }),
    ),
    1,
  );
  assert.equal(
    calculateDemandGap(
      makeShelter({ headcount: 2, onHand: 2, inTransit: 1 }),
    ),
    0,
  );
  assert.equal(calculateDemandGap(makeShelter({ headcount: 0 })), 0);
});

test("urgency score reports the default weighted components", () => {
  const result = scoreUrgency(
    makeShelter({
      onHand: 50,
      inTransit: 10,
      coldExposure: 80,
      vulnerablePeople: 25,
      daysSinceLastDelivery: 15,
    }),
  );

  assert.deepEqual(result.components, {
    coverageDeficit: 40,
    coldExposure: 80,
    vulnerablePopulationShare: 25,
    daysSinceLastDelivery: 50,
  });
  assert.equal(result.score, 50.5);
  assert.equal(result.weights.coverageDeficit, 35);
});

test("urgency weights are configurable and delivery age is capped", () => {
  const result = scoreUrgency(
    makeShelter({ coldExposure: 80, daysSinceLastDelivery: 60 }),
    {
      weights: {
        coverageDeficit: 0,
        coldExposure: 1,
        vulnerablePopulationShare: 0,
        daysSinceLastDelivery: 0,
      },
    },
  );

  assert.equal(result.score, 80);
  assert.equal(result.components.daysSinceLastDelivery, 100);
});

test("cold-night simulation adjusts exposure and clamps it to its valid range", () => {
  assert.equal(simulateColdExposure(50, 0, -5), 60);
  assert.equal(simulateColdExposure(50, 0, 5), 40);
  assert.equal(simulateColdExposure(98, 0, -5), 100);
  assert.equal(simulateColdExposure(2, 0, 5), 0);
  assert.equal(simulateColdExposure(50, -3, -3), 50);
  assert.throws(() => simulateColdExposure(50, Number.NaN, 0), RangeError);
});

test("water-filling is fair and tie-breaking is independent of input order", () => {
  const shelters = [
    makeShelter({ id: "shelter-b" }),
    makeShelter({ id: "shelter-a" }),
  ];
  const first = allocateStock(shelters, 5);
  const second = allocateStock([...shelters].reverse(), 5);
  const allocationMap = (plan) =>
    Object.fromEntries(
      plan.explanations.map(({ shelterId, allocatedQuantity }) => [
        shelterId,
        allocatedQuantity,
      ]),
    );

  assert.deepEqual(allocationMap(first), {
    "shelter-b": 2,
    "shelter-a": 3,
  });
  assert.deepEqual(allocationMap(first), allocationMap(second));
});

test("water-filling caps a small need and redistributes its share", () => {
  const shelters = [
    makeShelter({ id: "shelter-small", onHand: 99 }),
    makeShelter({ id: "shelter-large" }),
  ];
  const plan = allocateStock(shelters, 5, {
    weights: {
      coverageDeficit: 0,
      coldExposure: 1,
      vulnerablePopulationShare: 0,
      daysSinceLastDelivery: 0,
    },
  });
  const allocations = Object.fromEntries(
    plan.explanations.map(({ shelterId, allocatedQuantity }) => [
      shelterId,
      allocatedQuantity,
    ]),
  );

  assert.deepEqual(allocations, {
    "shelter-small": 1,
    "shelter-large": 4,
  });
});

test("higher urgency receives a larger weighted share", () => {
  const plan = allocateStock(
    [
      makeShelter({
        id: "shelter-low",
        coldExposure: 0,
      }),
      makeShelter({
        id: "shelter-high",
        coldExposure: 100,
      }),
    ],
    50,
    {
      weights: {
        coverageDeficit: 0,
        coldExposure: 1,
        vulnerablePopulationShare: 0,
        daysSinceLastDelivery: 0,
      },
    },
  );
  const allocations = Object.fromEntries(
    plan.explanations.map(({ shelterId, allocatedQuantity }) => [
      shelterId,
      allocatedQuantity,
    ]),
  );

  assert.ok(allocations["shelter-high"] > allocations["shelter-low"]);
  assert.equal(plan.allocatedQuantity, 50);
});

test("allocation never exceeds stock or unmet need and reports unused stock", () => {
  const plan = allocateStock(
    [
      makeShelter({ id: "shelter-a", headcount: 2, vulnerablePeople: 0 }),
      makeShelter({ id: "shelter-b", headcount: 3, vulnerablePeople: 0 }),
    ],
    20,
  );

  assert.equal(plan.allocatedQuantity, 5);
  assert.equal(plan.unallocatedStock, 15);
  assert.deepEqual(
    plan.explanations.map((item) => item.allocatedQuantity),
    [2, 3],
  );
  assert.ok(
    plan.explanations.every(
      (item) => item.allocatedQuantity <= item.unmetNeed,
    ),
  );
});

test("zero stock still explains every shelter and resulting coverage", () => {
  const plan = allocateStock(
    [makeShelter({ onHand: 3, inTransit: 1 })],
    0,
  );
  const [explanation] = plan.explanations;

  assert.equal(plan.allocatedQuantity, 0);
  assert.equal(explanation.allocatedQuantity, 0);
  assert.equal(explanation.resultingCoverage, 4);
  assert.equal(explanation.components.coverageDeficit, 96);
});

test("empty demand is fully covered and input errors are rejected", () => {
  const emptyDemand = makeShelter({
    headcount: 0,
    targetPerPerson: 1,
    vulnerablePeople: 0,
  });
  assert.equal(scoreUrgency(emptyDemand).components.vulnerablePopulationShare, 0);
  assert.equal(allocateStock([emptyDemand], 3).explanations[0].resultingCoverage, 100);
  assert.throws(
    () => calculateDemandGap(makeShelter({ headcount: -1 })),
    RangeError,
  );
  assert.throws(
    () => scoreUrgency(makeShelter(), { daysToMaxUrgency: 0 }),
    RangeError,
  );
  assert.throws(
    () =>
      scoreUrgency(makeShelter(), {
        weights: {
          coverageDeficit: 0,
          coldExposure: 0,
          vulnerablePopulationShare: 0,
          daysSinceLastDelivery: 0,
        },
      }),
    RangeError,
  );
  assert.throws(
    () => allocateStock([makeShelter(), makeShelter()], 1),
    RangeError,
  );
});

test("demo allocation uses labeled, deterministic synthetic fixtures", () => {
  assert.match(DEMO_DATA_LABEL, /DEMO DATA/);
  assert.deepEqual(
    allocateStock(DEMO_SHELTERS, DEMO_AVAILABLE_STOCK),
    allocateStock(DEMO_SHELTERS, DEMO_AVAILABLE_STOCK),
  );
});
