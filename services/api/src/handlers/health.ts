import type { APIGatewayProxyHandler } from "aws-lambda";

export const handler: APIGatewayProxyHandler = async () => ({
  statusCode: 200,
  headers: {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin":
      process.env.ALLOWED_ORIGIN ?? "http://localhost:5173",
  },
  body: JSON.stringify({
    status: "ok",
    service: "blanket-run-api",
  }),
});
