export class ApiError extends Error {
  constructor(
    readonly statusCode: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export class RepositoryConflictError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryConflictError";
  }
}

export class RepositoryNotFoundError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "RepositoryNotFoundError";
  }
}

export function isTransactionConflict(error: unknown): boolean {
  if (!(error instanceof Error) || error.name !== "TransactionCanceledException") {
    return false;
  }

  const reasons =
    "CancellationReasons" in error && Array.isArray(error.CancellationReasons)
      ? error.CancellationReasons
      : [];
  return (
    reasons.length === 0 ||
    reasons.some(
      (reason) =>
        typeof reason === "object" &&
        reason !== null &&
        "Code" in reason &&
        (reason.Code === "ConditionalCheckFailed" ||
          reason.Code === "TransactionConflict"),
    )
  );
}
