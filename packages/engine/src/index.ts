export interface Shelter {
  readonly id: string;
  readonly headcount: number;
  readonly targetPerPerson: number;
  readonly onHand: number;
  readonly inTransit: number;
  readonly coldExposure: number;
  readonly vulnerablePeople: number;
  readonly daysSinceLastDelivery: number;
}

export type DemandGapInput = Pick<
  Shelter,
  "headcount" | "targetPerPerson" | "onHand" | "inTransit"
>;

export interface UrgencyWeights {
  readonly coverageDeficit: number;
  readonly coldExposure: number;
  readonly vulnerablePopulationShare: number;
  readonly daysSinceLastDelivery: number;
}

export interface UrgencyComponents {
  readonly coverageDeficit: number;
  readonly coldExposure: number;
  readonly vulnerablePopulationShare: number;
  readonly daysSinceLastDelivery: number;
}

export interface UrgencyScoringOptions {
  readonly weights?: Partial<UrgencyWeights>;
  readonly daysToMaxUrgency?: number;
}

export interface UrgencyAssessment {
  readonly score: number;
  readonly components: UrgencyComponents;
  readonly weights: UrgencyWeights;
}

export interface AllocationExplanation extends UrgencyAssessment {
  readonly shelterId: string;
  readonly targetDemand: number;
  readonly unmetNeed: number;
  readonly allocatedQuantity: number;
  readonly resultingCoverage: number;
}

export interface AllocationPlan {
  readonly availableStock: number;
  readonly allocatedQuantity: number;
  readonly unallocatedStock: number;
  readonly explanations: readonly AllocationExplanation[];
}

export {
  DEMO_AVAILABLE_STOCK,
  DEMO_DATA_LABEL,
  DEMO_SHELTERS,
} from "./demo-data";

export const DEFAULT_URGENCY_WEIGHTS: UrgencyWeights = Object.freeze({
  coverageDeficit: 35,
  coldExposure: 30,
  vulnerablePopulationShare: 20,
  daysSinceLastDelivery: 15,
});

export const DEFAULT_DAYS_TO_MAX_URGENCY = 30;
export const DEFAULT_COLD_EXPOSURE_PER_CELSIUS = 2;

export function simulateColdExposure(
  coldExposure: number,
  baselineMinimumCelsius: number,
  scenarioMinimumCelsius: number,
): number {
  const exposure = assertPercentage(coldExposure, "coldExposure");
  if (
    !Number.isFinite(baselineMinimumCelsius) ||
    !Number.isFinite(scenarioMinimumCelsius)
  ) {
    throw new RangeError("minimum temperatures must be finite numbers");
  }

  const temperatureDrop = baselineMinimumCelsius - scenarioMinimumCelsius;
  return roundToTwo(
    Math.min(
      100,
      Math.max(
        0,
        exposure + temperatureDrop * DEFAULT_COLD_EXPOSURE_PER_CELSIUS,
      ),
    ),
  );
}

export function calculateDemandGap(shelter: DemandGapInput): number {
  const targetDemand = getTargetDemand(shelter);
  const onHand = assertSafeNonNegativeInteger(shelter.onHand, "onHand");
  const inTransit = assertSafeNonNegativeInteger(
    shelter.inTransit,
    "inTransit",
  );
  assertSafeInteger(onHand + inTransit, "total available inventory");

  return Math.max(0, targetDemand - onHand - inTransit);
}

