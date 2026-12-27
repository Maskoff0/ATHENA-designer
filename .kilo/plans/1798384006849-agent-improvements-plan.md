# Agent Improvements Plan

## Overview

This plan addresses inefficiencies and gaps in the AI agent implementation for the Clothsy Try-On Platform. The agent has a solid architectural foundation but is missing critical features that prevent it from supporting the full designer workflow described in the design doc.

## Problem Summary

The agent currently:
- Lacks per-turn credit budget enforcement (core cost control)
- Has no conversation memory/persistence across turns
- Uses buffered SSE instead of streaming events to the client
- Only implements 5 of 12 specified tools
- Has a static system prompt with no dynamic context injection
- Has a half-baked file upload integration in chat
- Contains the literal string `{autoApproveCredits}` that is never interpolated

## Affected Boundaries

- **Backend only** — no frontend changes required for these fixes
- All changes in `backend/src/server/agent/` and `backend/src/routes/chat.ts`
- Database schema changes in `backend/src/db/schema.ts` if needed
- No changes to provider API or storage layer required

## Decisions

### 1. Per-Turn Credit Budget

**Decision:** Implement turn-level credit tracking with `autoApproveCredits` from user settings.

**How:**
- Read `autoApproveCredits` from `users.settings` JSON field (default 2)
- Track credits spent in the current agent turn via a module-level counter
- After each `create_tryon` tool execution, increment the counter
- If counter >= `autoApproveCredits`, return `TURN_BUDGET_EXCEEDED` from the tool
- The system prompt string `{autoApproveCredits}` must be replaced with the actual value at prompt-injection time
- `propose_batch` remains the escape hatch for generating more than the per-turn allowance

**Dependencies:**
- `users.settings` already contains `autoApproveCredits` (default 2) — no schema change needed
- `TryOnService.getCredits()` already fetches fresh balance — can reuse

### 2. Conversation Memory

**Decision:** Persist conversation history to the database and inject it into each agent turn.

**How:**
- Modify `POST /api/chat` to:
  1. Accept or derive a `conversationId` (create one if absent)
  2. Load existing messages from `messages` table for that conversation
  3. Pass the full message history (including prior tool results) to the model
  4. Persist all messages (user, assistant, tool calls, tool results) to `messages` table after the agent turn completes
- Update the `runAgent` call to include conversation history in the messages array
- The system prompt should still be the first message, followed by history, then the current user message

**Dependencies:**
- Database schema already has `conversations` and `messages` tables — just need to use them
- Agent loop in `openrouter.ts` already supports tool calls with history — just need to feed it prior messages

### 3. SSE Streaming

**Decision:** Stream events as they occur instead of buffering the entire turn.

**How:**
- Modify `POST /api/chat` to write each event to the SSE response as it's produced by `runAgent`, rather than collecting into an array and writing all at once
- Keep the final `{ type: "done" }` marker after the loop
- The client already expects `data: ...\n\n` framed events — this change makes the streaming meaningful

**Dependencies:**
- No new dependencies — just move the `res.write()` calls inside the `runAgent` loop
- The `runAgent` function already produces events one at a time

### 4. Missing Tools

**Decision:** Implement the 7 missing tools from the design doc's tool catalog.

**Priority order (recommended):**
1. `get_credits` — agent can check its own balance before spending
2. `match_models_to_garment` — core capability for model-garment pairing recommendations
3. `get_garment` — let the agent inspect garment details
4. `get_model` — let the agent inspect model details
5. `update_garment` — let the agent fix metadata
6. `list_tryons` — enable "show me what I generated"
7. `save_to_lookbook` — enable collection export (schema exists, needs route + tool)

**Tool implementations needed:**
- `get_garment` — return full garment row + recent try-ons + best models
- `get_model` — return model attributes + quality warnings + consent status
- `match_models_to_garment` — scoring logic already in `agent/matching.ts`; just need to expose as a tool
- `propose_batch` — create `pending_actions` row; UI approval is separate (HTTP call from browser, not LLM)
- `list_tryons` — filter by status, garmentId, modelId, favoritesOnly, etc.
- `get_tryon` — return compact try-on info
- `save_to_lookbook` — accept success try-on IDs, create/add to lookbook
- `get_credits` — return balance, low flag, queued/pending counts (already have `TryOnService.getCredits()`)

