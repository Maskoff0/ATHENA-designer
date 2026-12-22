import { Request, Response, NextFunction } from "express";
import { users } from "../db/schema";
import { db } from "../db";
import { eq } from "drizzle-orm";

/** Session cookie name. */
const SESSION_COOKIE = "clothsy_session";

/** Attach req.userId from session. Creates a default user if none exists (v1 single-user). */
export function authMiddleware(req: Request, res: Response, next: NextFunction) {
  const sessionId = req.cookies?.[SESSION_COOKIE] || req.headers["x-session-id"] as string;

  if (!sessionId) {
    // No session — for v1, create or reuse a default user
    const existing = db
      .select()
      .from(users)
      .where(eq(users.email, "designer@clothsy.local"))
      .get();

    let userId: string;
    if (existing) {
      userId = existing.id;
    } else {
      const created = db
        .insert(users)
        .values({ email: "designer@clothsy.local", name: "Designer" })
        .returning()
        .get();
      userId = created.id;
    }

    res.cookie(SESSION_COOKIE, userId, {
      httpOnly: true,
      sameSite: "lax",
      path: "/",
      maxAge: 30 * 24 * 60 * 60 * 1000, // 30 days
    });

    req.userId = userId;
    next();
    return;
  }

  // Verify the session user exists
  const user = db
    .select()
    .from(users)
    .where(eq(users.id, sessionId))
    .get();

  if (!user) {
    res.clearCookie(SESSION_COOKIE);
    res.status(401).json({ error: "Invalid session" });
    return;
  }

  req.userId = user.id;
  next();
}

export { SESSION_COOKIE };
