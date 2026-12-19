import assert from "node:assert/strict";
import { test } from "node:test";
import { createServer } from "vite";

test("local demo supports planning, publishing, and volunteer run actions", async () => {
  const vite = await createServer({
    mode: "demo",
    optimizeDeps: { noDiscovery: true, include: [] },
    server: { middlewareMode: true },
    appType: "custom",
  });

  try {
    const api = await vite.ssrLoadModule("/src/api.ts");
    const shelters = await api.getShelters();
    const [initialStock] = await api.getStock();
    const preview = await api.previewPlan({
      hubId: initialStock.hubId,
      itemType: initialStock.itemType,
    });

    assert.equal(shelters.length, 5);
    assert.ok(shelters.every((shelter) => shelter.demoData));
    assert.equal(preview.demoData, true);
    assert.ok(preview.allocatedQuantity > 0);

    const published = await api.publishPlan(
      { hubId: preview.hubId, itemType: preview.itemType },
      "demo-test-key",
    );
    const retried = await api.publishPlan(
      { hubId: preview.hubId, itemType: preview.itemType },
      "demo-test-key",
    );
    const [updatedStock] = await api.getStock();
    const runs = await api.getRuns();

    assert.equal(retried.id, published.id);
    assert.equal(
      updatedStock.availableQuantity,
      initialStock.availableQuantity - published.allocatedQuantity,
    );
    assert.ok(runs.length > 0);

    const claimed = await api.claimRun(runs[0].id);
    assert.equal(claimed.status, "CLAIMED");
    await assert.rejects(
      api.claimRun(runs[1]?.id ?? runs[0].id),
      (error) => error.statusCode === 409,
    );
    const released = await api.releaseRun(claimed.id);
    assert.equal(released.status, "OPEN");
  } finally {
    await vite.close();
  }
});
