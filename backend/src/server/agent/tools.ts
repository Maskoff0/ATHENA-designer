import { z } from "zod";
import { randomUUID } from "node:crypto";
import { storage } from "../storage";
import { uploadImagePipeline, detectFormat } from "../images";
import { garmentsRepo } from "../../db/repos/garments.repo";
import { modelsRepo } from "../../db/repos/models.repo";
import { TryOnService } from "../tryon-service";

export interface ToolContext {
  userId: string;
}

export interface ToolDef {
  name: string;
  description: string;
  schema: z.ZodTypeAny;
  jsonSchema: Record<string, unknown>;
  execute: (args: any, ctx: ToolContext) => Promise<any>;
}

const CategoryEnumSchema = z.enum([
  "dress",
  "top",
  "bottom",
  "outerwear",
  "jumpsuit",
  "skirt",
  "knitwear",
  "other",
]);

const uploadGarmentSchema = z.object({
  fileKey: z.string().min(1),
  name: z.string().min(1).max(120),
  category: CategoryEnumSchema,
  description: z.string().optional(),
  colors: z.array(z.string()).optional(),
  tags: z.array(z.string()).optional(),
  season: z.string().optional(),
  collection: z.string().optional(),
});

const uploadModelSchema = z.object({
  fileKey: z.string().min(1),
  name: z.string().min(1),
  isAdult: z.boolean(),
  consentConfirmed: z.boolean(),
  consentScope: z.string().optional(),
  sizeLabel: z.string().optional(),
  heightCm: z.number().int().positive().optional(),
  bodyType: z.string().optional(),
  skinTone: z.string().optional(),
  tags: z.array(z.string()).optional(),
});

const createTryonSchema = z.object({
  garmentId: z.string().min(1),
  modelId: z.string().min(1),
});

const SearchWardrobeArgs = z.object({
  query: z.string().optional(),
  category: CategoryEnumSchema.optional(),
  limit: z.number().int().min(1).max(12).optional(),
});

/**
 * The model sometimes sends the string "null" for omitted optionals, or a
 * numeric string for numeric fields. Normalize those common mistakes before
 * validation so a valid search still goes through.
 */
const searchWardrobeSchema = z.preprocess((input) => {
  if (input && typeof input === "object" && !Array.isArray(input)) {
    const args: Record<string, unknown> = { ...(input as Record<string, unknown>) };
    if (args.category === "null" || args.category === null) {
      delete args.category;
    }
    if (typeof args.limit === "string") {
      const n = Number.parseInt(args.limit, 10);
      if (Number.isFinite(n)) {
        args.limit = n;
      } else {
        delete args.limit;
      }
    } else if (args.limit === null) {
      delete args.limit;
    }
    if (args.query === "null" || args.query === null) {
      delete args.query;
    }
    return args;
  }
  return input;
}, SearchWardrobeArgs);

const listModelsSchema = z.object({
  onlyUsable: z.boolean().optional(),
});

function contentTypeForFormat(fmt: string | null): string {
  switch (fmt) {
    case "png":
      return "image/png";
    case "webp":
      return "image/webp";
    case "heic":
      return "image/heic";
    default:
      return "image/jpeg";
  }
}

async function loadImage(fileKey: string): Promise<{ buffer: Buffer; fmt: string | null }> {
  const buffer = await storage.get(fileKey);
  const fmt = detectFormat(buffer);
  if (!fmt) {
    throw new Error("Unsupported image format. Accepted: JPEG, PNG, WebP, HEIC.");
  }
  return { buffer, fmt };
}

const uploadGarmentExecute = async (args: any, ctx: ToolContext) => {
  try {
    const { buffer, fmt } = await loadImage(args.fileKey);
    const id = randomUUID();
    const result = await uploadImagePipeline({
      buffer,
      userId: ctx.userId,
      type: "garments",
      id,
      originalContentType: contentTypeForFormat(fmt),
    });
    const garment = garmentsRepo.create({
      id,
      userId: ctx.userId,
      name: args.name,
      category: args.category,
      description: args.description ?? null,
      colors: JSON.stringify(args.colors ?? []),
      tags: JSON.stringify(args.tags ?? []),
      season: args.season ?? null,
      collection: args.collection ?? null,
      status: "draft",
      imageKey: result.providerKey,
      originalKey: result.originalKey,
      thumbKey: result.thumbKey,
      imageKind: "flat_lay",
      searchText: [args.name, args.description ?? "", args.category].join(" ").toLowerCase(),
    });
    return { ok: true, garment: { id: garment.id, name: garment.name, category: garment.category } };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
};

const uploadModelExecute = async (args: any, ctx: ToolContext) => {
  if (!args.isAdult || !args.consentConfirmed) {
    return { ok: false, error: "Model must be an adult with confirmed consent" };
  }
  try {
    const { buffer, fmt } = await loadImage(args.fileKey);
    const id = randomUUID();
    const result = await uploadImagePipeline({
      buffer,
      userId: ctx.userId,
      type: "models",
      id,
      originalContentType: contentTypeForFormat(fmt),
    });
    const model = modelsRepo.create({
      id,
      userId: ctx.userId,
      name: args.name,
      sizeLabel: args.sizeLabel ?? null,
      heightCm: args.heightCm ?? null,
      bodyType: args.bodyType ?? null,
      skinTone: args.skinTone ?? null,
      tags: JSON.stringify(args.tags ?? []),
      imageKey: result.providerKey,
      originalKey: result.originalKey,
      thumbKey: result.thumbKey,
      isAdult: true,
      consentConfirmedAt: new Date(),
      consentConfirmedBy: ctx.userId,
      consentScope: args.consentScope ?? null,
      status: "active",
    });
    return { ok: true, model: { id: model.id, name: model.name, usable: true } };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
};

const createTryonExecute = async (args: any, ctx: ToolContext) => {
  try {
    const result = await TryOnService.createTryOn({
      userId: ctx.userId,
      garmentId: args.garmentId,
      modelId: args.modelId,
      source: "chat",
    });
    return {
      ok: true,
      tryOn: { tryOnId: result.tryOnId, status: result.status, creditCost: result.creditCost },
    };
  } catch (err: any) {
    return { ok: false, error: err?.message ?? String(err) };
  }
};

function toStringArray(value: unknown): string[] {
  if (Array.isArray(value)) return value;
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      if (Array.isArray(parsed)) return parsed;
    } catch {
      return [];
    }
  }
  return [];
}

