import type { SeedItem } from "./demo-records";

export interface DemoSeedWriter {
  putIfAbsent(item: SeedItem): Promise<boolean>;
}

export interface SeedRecordKey {
  readonly PK: string;
  readonly SK: string;
}

export interface DemoSeedResult {
  readonly insertedCount: number;
  readonly skippedRecords: readonly SeedRecordKey[];
}

export class DemoSeedFailure extends Error {
  constructor(
    readonly failedRecord: SeedRecordKey,
    readonly failedRecordIndex: number,
    readonly totalRecords: number,
    readonly insertedCount: number,
    readonly skippedRecords: readonly SeedRecordKey[],
    cause: unknown,
  ) {
    super(
      `Failed to seed demo record ${failedRecordIndex}/${totalRecords} ` +
        `(PK=${failedRecord.PK}, SK=${failedRecord.SK}); ` +
        `${insertedCount} inserted and ${skippedRecords.length} skipped. ` +
        "Resolve the error and rerun; already-written records will be skipped.",
      { cause },
    );
    this.name = "DemoSeedFailure";
  }
}

export function getDemoSeedTableName(
  tableName: string | undefined,
  seedEnvironment: string | undefined,
): string {
  if (seedEnvironment !== "demo") {
    throw new Error("Set SEED_ENVIRONMENT=demo to explicitly enable demo seeding");
  }
  if (!tableName) {
    throw new Error("Set TABLE_NAME to the isolated development demo table");
  }
  if (
    !/^blanket-run-(?:dev|demo)(?:[-_]|$)/i.test(tableName) ||
    /(?:^|[-_])prod(?:uction)?(?:[-_]|$)/i.test(tableName)
  ) {
    throw new Error(
      "Refusing to seed: TABLE_NAME must clearly identify a development/demo table and must not identify production",
    );
  }
  return tableName;
}

export async function seedDemoRecords(
  records: readonly SeedItem[],
  writer: DemoSeedWriter,
): Promise<DemoSeedResult> {
  let insertedCount = 0;
  const skippedRecords: SeedRecordKey[] = [];

  for (const [index, item] of records.entries()) {
    try {
      if (await writer.putIfAbsent(item)) {
        insertedCount += 1;
      } else {
        skippedRecords.push({ PK: item.PK, SK: item.SK });
      }
    } catch (cause) {
      throw new DemoSeedFailure(
        { PK: item.PK, SK: item.SK },
        index + 1,
        records.length,
        insertedCount,
        skippedRecords,
        cause,
      );
    }
  }

  return { insertedCount, skippedRecords };
}
