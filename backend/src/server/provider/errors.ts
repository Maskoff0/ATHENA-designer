/** Provider API errors mapped from Clothsy API responses. */
export class ProviderError extends Error {
  readonly status: number;
  readonly code: string;
  readonly retryAfterSec?: number;

  constructor(status: number, code: string, message: string, retryAfterSec?: number) {
    super(message);
    this.name = "ProviderError";
    this.status = status;
    this.code = code;
    this.retryAfterSec = retryAfterSec;
  }
}

/** Whether a ProviderError should be retried (with backoff). */
export function isRetryableError(err: ProviderError): boolean {
  switch (err.code) {
    case "INTERNAL_ERROR":
    case "START_FAILED":
    case "UNAVAILABLE":
    case "RATE_LIMITED":
      return true;
    default:
      return false;
  }
}

/** Whether a ProviderError should pause the entire queue. */
export function isPausingError(err: ProviderError): boolean {
  switch (err.code) {
    case "INVALID_API_KEY":
    case "INSUFFICIENT_CREDITS":
      return true;
    default:
      return false;
  }
}

/** Whether a ProviderError is fatal (mark try-on as failed, no retry). */
export function isFatalError(err: ProviderError): boolean {
  switch (err.code) {
    case "PERSON_PHOTO_REJECTED":
    case "GARMENT_REJECTED":
    case "IMAGE_REJECTED":
    case "CONSENT_REQUIRED":
      return true;
    default:
      return false;
  }
}
