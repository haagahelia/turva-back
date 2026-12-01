import {
  Body,
  Controller,
  HttpCode,
  BadRequestException,
  Post,
  UnauthorizedException,
  UseGuards,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { Throttle, ThrottlerGuard } from "@nestjs/throttler";
import { Public } from "../auth/decorators/public.decorator";
import {
  LOGIN_CODE_SENT_MESSAGE,
  LOGIN_REQUESTS_PER_MINUTE,
  VERIFY_REQUESTS_PER_MINUTE,
} from "../auth/login-code.constants";
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from "@nestjs/swagger";

import { normalizeEmail, validateEmail } from "../utils/email-validation";
import { AuthService } from "../services/auth.service";
import { VerificationService } from "../services/verification.service";

const ONE_MINUTE_MS = 60 * 1000;

// TODO?: Add email confirmation before completing register??
@Controller("auth")
@ApiTags("Login")
@Public()
// Limits requests per IP address (see ThrottlerModule in app.module.ts)
@UseGuards(ThrottlerGuard)
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly verification: VerificationService,
    private readonly jwt: JwtService
  ) {}

  @Post("/register")
  @ApiOperation({
    summary: "Register a user account",
    description:
      "Creates an account using the supplied username, email, and organization",
  })
  @ApiBody({
    required: true,
    schema: {
      type: "object",
      required: ["username", "email", "organizationId"],
      properties: {
        username: { type: "string", example: "learner" },
        email: { type: "string", example: "learner@school.fi" },
        organizationId: { type: "integer", example: 1 },
      },
    },
  })
  @ApiResponse({ status: 201, description: "Account created" })
  @ApiResponse({
    status: 400,
    description: "Required fields missing or email address invalid",
  })
  @ApiResponse({
    status: 409,
    description: "Email or username already in use",
  })
  @ApiResponse({ status: 429, description: "Too many requests" })
  async registerUser(@Body() body: Record<string, any>) {
    const username = body.username;
    const organizationId = body.organizationId;
    if (
      typeof body.email !== "string" ||
      !body.email.trim() ||
      !username ||
      !organizationId
    ) {
      throw new BadRequestException({ error: "Required fields missing" });
    }
    const userEmail = normalizeEmail(body.email);
    const isValidEmail = validateEmail(userEmail);
    if (!isValidEmail) {
      throw new BadRequestException({ error: "Wrong email address" });
    }
    await this.auth.registerUser(organizationId, username, userEmail);
    return { message: "Account created!" };
  }

  @HttpCode(200)
  @Post("/login")
  @Throttle({
    default: { limit: LOGIN_REQUESTS_PER_MINUTE, ttl: ONE_MINUTE_MS },
  })
  @ApiOperation({
    summary: "Email based login",
    description:
      "Emails a one-time login code when the username and email match an account. " +
      "The response is the same whether or not they match.",
  })
  @ApiBody({
    description: "User email and username",
    required: true,
    schema: {
      type: "object",
      properties: {
        email: { type: "string", example: "example@school.fi" },
        username: { type: "string", example: "learner" },
      },
    },
  })
  @ApiResponse({
    status: 200,
    description: "Request accepted. A code is sent if the account exists",
  })
  @ApiResponse({ status: 400, description: "No email received or not valid" })
  @ApiResponse({ status: 429, description: "Too many requests" })
  async requestLoginCode(@Body() body: Record<string, any>) {
    const username = body.username;
    if (!username || typeof username !== "string") {
      throw new BadRequestException({ error: "No username received" });
    }
    if (typeof body.email !== "string" || !body.email.trim()) {
      throw new BadRequestException({ error: "No email address received" });
    }
    const userEmail = normalizeEmail(body.email);
    const isValidEmail = validateEmail(userEmail);
    if (!isValidEmail) {
      throw new BadRequestException({ error: "Email address is not valid" });
    }

    await this.auth.requestLoginCode(userEmail, username);
    return { message: LOGIN_CODE_SENT_MESSAGE };
  }

  @HttpCode(200)
  @Post("/verify")
  @Throttle({
    default: { limit: VERIFY_REQUESTS_PER_MINUTE, ttl: ONE_MINUTE_MS },
  })
  @ApiOperation({
    summary: "Login token",
    description:
      "Returns a JWT token when the code is the latest one sent to this email and the username matches the account. " +
      "A code expires after 10 minutes, works once, and stops working after 5 wrong tries.",
  })
  @ApiBody({
    description: "Verification code",
    required: true,
    schema: {
      type: "object",
      properties: {
        email: { type: "string", example: "example@school.fi" },
        username: { type: "string", example: "learner" },
        verificationCode: { type: "string", example: "123456" },
      },
    },
  })
  @ApiResponse({ status: 200, description: "Login successful" })
  @ApiResponse({ status: 400, description: "No verification code received" })
  @ApiResponse({ status: 401, description: "Code is invalid" })
  @ApiResponse({ status: 429, description: "Too many requests" })
  async verifyLoginCode(@Body() body: Record<string, any>) {
    const email = body.email;
    const username = body.username;
    const verificationCode = body.verificationCode;
    if (!verificationCode) {
      throw new BadRequestException({
        error: "No verification code received.",
      });
    }

    const invalidCode = new UnauthorizedException({
      error: "Code is invalid.",
    });
    if (
      typeof email !== "string" ||
      typeof username !== "string" ||
      typeof verificationCode !== "string"
    ) {
      throw invalidCode;
    }

    // Check the username first, so the token always names the account that
    // owns this email: a valid code for the email is not enough on its own.
    const user = await this.verification.findLoginUser(email, username);
    if (!user) {
      throw invalidCode;
    }

    const isVerified = await this.verification.verifyPin(
      normalizeEmail(email),
      verificationCode
    );
    if (!isVerified) {
      throw invalidCode;
    }

    // Use the values stored for the account, which the admin and profile
    // checks compare the token with.
    const token = this.jwt.sign({
      email: user.email_address,
      username: user.profile_name,
    });
    return {
      message: "Login successful!",
      token: token,
    };
  }
}
