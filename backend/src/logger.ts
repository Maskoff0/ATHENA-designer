import { randomUUID } from "node:crypto";
import pino from "pino";
import pinoHttp from "pino-http";

/** Structured logger for the backend.
 *
 * Logs are JSON to stdout. Fields include:
 * - req.id, req.method, req.url, req.userId (from auth middleware)
 * - res.statusCode, responseTime (ms)
 * - tryonId, providerTryonId, conversationId (added via child loggers in services)
 */
export const logger = pino({
  level: process.env.LOG_LEVEL ?? "info",
  transport:
    process.env.NODE_ENV === "development"
      ? { target: "pino-pretty", options: { colorize: true, translateTime: "SYS:standard" } }
      : undefined,
  serializers: {
    req: (req: any) => ({
      id: req.id,
      method: req.method,
      url: req.url,
      userId: req.userId,
    }),
    res: (res: any) => ({
      statusCode: res.statusCode,
    }),
    err: pino.stdSerializers.err,
  },
});

/** Express middleware: logs incoming requests and outgoing responses.
 * Only logs warnings and errors by default to reduce noise.
 * Successful requests are logged at "debug" level.
 */
export const requestLogger = pinoHttp({
  logger,
  genReqId: (_req) => randomUUID(),
  customReceivedMessage: (_req) => "request started",
  customSuccessMessage: (res) => `request completed: ${res.statusCode ?? 0}`,
  customErrorMessage: (res, err: any) =>
    `request failed: ${res.statusCode ?? 0} ${err?.message ?? String(err)}`,
  customLogLevel: (res, err: any) => {
    if ((res.statusCode ?? 0) >= 500 || err) return "error";
    if ((res.statusCode ?? 0) >= 400) return "warn";
    return "debug";
  },
});

/** Log a try-on error with structured fields for easy tracing.
 *
 * @param tryonId - The try-on record ID
 * @param stage - Where the failure occurred (e.g. "upload", "createTryOn", "poll", "download")
 * @param error - The error or ProviderError
 * @param extra - Additional fields (providerTryonId, userId, garmentId, modelId, etc.)
 */
export function logTryOnError(
  tryonId: string,
  stage: string,
  error: any,
  extra?: Record<string, any>
) {
  logger.error(
    {
      tryonId,
      stage,
      errorCode: error?.code ?? error?.status?.toString() ?? "UNKNOWN",
      errorMessage: error?.message ?? String(error),
      ...extra,
    },
    `Try-on failed at stage "${stage}"`
  );
}
