import { Injectable } from "@nestjs/common";
import { and, count, desc, eq, gt, gte, isNull, lt, sql } from "drizzle-orm";
import { DatabaseService } from "../database.service";
import { emailOtps } from "../schema";

@Injectable()
export class EmailOtpRepository {
  constructor(private readonly database: DatabaseService) {}

  /**
   * Saves a new code unless this email already got `maxPerWindow` codes since
   * `windowStart`. Returns the new code's id, or undefined when the limit is
   * reached.
   *
   * Counting and saving run in one transaction that holds a lock on this
   * email, so parallel requests for the same email wait for each other and
   * cannot both pass the count. The same transaction deletes this email's
   * codes that expired before the window: they can no longer be used or count
   * toward the limit.
   */
  async createIfUnderLimit(code: {
    email: string;
    hashedPin: string;
    validUntil: Date;
    createdAt: Date;
    windowStart: Date;
    maxPerWindow: number;
  }): Promise<number | undefined> {
    return this.database.db.transaction(async (tx) => {
      // Released automatically at the end of the transaction
      await tx.execute(
        sql`SELECT pg_advisory_xact_lock(hashtextextended(${code.email}, 0))`
      );

      await tx
        .delete(emailOtps)
        .where(
          and(
            eq(emailOtps.email, code.email),
            lt(emailOtps.valid_until, code.windowStart)
          )
        );

      const [recent] = await tx
        .select({ value: count() })
        .from(emailOtps)
        .where(
          and(
            eq(emailOtps.email, code.email),
            gte(emailOtps.created_at, code.windowStart)
          )
        );
      if ((recent?.value ?? 0) >= code.maxPerWindow) {
        return undefined;
      }

      const [created] = await tx
        .insert(emailOtps)
        .values({
          email: code.email,
          otp_code: code.hashedPin,
          valid_until: code.validUntil,
          created_at: code.createdAt,
        })
        .returning({ otp_id: emailOtps.otp_id });
      return created?.otp_id;
    });
  }

  async deleteById(otpId: number): Promise<void> {
    await this.database.db.delete(emailOtps).where(eq(emailOtps.otp_id, otpId));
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
