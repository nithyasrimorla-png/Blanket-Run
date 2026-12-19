import type { AllocationPlan } from "@blanket-run/engine";
import { ApiRequestError } from "./api-error";
import {
  claimDemoRun,
  getDemoRuns,
  getDemoShelters,
  getDemoStock,
  previewDemoPlan,
  publishDemoPlan,
  releaseDemoRun,
} from "./demo-api";

const apiBaseUrl = (import.meta.env.VITE_API_BASE_URL ?? "").replace(/\/+$/, "");
const isLocalDemo =
  import.meta.env.DEV && import.meta.env.VITE_DEMO_MODE === "true";
let tokenProvider: (() => Promise<string | undefined>) | undefined;
let unauthorizedHandler: (() => Promise<void>) | undefined;

export interface ShelterNeed {
  readonly itemType: string;
  readonly targetPerPerson: number;
}

export interface ShelterInventory {
  readonly itemType: string;
  readonly onHand: number;
  readonly inTransit: number;
}

export interface ShelterRecord {
  readonly id: string;
  readonly name: string;
  readonly organizationId: string;
  readonly hubId: string;
  readonly headcount: number;
  readonly coldExposure: number;
  readonly vulnerablePeople: number;
  readonly daysSinceLastDelivery: number;
  readonly needs: readonly ShelterNeed[];
  readonly inventory: readonly ShelterInventory[];
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface StockRecord {
  readonly hubId: string;
  readonly itemType: string;
  readonly availableQuantity: number;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface DeliveryRun {
  readonly id: string;
  readonly planId: string;
  readonly shelterId: string;
  readonly hubId: string;
  readonly itemType: string;
  readonly quantity: number;
  readonly status: "OPEN" | "CLAIMED";
  readonly claimedBy?: string;
  readonly createdAt: string;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface DeliveryRunRequest {
  readonly run: DeliveryRun;
}

export interface PlanRequest {
  readonly hubId: string;
  readonly itemType: string;
}

export interface PlanPreview extends AllocationPlan {
  readonly hubId: string;
  readonly itemType: string;
  readonly demoData: boolean;
  readonly demoLabel?: string;
}

export interface PublishedPlan extends PlanPreview {
  readonly id: string;
  readonly createdAt: string;
  readonly status: "PUBLISHED";
}

export { ApiRequestError } from "./api-error";

export async function getShelters(): Promise<ShelterRecord[]> {
  if (isLocalDemo) {
    return getDemoShelters();
  }
  const response = await requestJson<{ shelters: ShelterRecord[] }>("/shelters");
  return response.shelters;
}

export async function getStock(): Promise<StockRecord[]> {
  if (isLocalDemo) {
    return getDemoStock();
  }
  const response = await requestJson<{ stock: StockRecord[] }>("/stock");
  return response.stock;
}

export async function getRuns(): Promise<DeliveryRun[]> {
  if (isLocalDemo) {
    return getDemoRuns();
  }
  const response = await requestJson<{ runs: DeliveryRun[] }>("/runs");
  return response.runs;
}

export async function claimRun(runId: string): Promise<DeliveryRun> {
  if (isLocalDemo) {
    return claimDemoRun(runId);
  }
  const response = await requestJson<DeliveryRunRequest>(
    `/runs/${encodeURIComponent(runId)}/claim`,
    { method: "POST" },
  );
  return response.run;
}

export async function releaseRun(runId: string): Promise<DeliveryRun> {
  if (isLocalDemo) {
    return releaseDemoRun(runId);
  }
  const response = await requestJson<DeliveryRunRequest>(
    `/runs/${encodeURIComponent(runId)}/release`,
    { method: "POST" },
  );
  return response.run;
}

export async function previewPlan(
  request: PlanRequest,
): Promise<PlanPreview> {
  if (isLocalDemo) {
    return previewDemoPlan(request);
  }
  const response = await requestJson<{ preview: PlanPreview }>("/plans/preview", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(request),
  });
  return response.preview;
}

export async function publishPlan(
  request: PlanRequest,
  idempotencyKey: string,
): Promise<PublishedPlan> {
  if (isLocalDemo) {
    return publishDemoPlan(request, idempotencyKey);
  }
  const response = await requestJson<{ plan: PublishedPlan }>("/plans", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Idempotency-Key": idempotencyKey,
    },
    body: JSON.stringify(request),
  });
  return response.plan;
}

export function configureApiAuthentication(
  getToken: () => Promise<string | undefined>,
  onUnauthorized: () => Promise<void>,
): () => void {
  tokenProvider = getToken;
  unauthorizedHandler = onUnauthorized;
  return () => {
    if (tokenProvider === getToken) {
      tokenProvider = undefined;
      unauthorizedHandler = undefined;
    }
  };
}

async function requestJson<T>(
  path: string,
  init?: RequestInit,
): Promise<T> {
  let response: Response;
  const headers = new Headers(init?.headers);
  const token = await tokenProvider?.();
  if (token) {
    headers.set("Authorization", `Bearer ${token}`);
  }
  try {
    response = await fetch(`${apiBaseUrl}${path}`, { ...init, headers });
  } catch {
    throw new ApiRequestError(
      "Could not reach the Blanket Run API. Check the API URL and try again.",
    );
  }

  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    payload = undefined;
  }

  if (!response.ok) {
    if (response.status === 401) {
      await unauthorizedHandler?.();
      throw new ApiRequestError(
        "Your Cognito session is missing or expired. Sign in again to continue.",
        response.status,
      );
    }
    if (response.status === 403) {
      throw new ApiRequestError(
        "Your account is authenticated but is not authorized for this action.",
        response.status,
      );
    }
    throw new ApiRequestError(readErrorMessage(payload, response.status), response.status);
  }

  return payload as T;
}

function readErrorMessage(payload: unknown, statusCode: number): string {
  if (typeof payload !== "object" || payload === null) {
    return `The API request failed with HTTP ${statusCode}.`;
  }

  const apiError = (payload as { error?: unknown }).error;
  if (typeof apiError === "object" && apiError !== null) {
    const message = (apiError as { message?: unknown }).message;
    if (typeof message === "string") {
      return message;
    }
  }

  return `The API request failed with HTTP ${statusCode}.`;
}
