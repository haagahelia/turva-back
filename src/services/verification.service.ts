import {
  ForbiddenException,
  Injectable,
  UnauthorizedException,
} from "@nestjs/common";
import bcrypt from "bcryptjs";
import type { AuthUser } from "../auth/auth-user";
import { MAX_LOGIN_CODE_ATTEMPTS } from "../auth/login-code.constants";
import { EmailOtpRepository } from "../database/repositories/email-otp.repository";
import { UserRepository } from "../database/repositories/user.repository";
import { normalizeEmail } from "../utils/email-validation";

@Injectable()
export class VerificationService {
  constructor(
    private readonly users: UserRepository,
    private readonly emailOtps: EmailOtpRepository
  ) {}

  async verifyAdminUser(decoded: AuthUser): Promise<AuthUser> {
    if (
      typeof decoded.email !== "string" ||
      typeof decoded.username !== "string"
    ) {
      throw new UnauthorizedException({ error: "Token is invalid" });
    }

    const user = await this.users.findAdmin(decoded.email, decoded.username);
    if (!user) {
      throw new ForbiddenException({ error: "Admin access required" });
    }

    return decoded;
  }

  /**
   * Checks the latest login code sent to this email. A code works only once,
   * before it expires, and stops working after MAX_LOGIN_CODE_ATTEMPTS tries.
   */
  async verifyPin(email: string, pin: string): Promise<boolean> {
    if (!/^\d{6}$/.test(pin)) {
      return false;
    }

    const latest = await this.emailOtps.findLatestByEmail(email);
    if (!latest) {
      return false;
    }

    const hashedPin = await this.emailOtps.reserveAttempt(
      latest.otp_id,
      MAX_LOGIN_CODE_ATTEMPTS,
      new Date()
    );
    if (!hashedPin) {
      return false;
    }

    if (!(await bcrypt.compare(pin, hashedPin))) {
      return false;
    }

    return this.emailOtps.markUsed(latest.otp_id, new Date());
  }

  /**
   * Returns the account when the username exists and its email matches,
   * ignoring case and surrounding spaces. The returned values are the ones
   * stored in the database, which older accounts may have in mixed case.
   */
  async findLoginUser(
    email: string,
    username: string
  ): Promise<{ email_address: string; profile_name: string } | undefined> {
    const result = await this.users.findByUsername(username);
    if (!result?.email_address || !result.profile_name) {
      return undefined;
    }

    const { profile_name, email_address } = result;
    if (
      username !== profile_name ||
      normalizeEmail(email) !== normalizeEmail(email_address)
    ) {
      return undefined;
    }
    return { email_address, profile_name };
  }

  async verifyUser(email: string, username: string): Promise<boolean> {
    return (await this.findLoginUser(email, username)) !== undefined;
  }
}
