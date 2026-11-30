import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, gt, gte, isNull, lt, sql } from "drizzle-orm";
import { DatabaseService } from "../database.service";
import { emailOtps } from "../schema";

@Injectable()
export class EmailOtpRepository {
  constructor(private readonly database: DatabaseService) {}

  async save(
    email: string,
    hashedPin: string,
    validUntil: Date,
    createdAt: Date
  ) {
    await this.database.db.insert(emailOtps).values({
      email,
      otp_code: hashedPin,
      valid_until: validUntil,
      created_at: createdAt,
    });
  }

  async findLatestByEmail(email: string) {
    const [otp] = await this.database.db
      .select({ otp_id: emailOtps.otp_id })
      .from(emailOtps)
      .where(eq(emailOtps.email, email))
      .orderBy(desc(emailOtps.created_at), desc(emailOtps.otp_id))
      .limit(1);
    return otp;
  }

  async countCreatedSince(email: string, since: Date): Promise<number> {
    const [row] = await this.database.db
      .select({ value: count() })
      .from(emailOtps)
      .where(and(eq(emailOtps.email, email), gte(emailOtps.created_at, since)));
    return row?.value ?? 0;
  }

  /**
   * Counts one verification attempt on a code that is unused, not expired and
   * still has attempts left, and returns its hash. Returns undefined when the
   * code cannot be tried. Counting before comparing, in a single UPDATE, means
   * parallel requests cannot get more tries than allowed.
   */
  async reserveAttempt(
    otpId: number,
    maxAttempts: number,
    now: Date
  ): Promise<string | undefined> {
    const [otp] = await this.database.db
      .update(emailOtps)
      .set({ attempts: sql`${emailOtps.attempts} + 1` })
      .where(
        and(
          eq(emailOtps.otp_id, otpId),
          isNull(emailOtps.used_at),
          gt(emailOtps.valid_until, now),
          lt(emailOtps.attempts, maxAttempts)
        )
      )
      .returning({ otp_code: emailOtps.otp_code });
    return otp?.otp_code;
  }

  /** Marks a code as used. Returns false if it was already used. */
  async markUsed(otpId: number, usedAt: Date): Promise<boolean> {
    const updated = await this.database.db
      .update(emailOtps)
      .set({ used_at: usedAt })
      .where(and(eq(emailOtps.otp_id, otpId), isNull(emailOtps.used_at)))
      .returning({ otp_id: emailOtps.otp_id });
    return updated.length > 0;
  }
}
