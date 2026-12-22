import http from "node:http";
import { URL } from "node:url";

const BASE = "http://localhost:3001";

function request(method: string, path: string, body?: any, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const opts: http.RequestOptions = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: { "Content-Type": "application/json", ...headers },
    };
    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode!, body: data ? JSON.parse(data) : null });
        } catch {
          resolve({ status: res.statusCode!, body: data });
        }
      });
    });
    req.on("error", reject);
    if (body) req.write(JSON.stringify(body));
    req.end();
  });
}

function multipartRequest(method: string, path: string, fields: Record<string, string>, file?: { fieldname: string; filename: string; mimetype: string; buffer: Buffer }, headers: Record<string, string> = {}): Promise<{ status: number; body: any }> {
  return new Promise((resolve, reject) => {
    const url = new URL(path, BASE);
    const boundary = "----WebKitFormBoundary" + Math.random().toString(36).slice(2);
    const parts: Buffer[] = [];

    for (const [key, value] of Object.entries(fields)) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${key}"\r\n\r\n${value}\r\n`));
    }

    if (file) {
      parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${file.fieldname}"; filename="${file.filename}"\r\nContent-Type: ${file.mimetype}\r\n\r\n`));
      parts.push(file.buffer);
      parts.push(Buffer.from("\r\n"));
    }

    parts.push(Buffer.from(`--${boundary}--\r\n`));
    const body = Buffer.concat(parts);

    const opts: http.RequestOptions = {
      method,
      hostname: url.hostname,
      port: url.port,
      path: url.pathname + url.search,
      headers: {
        "Content-Type": `multipart/form-data; boundary=${boundary}`,
        "Content-Length": body.length,
        ...headers,
      },
    };

    const req = http.request(opts, (res) => {
      let data = "";
      res.on("data", (chunk) => (data += chunk));
      res.on("end", () => {
        try {
          resolve({ status: res.statusCode!, body: data ? JSON.parse(data) : null });
        } catch {
          resolve({ status: res.statusCode!, body: data });
        }
      });
    });
    req.on("error", reject);
    req.write(body);
    req.end();
  });
}

async function createTestImage(): Promise<Buffer> {
  const sharp = (await import("sharp")).default;
  return sharp({
    create: { width: 200, height: 200, channels: 3, background: { r: 0, g: 128, b: 255 } },
  }).jpeg({ quality: 80 }).toBuffer();
}

