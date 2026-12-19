import { DynamoDBClient } from "@aws-sdk/client-dynamodb";
import {
  DynamoDBDocumentClient,
  PutCommand,
} from "@aws-sdk/lib-dynamodb";
import { buildDemoRecords } from "../seed/demo-records";
import {
  DemoSeedFailure,
  getDemoSeedTableName,
  seedDemoRecords,
  type DemoSeedWriter,
} from "../seed/seed-demo-records";

async function seedDemoData(): Promise<void> {
  const tableName = getDemoSeedTableName(
    process.env.TABLE_NAME,
    process.env.SEED_ENVIRONMENT,
  );

  const client = DynamoDBDocumentClient.from(new DynamoDBClient({}));
  const writer: DemoSeedWriter = {
    async putIfAbsent(item) {
      try {
        await client.send(
          new PutCommand({
            TableName: tableName,
            Item: item,
            ConditionExpression:
              "attribute_not_exists(PK) AND attribute_not_exists(SK)",
          }),
        );
        return true;
      } catch (error) {
        if (
          error instanceof Error &&
          error.name === "ConditionalCheckFailedException"
        ) {
          return false;
        }
        throw error;
      }
    },
  };

  const result = await seedDemoRecords(buildDemoRecords(), writer);
  for (const record of result.skippedRecords) {
    console.log(
      `Skipped existing demo record PK=${record.PK}, SK=${record.SK}`,
    );
  }
  console.log(
    `Demo seed complete: inserted ${result.insertedCount}; skipped ${result.skippedRecords.length} existing records.`,
  );
}

void seedDemoData().catch((error: unknown) => {
  if (error instanceof DemoSeedFailure) {
    for (const record of error.skippedRecords) {
      console.error(
        `Skipped existing demo record PK=${record.PK}, SK=${record.SK}`,
      );
    }
    console.error("Demo seed partially failed", error);
  } else {
    console.error("Demo data seeding failed", error);
  }
  process.exitCode = 1;
});
