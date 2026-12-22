import { ProviderError, isRetryableError, isPausingError, isFatalError } from "./errors";

const BASE = "https://api.clothsyai.fabricvton.com/api/v1";

export interface ProviderAccount {
  credits: number;
  scope: string;
}

export interface ProviderImageUpload {
  id: string; // img_… provider image id
}

export interface ProviderTryOnStart {
  id: string;
  status: "pending";
  pollUrl: string;
}

export interface ProviderTryOnGet {
  id: string;
  status: "pending" | "success" | "failed";
  resultUrl: string | null;
  message?: string;
}

async function call<T>(path: string, init: RequestInit = {}): Promise<T> {
  const apiKey = process.env.CLOTHSY_API_KEY;
  if (!apiKey) {
    throw new ProviderError(0, "MISSING_API_KEY", "CLOTHSY_API_KEY is not configured");
  }

  const headers: Record<string, string> = {
    Authorization: `Bearer ${apiKey}`,
  };

  // Only set JSON content type if a JSON body is being sent
  if (init.body && typeof init.body === "string") {
    headers["Content-Type"] = "application/json";
  }

  const res = await fetch(BASE + path, {
    ...init,
    headers: {
      ...headers,
      ...init.headers,
    },
  });

  let body: any = {};
  try {
    body = await res.json();
  } catch {
    // ignore non-JSON responses
  }

  if (!res.ok) {
    const retryAfter = res.headers.get("Retry-After");
    throw new ProviderError(
      res.status,
      body.code ?? "UNKNOWN",
      body.error ?? body.message ?? res.statusText,
      retryAfter ? Number(retryAfter) : undefined
    );
  }

  return body as T;
}

const clothsy = {
  /** Get account credit balance. Free to call. */
  account: () => call<ProviderAccount>("/account"),

  /** Upload an image to the provider, get an img_… id (valid 24h). */
  uploadImage: (bytes: Buffer, contentType: string) => {
    const form = new FormData();
    const blob = new Blob([bytes as unknown as BlobPart], { type: contentType });
    form.append("file", blob, "file");
    return call<ProviderImageUpload>("/images", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${process.env.CLOTHSY_API_KEY}`,
      },
      body: form as any,
    } as RequestInit);
  },

  /** Start a try-on. Idempotency-Key is required (8–128 chars). */
  createTryOn: (
    input: {
      personImageId: string;
      garmentImageId: string;
      title?: string;
    },
    idempotencyKey: string
  ) =>
    call<ProviderTryOnStart>("/tryons", {
      method: "POST",
      headers: {
        "Idempotency-Key": idempotencyKey,
      },
      body: JSON.stringify({ ...input, consent: true }),
    }),

  /** Poll try-on status. */
  getTryOn: (id: string) => call<ProviderTryOnGet>(`/tryons/${id}`),
};

export { clothsy };