import { ConflictException, Injectable, Logger } from "@nestjs/common";
import bcrypt from "bcryptjs";
import {
  LOGIN_CODE_TTL_MINUTES,
  LOGIN_CODE_WINDOW_MINUTES,
  MAX_LOGIN_CODES_PER_WINDOW,
} from "../auth/login-code.constants";
import { EmailOtpRepository } from "../database/repositories/email-otp.repository";
import { UserRepository } from "../database/repositories/user.repository";
import { generatePin } from "../utils/pinGenerator";
import { MailService } from "./mail.service";
import { VerificationService } from "./verification.service";

const MINUTE_MS = 60 * 1000;

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    private readonly users: UserRepository,
    private readonly emailOtps: EmailOtpRepository,
    private readonly verification: VerificationService,
    private readonly mail: MailService
  ) {}

  async registerUser(
    organizationId: number,
    username: string,
    email: string
  ): Promise<void> {
    if (await this.users.exists(username, email)) {
      throw new ConflictException({
        error: "Email or username already in use",
      });
    }

    await this.users.create(organizationId, username, email);
  }

  /**
   * Emails a new login code when the username and email belong to the same
   * account. It returns the same way in every case, so the caller cannot tell
   * whether an account exists, whether a code was sent, or whether this email
   * reached its limit of codes.
   */
  async requestLoginCode(email: string, username: string): Promise<void> {
    if (!(await this.verification.verifyUser(email, username))) {
      return;
    }

    const now = new Date();
    const windowStart = new Date(
      now.getTime() - LOGIN_CODE_WINDOW_MINUTES * MINUTE_MS
    );
    const recentCodes = await this.emailOtps.countCreatedSince(
      email,
      windowStart
    );
    if (recentCodes >= MAX_LOGIN_CODES_PER_WINDOW) {
      this.logger.warn("Login code limit reached for an email address");
      return;
    }

    const pin = generatePin();
    const validUntil = new Date(
      now.getTime() + LOGIN_CODE_TTL_MINUTES * MINUTE_MS
    );
    const hashedPin = await bcrypt.hash(pin, 12);
    await this.emailOtps.save(email, hashedPin, validUntil, now);

    try {
      await this.mail.sendLoginCode(email, pin);
    } catch (err) {
      // Never log the code itself, only why the email could not be sent
      const reason = err instanceof Error ? err.message : String(err);
      this.logger.error(`Could not send the login email: ${reason}`);
    }
  }
}