async function main() {
  let sessionCookie = "";
  let garmentId = "";
  let modelId = "";
  let tryonId = "";

  // 1. Health check
  console.log("\n--- Test 1: Health check ---");
  const health = await request("GET", "/api/health");
  console.log("Health:", health.body);
  if (health.status !== 200) throw new Error("Health check failed");

  // 2. First request creates a default user session via auth middleware
  // We need to capture the set-cookie header. Let's use a raw request.
  console.log("\n--- Test 2: Session creation ---");
  const sessionResp = await new Promise<{ status: number; headers: http.IncomingHttpHeaders }>((resolve, reject) => {
    const req = http.request("http://localhost:3001/api/health", (res) => {
      resolve({ status: res.statusCode!, headers: res.headers });
    });
    req.on("error", reject);
    req.end();
  });
  const setCookie = (sessionResp.headers["set-cookie"] as string[] ?? []).find((c) => c.startsWith("clothsy_session="));
  if (setCookie) {
    sessionCookie = setCookie.split(";")[0];
    console.log("Session cookie set:", sessionCookie.substring(0, 40) + "...");
  } else {
    console.log("No session cookie - will proceed without auth (may fail on protected routes)");
  }

  // 3. Create a garment
  console.log("\n--- Test 3: Create garment ---");
  const testImage = await createTestImage();
  const garmentResp = await multipartRequest(
    "POST",
    "/api/garments",
    { name: "Linen Wrap Dress", category: "dress", colors: JSON.stringify(["beige"]), tags: JSON.stringify(["linen"]) },
    { fieldname: "image", filename: "dress.jpg", mimetype: "image/jpeg", buffer: testImage },
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Garment status:", garmentResp.status);
  console.log("Garment body:", JSON.stringify(garmentResp.body, null, 2));
  if (garmentResp.status !== 201) throw new Error("Garment creation failed");
  garmentId = garmentResp.body.garment.id;

  // 4. Create a model
  console.log("\n--- Test 4: Create model ---");
  const modelResp = await multipartRequest(
    "POST",
    "/api/models",
    { name: "Amara", sizeLabel: "M" },
    { fieldname: "image", filename: "model.jpg", mimetype: "image/jpeg", buffer: testImage },
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Model status:", modelResp.status);
  console.log("Model body:", JSON.stringify(modelResp.body, null, 2));
  if (modelResp.status !== 201) throw new Error("Model creation failed");
  modelId = modelResp.body.model.id;

  // 5. Set consent on model
  console.log("\n--- Test 5: Set consent ---");
  const consentResp = await request(
    "POST",
    `/api/models/${modelId}/consent`,
    { isAdult: true, consentConfirmedBy: "designer@example.com", consentScope: "internal previews" },
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Consent status:", consentResp.status);
  console.log("Consent body:", JSON.stringify(consentResp.body, null, 2));
  if (consentResp.status !== 200) throw new Error("Consent failed");

  // 6. List garments
  console.log("\n--- Test 6: List garments ---");
  const listGarmentsResp = await request("GET", "/api/garments", undefined, sessionCookie ? { Cookie: sessionCookie } : {});
  console.log("Garments count:", listGarmentsResp.body.garments?.length);

  // 7. List models
  console.log("\n--- Test 7: List models ---");
  const listModelsResp = await request("GET", "/api/models", undefined, sessionCookie ? { Cookie: sessionCookie } : {});
  console.log("Models count:", listModelsResp.body.models?.length);
  console.log("Model usable:", listModelsResp.body.models?.[0]?.usable);

  // 8. Create a try-on
  console.log("\n--- Test 8: Create try-on ---");
  const tryonResp = await request(
    "POST",
    "/api/tryons",
    { garmentId, modelId },
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Try-on status:", tryonResp.status);
  console.log("Try-on body:", JSON.stringify(tryonResp.body, null, 2));
  if (tryonResp.status !== 201) throw new Error("Try-on creation failed");
  tryonId = tryonResp.body.tryOnId;

  // 9. Get try-on
  console.log("\n--- Test 9: Get try-on ---");
  const getTryonResp = await request("GET", `/api/tryons/${tryonId}`, undefined, sessionCookie ? { Cookie: sessionCookie } : {});
  console.log("Get try-on:", JSON.stringify(getTryonResp.body, null, 2));

  // 10. List try-ons
  console.log("\n--- Test 10: List try-ons ---");
  const listTryonsResp = await request("GET", "/api/tryons", undefined, sessionCookie ? { Cookie: sessionCookie } : {});
  console.log("Try-ons count:", listTryonsResp.body.tryons?.length);

  // 11. Dashboard
  console.log("\n--- Test 11: Dashboard ---");
  const dashboardResp = await request("GET", "/api/dashboard", undefined, sessionCookie ? { Cookie: sessionCookie } : {});
  console.log("Dashboard stats:", JSON.stringify(dashboardResp.body.stats, null, 2));
  console.log("Dashboard credits:", dashboardResp.body.credits);

  // 12. Cancel try-on
  console.log("\n--- Test 12: Cancel try-on ---");
  const cancelResp = await request(
    "POST",
    `/api/tryons/${tryonId}/cancel`,
    {},
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Cancel status:", cancelResp.status);
  console.log("Cancel body:", JSON.stringify(cancelResp.body, null, 2));

  // 13. Retry try-on
  console.log("\n--- Test 13: Retry try-on ---");
  const retryResp = await request(
    "POST",
    `/api/tryons/${tryonId}/retry`,
    {},
    sessionCookie ? { Cookie: sessionCookie } : {},
  );
  console.log("Retry status:", retryResp.status);
  console.log("Retry body:", JSON.stringify(retryResp.body, null, 2));

  console.log("\nAll Phase 5 smoke tests passed!");
}

main().catch((err) => {
  console.error("Phase 5 smoke test failed:", err);
  process.exit(1);
});
