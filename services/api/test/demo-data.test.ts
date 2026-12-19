import * as assert from "node:assert/strict";
import { test } from "node:test";
import {
  buildDemoRecords,
  DEMO_DATA_LABEL,
  type SeedItem,
} from "../src/seed/demo-records";
import {
  DemoSeedFailure,
  getDemoSeedTableName,
  seedDemoRecords,
  type DemoSeedWriter,
} from "../src/seed/seed-demo-records";

test("demo seed is deterministic, complete, and labeled on every record", () => {
  const records = buildDemoRecords();
  const entityCount = (entityType: string) =>
    records.filter((record) => record.entityType === entityType).length;

  assert.deepEqual(records, buildDemoRecords());
  assert.equal(entityCount("ORGANIZATION"), 1);
  assert.equal(entityCount("HUB"), 1);
  assert.equal(entityCount("SHELTER"), 5);
  assert.equal(entityCount("SHELTER_NEED"), 5);
  assert.equal(entityCount("SHELTER_INVENTORY"), 5);
  assert.equal(entityCount("STOCK"), 1);
  assert.equal(entityCount("VOLUNTEER"), 3);
  assert.ok(
    records.every(
      (record) =>
        record.demoData === true && record.demoLabel === DEMO_DATA_LABEL,
    ),
  );
  assert.ok(
    records.every(
      (record) =>
        typeof record.id !== "string" || record.id.startsWith("demo-"),
    ),
  );
});

test("demo seeding inserts all records the first time", async () => {
  const records = buildDemoRecords();
  const writer = new InMemoryDemoSeedWriter();

  const result = await seedDemoRecords(records, writer);

  assert.equal(result.insertedCount, records.length);
  assert.deepEqual(result.skippedRecords, []);
  assert.equal(writer.records.size, records.length);
});

test("repeated demo seeding skips every previously inserted record", async () => {
  const records = buildDemoRecords();
  const writer = new InMemoryDemoSeedWriter();

  await seedDemoRecords(records, writer);
  const result = await seedDemoRecords(records, writer);

  assert.equal(result.insertedCount, 0);
  assert.deepEqual(
    result.skippedRecords,
    records.map(({ PK, SK }) => ({ PK, SK })),
  );
  assert.equal(writer.records.size, records.length);
});

test("existing records are skipped without changing their values", async () => {
  const records = buildDemoRecords();
  const existing = { ...records[0], name: "Existing value" };
  const writer = new InMemoryDemoSeedWriter([existing]);

  const result = await seedDemoRecords(records, writer);

  assert.equal(result.insertedCount, records.length - 1);
  assert.deepEqual(result.skippedRecords, [
    { PK: existing.PK, SK: existing.SK },
  ]);
  assert.equal(
    writer.records.get(`${existing.PK}|${existing.SK}`)?.name,
    "Existing value",
  );
});

test("partial failures report progress and allow a safe rerun", async () => {
  const records = buildDemoRecords();
  const writer = new InMemoryDemoSeedWriter();
  writer.failAtKey = `${records[3].PK}|${records[3].SK}`;

  await assert.rejects(
    seedDemoRecords(records, writer),
    (error: unknown) => {
      assert.ok(error instanceof DemoSeedFailure);
      assert.equal(error.insertedCount, 3);
      assert.equal(error.failedRecordIndex, 4);
      assert.deepEqual(error.failedRecord, {
        PK: records[3].PK,
        SK: records[3].SK,
      });
      return true;
    },
  );
  assert.equal(writer.records.size, 3);

  writer.failAtKey = undefined;
  const result = await seedDemoRecords(records, writer);

  assert.equal(result.insertedCount, records.length - 3);
  assert.equal(result.skippedRecords.length, 3);
  assert.equal(writer.records.size, records.length);
});

test("demo seeding requires an explicit demo environment and a non-production table name", () => {
  assert.equal(
    getDemoSeedTableName("blanket-run-dev-BlanketRunTable-123", "demo"),
    "blanket-run-dev-BlanketRunTable-123",
  );
  assert.throws(() =>
    getDemoSeedTableName("blanket-run-dev-table", undefined),
  );
  assert.throws(() => getDemoSeedTableName("blanket-run-prod-table", "demo"));
  assert.throws(() => getDemoSeedTableName("blanket-run-table", "demo"));
});

class InMemoryDemoSeedWriter implements DemoSeedWriter {
  readonly records = new Map<string, Record<string, unknown>>();
  failAtKey: string | undefined;

  constructor(existing: readonly Record<string, unknown>[] = []) {
    for (const record of existing) {
      this.records.set(`${record.PK}|${record.SK}`, record);
    }
  }

  async putIfAbsent(item: SeedItem): Promise<boolean> {
    const recordKey = `${item.PK}|${item.SK}`;
    if (recordKey === this.failAtKey) {
      throw new Error("Simulated storage failure");
    }
    if (this.records.has(recordKey)) {
      return false;
    }
    this.records.set(recordKey, { ...item });
    return true;
  }
}