export function scoreUrgency(
  shelter: Shelter,
  options: UrgencyScoringOptions = {},
): UrgencyAssessment {
  const targetDemand = getTargetDemand(shelter);
  const unmetNeed = calculateDemandGap(shelter);
  const headcount = assertSafeNonNegativeInteger(
    shelter.headcount,
    "headcount",
  );
  const coldExposure = assertPercentage(shelter.coldExposure, "coldExposure");
  const vulnerablePeople = assertSafeNonNegativeInteger(
    shelter.vulnerablePeople,
    "vulnerablePeople",
  );
  if (vulnerablePeople > headcount) {
    throw new RangeError("vulnerablePeople cannot exceed headcount");
  }
  const daysSinceLastDelivery = assertSafeNonNegativeInteger(
    shelter.daysSinceLastDelivery,
    "daysSinceLastDelivery",
  );
  const daysToMaxUrgency =
    options.daysToMaxUrgency ?? DEFAULT_DAYS_TO_MAX_URGENCY;
  assertFinitePositive(daysToMaxUrgency, "daysToMaxUrgency");

  const components: UrgencyComponents = {
    coverageDeficit:
      targetDemand === 0 ? 0 : roundToTwo((unmetNeed / targetDemand) * 100),
    coldExposure,
    vulnerablePopulationShare:
      headcount === 0
        ? 0
        : roundToTwo((vulnerablePeople / headcount) * 100),
    daysSinceLastDelivery: roundToTwo(
      Math.min(100, (daysSinceLastDelivery / daysToMaxUrgency) * 100),
    ),
  };
  const weights = normalizeWeights(options.weights);
  const score = roundToTwo(
    components.coverageDeficit * (weights.coverageDeficit / 100) +
      components.coldExposure * (weights.coldExposure / 100) +
      components.vulnerablePopulationShare *
        (weights.vulnerablePopulationShare / 100) +
      components.daysSinceLastDelivery *
        (weights.daysSinceLastDelivery / 100),
  );

  return { score, components, weights };
}

export function allocateStock(
  shelters: readonly Shelter[],
  availableStock: number,
  options: UrgencyScoringOptions = {},
): AllocationPlan {
  assertSafeNonNegativeInteger(availableStock, "availableStock");

  const ids = new Set<string>();
  const prepared = shelters.map((shelter) => {
    if (shelter.id.trim().length === 0) {
      throw new RangeError("shelter id must not be empty");
    }
    if (ids.has(shelter.id)) {
      throw new RangeError(`duplicate shelter id: ${shelter.id}`);
    }
    ids.add(shelter.id);

    return {
      shelter,
      targetDemand: getTargetDemand(shelter),
      unmetNeed: calculateDemandGap(shelter),
      urgency: scoreUrgency(shelter, options),
    };
  });

  let totalNeed = 0;
  for (const item of prepared) {
    totalNeed = assertSafeInteger(totalNeed + item.unmetNeed, "total unmet need");
  }

  const allocations = new Map<string, number>();
  for (const item of prepared) {
    allocations.set(item.shelter.id, 0);
  }

  let remaining = Math.min(availableStock, totalNeed);
  let active = prepared
    .filter((item) => item.unmetNeed > 0)
    .sort((left, right) => compareIds(left.shelter.id, right.shelter.id));

  while (remaining > 0 && active.length > 0) {
    const totalWeight = active.reduce(
      (sum, item) => sum + Math.max(item.urgency.score, 1),
      0,
    );
    const quotas = active.map(
      (item) => (remaining * Math.max(item.urgency.score, 1)) / totalWeight,
    );
    const capped = active.filter(
      (item, index) => quotas[index] >= item.unmetNeed,
    );

    if (capped.length > 0) {
      const cappedIds = new Set(capped.map((item) => item.shelter.id));
      let distributed = 0;
      for (const item of capped) {
        allocations.set(item.shelter.id, item.unmetNeed);
        distributed += item.unmetNeed;
      }
      remaining -= distributed;
      active = active.filter((item) => !cappedIds.has(item.shelter.id));
      continue;
    }

    let distributed = 0;
    const fractionalShares = active.map((item, index) => {
      const wholeShare = Math.floor(quotas[index]);
      allocations.set(item.shelter.id, wholeShare);
      distributed += wholeShare;
      return {
        id: item.shelter.id,
        fraction: quotas[index] - wholeShare,
      };
    });
    remaining -= distributed;

    fractionalShares.sort(
      (left, right) =>
        right.fraction - left.fraction || compareIds(left.id, right.id),
    );
    for (const share of fractionalShares) {
      if (remaining === 0) {
        break;
      }
      const item = active.find((candidate) => candidate.shelter.id === share.id);
      if (!item) {
        continue;
      }

      const allocated = allocations.get(share.id) ?? 0;
      if (allocated < item.unmetNeed) {
        allocations.set(share.id, allocated + 1);
        remaining -= 1;
      }
    }

    if (remaining > 0) {
      throw new Error("Unable to distribute remaining stock");
    }
  }

  const explanations = prepared.map((item): AllocationExplanation => {
    const allocatedQuantity = allocations.get(item.shelter.id) ?? 0;
    const inventoryAfterAllocation =
      item.shelter.onHand + item.shelter.inTransit + allocatedQuantity;

    return {
      shelterId: item.shelter.id,
      targetDemand: item.targetDemand,
      unmetNeed: item.unmetNeed,
      allocatedQuantity,
      resultingCoverage:
        item.targetDemand === 0
          ? 100
          : roundToTwo(
              Math.min(
                100,
                (inventoryAfterAllocation / item.targetDemand) * 100,
              ),
            ),
      ...item.urgency,
    };
  });
  const allocatedQuantity = explanations.reduce(
    (sum, item) => sum + item.allocatedQuantity,
    0,
  );

  return {
    availableStock,
    allocatedQuantity,
    unallocatedStock: availableStock - allocatedQuantity,
    explanations,
  };
}