**Dependencies:**
- `pending_actions` table already in schema
- `lookbooks` + `lookbook_items` tables already in schema
- `tryonsRepo` already has `list`, `countByStatus` methods
- `modelsRepo.isUsable()` already exists
- `garmentsRepo.listAndCount()` already exists

### 5. Dynamic System Prompt Context

**Decision:** Inject runtime context into the system prompt each turn.

**How:**
- Before running the agent, gather:
  - Current credit balance (via `TryOnService.getCredits()`)
  - Garment count (via `garmentsRepo.list(userId)`)
  - Model count/usable count (via `modelsRepo.list(userId, true)`)
  - Currently selected garment/model (from TanStack Query state in the frontend, or from `req.body` context)
- Interpolate these values into the system prompt, replacing `{autoApproveCredits}`, `{garmentCount}`, `{modelCount}`, etc.
- The prompt already has placeholders — just need to fill them in at request time

**Dependencies:**
- `AGENT_SYSTEM_PROMPT` in `system-prompt.ts` already has structured placeholders
- `TryOnService.getCredits()` already exists
- Repo list methods already exist

### 6. File Upload Integration in Chat

**Decision:** Fix the chat file upload flow so the model can properly reference uploaded files.

**How:**
- The chat route already stores uploaded files under `tmp/<userId>/` and appends file keys to the user message text
- The model can then reference those fileKeys in tool calls
- Ensure `upload_garment` and `upload_model` tools accept the `fileKey` format that the chat route produces
- The file keys are in the format `tmp/<userId>/<uuid>` — need to make sure the model can use them
- Consider adding a `list_tmp_files` tool or documenting the key format in the system prompt

**Dependencies:**
- `upload_garmentExecute` and `uploadModelExecute` already accept `fileKey`
- Chat route already appends file keys to the message
- May need to add guidance in the system prompt about how to reference tmp file keys

## Validation

After implementing these changes, verify:

1. **Credit budget:** Agent cannot spend more than `autoApproveCredits` try-ons per turn; `TURN_BUDGET_EXCEEDED` returns with suggestion to use `propose_batch`
2. **Conversation memory:** Multi-turn conversations maintain history; the model references prior try-on results
3. **SSE streaming:** Client receives events progressively, not all at once after the turn completes
4. **Missing tools:** All 12 tools are functional; `get_credits` and `match_models_to_garment` are the minimum viable set
5. **System prompt:** Dynamic values (credits, counts) are correctly interpolated; `{autoApproveCredits}` is never left as a literal
6. **File uploads:** Models can successfully call `upload_garment`/`upload_model` with file keys from the current chat session

## Rollout

These changes are backward-compatible — existing single-turn chats will continue to work, just without memory or budget enforcement. Enable incrementally:
1. Add conversation persistence first (no breaking changes)
2. Add credit budget enforcement (may cause `TURN_BUDGET_EXCEEDED` for existing multi-try-on turns — acceptable)
3. Implement missing tools one at a time, testing each
4. Add dynamic context injection
5. Fix SSE streaming
6. Refine file upload integration

## Open Questions

1. Should `conversationId` be client-supplied or server-generated? (Recommendation: server-generated on first request, passed by client thereafter)
2. Should the system prompt dynamically interpolate all placeholders, or only a subset? (Recommendation: interpolate everything we can compute server-side: credits, garment count, model count, autoApproveCredits)
3. For `propose_batch`: should the approval HTTP endpoint be built now, or is the tool sufficient for the agent to propose? (Recommendation: the tool is sufficient — the "Approve" button is a separate authenticated HTTP call from the frontend, not something the LLM calls)
4: Should `list_tmp_files` be a formal tool, or is documenting the `tmp/<userId>/` key format enough? (Open)