const searchWardrobeExecute = async (args: any, ctx: ToolContext) => {
  const query =
    typeof args.query === "string" && args.query.trim() !== "" && args.query !== "null"
      ? args.query
      : undefined;
  const category =
    typeof args.category === "string" && args.category !== "null" ? args.category : undefined;
  let limit = args.limit;
  if (typeof limit !== "number" || !Number.isInteger(limit)) {
    if (typeof args.limit === "string") {
      const n = Number.parseInt(args.limit, 10);
      limit = Number.isFinite(n) ? n : 6;
    } else {
      limit = 6;
    }
  }
  if (limit < 1) limit = 1;
  if (limit > 12) limit = 12;

  const { garments, total } = garmentsRepo.listAndCount(ctx.userId, {
    search: query,
    category,
  });

  return {
    ok: true,
    total,
    garments: garments.slice(0, limit).map((g) => ({
      id: g.id,
      name: g.name,
      category: g.category,
      colors: toStringArray(g.colors),
      tags: toStringArray(g.tags),
      season: g.season ?? null,
      collection: g.collection ?? null,
      status: g.status,
      imageKind: g.imageKind,
    })),
  };
};

const listModelsExecute = async (args: any, ctx: ToolContext) => {
  const models = modelsRepo.list(ctx.userId, args.onlyUsable !== false);
  return {
    ok: true,
    models: models.map((m) => ({ id: m.id, name: m.name, usable: modelsRepo.isUsable(m) })),
  };
};

export const tools: ToolDef[] = [
  {
    name: "upload_garment",
    description:
      "Upload a garment image to the wardrobe. Use when the user says to add/upload a garment with a file.",
    schema: uploadGarmentSchema,
    jsonSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string", description: "Storage key of the uploaded image file" },
        name: { type: "string", description: "Garment name" },
        category: {
          type: "string",
          enum: ["dress", "top", "bottom", "outerwear", "jumpsuit", "skirt", "knitwear", "other"],
        },
        description: { type: "string" },
        colors: { type: "array", items: { type: "string" } },
        tags: { type: "array", items: { type: "string" } },
        season: { type: "string" },
        collection: { type: "string" },
      },
      required: ["fileKey", "name", "category"],
    },
    execute: uploadGarmentExecute,
  },
  {
    name: "upload_model",
    description:
      "Upload a model photo to the model library. Consent (isAdult=true and consentConfirmed=true) is required.",
    schema: uploadModelSchema,
    jsonSchema: {
      type: "object",
      properties: {
        fileKey: { type: "string", description: "Storage key of the uploaded image file" },
        name: { type: "string" },
        isAdult: { type: "boolean" },
        consentConfirmed: { type: "boolean" },
        consentScope: { type: "string" },
        sizeLabel: { type: "string" },
        heightCm: { type: "integer" },
        bodyType: { type: "string" },
        skinTone: { type: "string" },
        tags: { type: "array", items: { type: "string" } },
      },
      required: ["fileKey", "name", "isAdult", "consentConfirmed"],
    },
    execute: uploadModelExecute,
  },
  {
    name: "create_tryon",
    description:
      "Generate ONE virtual try-on of a garment on a model. Costs 1 credit and takes about 30 seconds.",
    schema: createTryonSchema,
    jsonSchema: {
      type: "object",
      properties: {
        garmentId: { type: "string" },
        modelId: { type: "string" },
      },
      required: ["garmentId", "modelId"],
    },
    execute: createTryonExecute,
  },
  {
    name: "search_wardrobe",
    description:
      "Search the designer's garments by name, category, or tag. category must be one of the enum values or omitted; limit must be an integer 1-12 or omitted (default 6). Returns total (all matches) and up to limit matches.",
    schema: searchWardrobeSchema,
    jsonSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Free text: name, style words, fabric, vibe",
        },
        category: {
          type: "string",
          enum: ["dress", "top", "bottom", "outerwear", "jumpsuit", "skirt", "knitwear", "other"],
          description: "One of: dress | top | bottom | outerwear | jumpsuit | skirt | knitwear | other. Omit if not filtering.",
        },
        limit: {
          type: "integer",
          minimum: 1,
          maximum: 12,
          description: "Max matches to return (1-12). Omit for the default (6).",
        },
      },
    },
    execute: searchWardrobeExecute,
  },
  {
    name: "list_models",
    description: "List the designer's models with usability (consent) status.",
    schema: listModelsSchema,
    jsonSchema: {
      type: "object",
      properties: {
        onlyUsable: { type: "boolean" },
      },
    },
    execute: listModelsExecute,
  },
];