function getTargetDemand(shelter: DemandGapInput): number {
  const headcount = assertSafeNonNegativeInteger(
    shelter.headcount,
    "headcount",
  );
  const targetPerPerson = assertFiniteNonNegative(
    shelter.targetPerPerson,
    "targetPerPerson",
  );
  const targetDemand = Math.ceil(headcount * targetPerPerson);
  return assertSafeInteger(targetDemand, "target demand");
}

function normalizeWeights(
  overrides: Partial<UrgencyWeights> = {},
): UrgencyWeights {
  const weights = {
    coverageDeficit:
      overrides.coverageDeficit ?? DEFAULT_URGENCY_WEIGHTS.coverageDeficit,
    coldExposure:
      overrides.coldExposure ?? DEFAULT_URGENCY_WEIGHTS.coldExposure,
    vulnerablePopulationShare:
      overrides.vulnerablePopulationShare ??
      DEFAULT_URGENCY_WEIGHTS.vulnerablePopulationShare,
    daysSinceLastDelivery:
      overrides.daysSinceLastDelivery ??
      DEFAULT_URGENCY_WEIGHTS.daysSinceLastDelivery,
  };
  for (const [name, value] of Object.entries(weights)) {
    assertFiniteNonNegative(value, `weight ${name}`);
  }
  const total = Object.values(weights).reduce((sum, value) => sum + value, 0);
  if (!Number.isFinite(total) || total === 0) {
    throw new RangeError("urgency weights must have a finite positive total");
  }

  return {
    coverageDeficit: (weights.coverageDeficit / total) * 100,
    coldExposure: (weights.coldExposure / total) * 100,
    vulnerablePopulationShare:
      (weights.vulnerablePopulationShare / total) * 100,
    daysSinceLastDelivery:
      (weights.daysSinceLastDelivery / total) * 100,
  };
}

function assertPercentage(value: number, name: string): number {
  const valid = assertFiniteNonNegative(value, name);
  if (valid > 100) {
    throw new RangeError(`${name} must be between 0 and 100`);
  }
  return valid;
}

function assertFinitePositive(value: number, name: string): number {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a finite positive number`);
  }
  return value;
}

function assertFiniteNonNegative(value: number, name: string): number {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be a finite non-negative number`);
  }
  return value;
}

function assertSafeNonNegativeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new RangeError(`${name} must be a non-negative safe integer`);
  }
  return value;
}

function assertSafeInteger(value: number, name: string): number {
  if (!Number.isSafeInteger(value)) {
    throw new RangeError(`${name} must be a safe integer`);
  }
  return value;
}

function roundToTwo(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

function compareIds(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
