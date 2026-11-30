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

  async verifyUser(email: string, username: string): Promise<boolean> {
    const result = await this.users.findByUsername(username);
    if (!result) {
      return false;
    }

    const { profile_name, email_address } = result;
    if (!email_address || !profile_name) {
      return false;
    }

    return username === profile_name && email === email_address;
  }
}
