import {
  allocateStock,
  calculateDemandGap,
  simulateColdExposure,
  scoreUrgency,
  type AllocationPlan,
  type Shelter,
} from "@blanket-run/engine";
import type { ShelterRecord, StockRecord } from "./api";

export interface NeedSummary {
  readonly itemType: string;
  readonly onHand: number;
  readonly inTransit: number;
  readonly unmetNeed: number;
  readonly coverage: number;
  readonly urgency: number;
}

export interface ShelterSummary {
  readonly needs: readonly NeedSummary[];
  readonly currentStock: readonly {
    readonly itemType: string;
    readonly onHand: number;
    readonly inTransit: number;
  }[];
  readonly totalUnmetNeed: number;
  readonly lowestCoverage?: NeedSummary;
  readonly highestUrgency?: NeedSummary;
}

export interface InventorySummary {
  readonly itemType: string;
  readonly available: number;
  readonly unmetNeed: number;
  readonly demoData: boolean;
}

export interface ColdNightComparison {
  readonly shelter: ShelterRecord;
  readonly baseline: AllocationPlan["explanations"][number];
  readonly scenario: AllocationPlan["explanations"][number];
  readonly baselineColdExposure: number;
  readonly scenarioColdExposure: number;
}

export interface ColdNightScenario {
  readonly baseline: AllocationPlan;
  readonly scenario: AllocationPlan;
  readonly baselineMinimumCelsius: number;
  readonly scenarioMinimumCelsius: number;
  readonly comparisons: readonly ColdNightComparison[];
}

export function calculateColdNightScenario(
  shelters: readonly ShelterRecord[],
  stock: StockRecord,
  baselineMinimumCelsius: number,
  scenarioMinimumCelsius: number,
): ColdNightScenario {
  const matchingShelters = shelters.flatMap((shelter) => {
    if (shelter.hubId !== stock.hubId) {
      return [];
    }
    const need = shelter.needs.find((candidate) => candidate.itemType === stock.itemType);
    if (!need) {
      return [];
    }
    const inventory = shelter.inventory.find(
      (candidate) => candidate.itemType === stock.itemType,
    );
    const engineInput: Shelter = {
      id: shelter.id,
      headcount: shelter.headcount,
      targetPerPerson: need.targetPerPerson,
      onHand: inventory?.onHand ?? 0,
      inTransit: inventory?.inTransit ?? 0,
      coldExposure: shelter.coldExposure,
      vulnerablePeople: shelter.vulnerablePeople,
      daysSinceLastDelivery: shelter.daysSinceLastDelivery,
    };
    const scenarioColdExposure = simulateColdExposure(
      shelter.coldExposure,
      baselineMinimumCelsius,
      scenarioMinimumCelsius,
    );

    return [{ shelter, engineInput, scenarioColdExposure }];
  });

  const baseline = allocateStock(
    matchingShelters.map(({ engineInput }) => engineInput),
    stock.availableQuantity,
  );
  const scenario = allocateStock(
    matchingShelters.map(({ engineInput, scenarioColdExposure }) => ({
      ...engineInput,
      coldExposure: scenarioColdExposure,
    })),
    stock.availableQuantity,
  );
  const baselineById = new Map(
    baseline.explanations.map((explanation) => [
      explanation.shelterId,
      explanation,
    ]),
  );
  const scenarioById = new Map(
    scenario.explanations.map((explanation) => [
      explanation.shelterId,
      explanation,
    ]),
  );

  return {
    baseline,
    scenario,
    baselineMinimumCelsius,
    scenarioMinimumCelsius,
    comparisons: matchingShelters.flatMap(
      ({ shelter, engineInput, scenarioColdExposure }) => {
        const baselineExplanation = baselineById.get(shelter.id);
        const scenarioExplanation = scenarioById.get(shelter.id);
        if (!baselineExplanation || !scenarioExplanation) {
          return [];
        }
        return [
          {
            shelter,
            baseline: baselineExplanation,
            scenario: scenarioExplanation,
            baselineColdExposure: engineInput.coldExposure,
            scenarioColdExposure,
          },
        ];
      },
    ),
  };
}

export function summarizeShelter(shelter: ShelterRecord): ShelterSummary {
  const needs = shelter.needs.map((need): NeedSummary => {
    const inventory = shelter.inventory.find(
      (item) => item.itemType === need.itemType,
    );
    const onHand = inventory?.onHand ?? 0;
    const inTransit = inventory?.inTransit ?? 0;
    const engineInput: Shelter = {
      id: shelter.id,
      headcount: shelter.headcount,
      targetPerPerson: need.targetPerPerson,
      onHand,
      inTransit,
      coldExposure: shelter.coldExposure,
      vulnerablePeople: shelter.vulnerablePeople,
      daysSinceLastDelivery: shelter.daysSinceLastDelivery,
    };
    const unmetNeed = calculateDemandGap(engineInput);
    const totalAvailable = onHand + inTransit;
    const coverage =
      unmetNeed === 0
        ? 100
        : Math.round((totalAvailable / (totalAvailable + unmetNeed)) * 100);

    return {
      itemType: need.itemType,
      onHand,
      inTransit,
      unmetNeed,
      coverage,
      urgency: scoreUrgency(engineInput).score,
    };
  });
  const currentStock = shelter.inventory.map((item) => ({
    itemType: item.itemType,
    onHand: item.onHand,
    inTransit: item.inTransit,
  }));

  return {
    needs,
    currentStock,
    totalUnmetNeed: needs.reduce((total, need) => total + need.unmetNeed, 0),
    lowestCoverage: needs.reduce<NeedSummary | undefined>(
      (lowest, need) =>
        !lowest || need.coverage < lowest.coverage ? need : lowest,
      undefined,
    ),
    highestUrgency: needs.reduce<NeedSummary | undefined>(
      (highest, need) =>
        !highest || need.urgency > highest.urgency ? need : highest,
      undefined,
    ),
  };
}

export function summarizeInventory(
  shelters: readonly ShelterRecord[],
  stock: readonly StockRecord[],
): InventorySummary[] {
  const itemTypes = new Set([
    ...stock.map((record) => record.itemType),
    ...shelters.flatMap((shelter) =>
      shelter.needs.map((need) => need.itemType),
    ),
  ]);

  return [...itemTypes].sort().map((itemType) => {
    const matchingStock = stock.filter((record) => record.itemType === itemType);
    const unmetNeed = shelters.reduce((total, shelter) => {
      const need = shelter.needs.find((item) => item.itemType === itemType);
      if (!need) {
        return total;
      }
      const inventory = shelter.inventory.find(
        (item) => item.itemType === itemType,
      );
      return (
        total +
        calculateDemandGap({
          headcount: shelter.headcount,
          targetPerPerson: need.targetPerPerson,
          onHand: inventory?.onHand ?? 0,
          inTransit: inventory?.inTransit ?? 0,
        })
      );
    }, 0);

    return {
      itemType,
      available: matchingStock.reduce(
        (total, record) => total + record.availableQuantity,
        0,
      ),
      unmetNeed,
      demoData:
        matchingStock.some((record) => record.demoData) ||
        shelters.some(
          (shelter) =>
            shelter.demoData &&
            shelter.needs.some((need) => need.itemType === itemType),
        ),
    };
  });
}
