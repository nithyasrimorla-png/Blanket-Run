import * as assert from "node:assert/strict";
import { test } from "node:test";
import { RepositoryConflictError } from "../src/errors";
import { InMemoryClaimRepository } from "./support/in-memory-claim-repository";

test("LOCAL IN-MEMORY ADAPTER: exactly one of 100 concurrent claims wins", async () => {
  const volunteers = Array.from({ length: 100 }, (_, index) =>
    `demo-volunteer-${String(index + 1).padStart(3, "0")}`,
  );
  const repository = new InMemoryClaimRepository(["demo-run-1"], volunteers);
  const results = await Promise.allSettled(
    volunteers.map((volunteerId) =>
      repository.claimRun("demo-run-1", volunteerId),
    ),
  );
  const successes = results.filter((result) => result.status === "fulfilled");
  const failures = results.filter((result) => result.status === "rejected");
  const activeAssignments = repository.getActiveAssignments();

  assert.equal(successes.length, 1);
  assert.equal(failures.length, 99);
  assert.ok(
    failures.every(
      (result) =>
        result.status === "rejected" &&
        result.reason instanceof RepositoryConflictError,
    ),
  );
  assert.equal(activeAssignments.size, 1);
  assert.equal(new Set(activeAssignments.values()).size, 1);
  assert.equal(repository.getRun("demo-run-1")?.status, "CLAIMED");
});

test("LOCAL IN-MEMORY ADAPTER: a volunteer cannot hold two active runs", async () => {
  const repository = new InMemoryClaimRepository(
    ["demo-run-1", "demo-run-2"],
    ["demo-volunteer-1"],
  );
  const results = await Promise.allSettled([
    repository.claimRun("demo-run-1", "demo-volunteer-1"),
    repository.claimRun("demo-run-2", "demo-volunteer-1"),
  ]);

  assert.equal(
    results.filter((result) => result.status === "fulfilled").length,
    1,
  );
  assert.equal(
    results.filter((result) => result.status === "rejected").length,
    1,
  );
  assert.equal(repository.getActiveAssignments().size, 1);
});

test("LOCAL IN-MEMORY ADAPTER: release clears the lock for a later claim", async () => {
  const repository = new InMemoryClaimRepository(
    ["demo-run-1"],
    ["demo-volunteer-1", "demo-volunteer-2"],
  );
  await repository.claimRun("demo-run-1", "demo-volunteer-1");

  await assert.rejects(
    repository.releaseRun("demo-run-1", "demo-volunteer-2"),
    RepositoryConflictError,
  );
  assert.equal(repository.getActiveAssignments().size, 1);

  const released = await repository.releaseRun(
    "demo-run-1",
    "demo-volunteer-1",
  );
  assert.equal(released.status, "OPEN");
  assert.equal(repository.getActiveAssignments().size, 0);
  assert.equal(
    (await repository.claimRun("demo-run-1", "demo-volunteer-2")).claimedBy,
    "demo-volunteer-2",
  );
});
