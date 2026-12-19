import type { ClaimRepository } from "../../src/repository/contracts";
import { RepositoryConflictError, RepositoryNotFoundError } from "../../src/errors";
import type { DeliveryRun } from "../../src/models";

export class InMemoryClaimRepository implements ClaimRepository {
  private readonly runs = new Map<string, DeliveryRun>();
  private readonly volunteers = new Set<string>();
  private readonly activeRuns = new Map<string, string>();

  constructor(runIds: readonly string[], volunteerIds: readonly string[]) {
    for (const id of runIds) {
      this.runs.set(id, {
        id,
        planId: "demo-plan-local-test",
        shelterId: "demo-shelter-local-test",
        hubId: "demo-hub-local-test",
        itemType: "blanket",
        quantity: 1,
        status: "OPEN",
        createdAt: "2026-01-01T00:00:00.000Z",
        demoData: true,
        demoLabel: "LOCAL TEST ADAPTER: synthetic fixtures only.",
      });
    }
    for (const id of volunteerIds) {
      this.volunteers.add(id);
    }
  }

  async claimRun(runId: string, volunteerId: string): Promise<DeliveryRun> {
    const run = this.runs.get(runId);
    if (!run) {
      throw new RepositoryNotFoundError("Delivery run was not found");
    }
    if (
      !this.volunteers.has(volunteerId) ||
      run.status !== "OPEN" ||
      this.activeRuns.has(volunteerId)
    ) {
      throw new RepositoryConflictError("Run or volunteer is already assigned");
    }

    const claimedRun: DeliveryRun = {
      ...run,
      status: "CLAIMED",
      claimedBy: volunteerId,
    };
    this.runs.set(runId, claimedRun);
    this.activeRuns.set(volunteerId, runId);
    return claimedRun;
  }

  async releaseRun(runId: string, volunteerId: string): Promise<DeliveryRun> {
    const run = this.runs.get(runId);
    if (
      !run ||
      run.status !== "CLAIMED" ||
      run.claimedBy !== volunteerId ||
      this.activeRuns.get(volunteerId) !== runId
    ) {
      throw new RepositoryConflictError("Volunteer does not hold this run");
    }

    const { claimedBy: _claimedBy, ...releasedRun } = run;
    const openedRun = { ...releasedRun, status: "OPEN" as const };
    this.runs.set(runId, openedRun);
    this.activeRuns.delete(volunteerId);
    return openedRun;
  }

  getActiveAssignments(): ReadonlyMap<string, string> {
    return new Map(this.activeRuns);
  }

  getRun(runId: string): DeliveryRun | undefined {
    return this.runs.get(runId);
  }
}
