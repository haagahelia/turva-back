import { Test } from "@nestjs/testing";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  BadRequestException,
  ConflictException,
  UnauthorizedException,
} from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import { ThrottlerModule } from "@nestjs/throttler";
import { LOGIN_CODE_SENT_MESSAGE } from "../auth/login-code.constants";
import { AuthService } from "../services/auth.service";
import { VerificationService } from "../services/verification.service";
import * as emailValidation from "../utils/email-validation";
import { AuthController } from "./auth.controller";

describe("AuthController", () => {
  const auth = {
    registerUser: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    requestLoginCode: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
  const verificationService = {
    findLoginUser: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    verifyPin: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
  const jwt = {
    sign: jest.fn<(...args: unknown[]) => string>(),
  };
  const storedUser = {
    email_address: "learner@example.com",
    profile_name: "learner",
  };
  let controller: AuthController;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      // The controller uses ThrottlerGuard, which needs the throttler setup.
      // These tests call the methods directly, so no limit is applied.
      imports: [ThrottlerModule.forRoot([{ ttl: 60_000, limit: 10 }])],
      controllers: [AuthController],
      providers: [
        { provide: AuthService, useValue: auth },
        { provide: VerificationService, useValue: verificationService },
        { provide: JwtService, useValue: jwt },
      ],
    }).compile();

    controller = module.get(AuthController);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it("rejects missing registration fields", async () => {
    await expect(controller.registerUser({})).rejects.toBeInstanceOf(
      BadRequestException
    );
    expect(auth.registerUser).not.toHaveBeenCalled();
  });

  it("rejects an invalid registration email", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(false);

    await expect(
      controller.registerUser({
        username: "learner",
        email: "bad",
        organizationId: 1,
      })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("registers through AuthService", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(true);

    await controller.registerUser({
      username: "learner",
      email: "learner@example.com",
      organizationId: 1,
    });

    expect(auth.registerUser).toHaveBeenCalledWith(
      1,
      "learner",
      "learner@example.com"
    );
  });

  it("propagates duplicate registration from AuthService", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(true);
    auth.registerUser.mockRejectedValue(
      new ConflictException("Email or username already in use")
    );

    await expect(
      controller.registerUser({
        username: "learner",
        email: "learner@example.com",
        organizationId: 1,
      })
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it("rejects a login request without a username", async () => {
    await expect(
      controller.requestLoginCode({ email: "learner@example.com" })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects a login request without an email", async () => {
    await expect(
      controller.requestLoginCode({ username: "learner" })
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it("rejects an invalid login email", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(false);

    await expect(
      controller.requestLoginCode({
        username: "learner",
        email: "bad",
      })
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(auth.requestLoginCode).not.toHaveBeenCalled();
  });

  it("asks AuthService for a code and gives the same answer in every case", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(true);
    auth.requestLoginCode.mockResolvedValue(undefined);

    await expect(
      controller.requestLoginCode({
        username: "learner",
        email: "learner@example.com",
      })
    ).resolves.toEqual({ message: LOGIN_CODE_SENT_MESSAGE });
    expect(auth.requestLoginCode).toHaveBeenCalledWith(
      "learner@example.com",
      "learner"
    );
  });

  it("rejects verification without a code", async () => {
    await expect(controller.verifyLoginCode({})).rejects.toBeInstanceOf(
      BadRequestException
    );
  });

  it("returns a token for a verified login code", async () => {
    verificationService.findLoginUser.mockResolvedValue(storedUser);
    verificationService.verifyPin.mockResolvedValue(true);
    jwt.sign.mockReturnValue("test-token");

    await expect(
      controller.verifyLoginCode({
        email: "learner@example.com",
        username: "learner",
        verificationCode: "123456",
      })
    ).resolves.toEqual({
      message: "Login successful!",
      token: "test-token",
    });
    expect(verificationService.verifyPin).toHaveBeenCalledWith(
      "learner@example.com",
      "123456"
    );
    expect(jwt.sign).toHaveBeenCalledWith({
      email: "learner@example.com",
      username: "learner",
    });
  });

  it("rejects an invalid login code", async () => {
    verificationService.findLoginUser.mockResolvedValue(storedUser);
    verificationService.verifyPin.mockResolvedValue(false);

    await expect(
      controller.verifyLoginCode({
        email: "learner@example.com",
        username: "learner",
        verificationCode: "654321",
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("rejects a username that does not own the email, without using the code", async () => {
    verificationService.findLoginUser.mockResolvedValue(undefined);

    await expect(
      controller.verifyLoginCode({
        email: "learner@example.com",
        username: "someone-else",
        verificationCode: "123456",
      })
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verificationService.verifyPin).not.toHaveBeenCalled();
    expect(jwt.sign).not.toHaveBeenCalled();
  });

  it("rejects a verification request without an email or username", async () => {
    await expect(
      controller.verifyLoginCode({ verificationCode: "123456" })
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(verificationService.findLoginUser).not.toHaveBeenCalled();
  });

  it("normalizes the email and signs the token with the stored account values", async () => {
    verificationService.findLoginUser.mockResolvedValue({
      email_address: "Learner@Example.com",
      profile_name: "learner",
    });
    verificationService.verifyPin.mockResolvedValue(true);
    jwt.sign.mockReturnValue("test-token");

    await controller.verifyLoginCode({
      email: "  LEARNER@example.com ",
      username: "learner",
      verificationCode: "123456",
    });

    expect(verificationService.verifyPin).toHaveBeenCalledWith(
      "learner@example.com",
      "123456"
    );
    expect(jwt.sign).toHaveBeenCalledWith({
      email: "Learner@Example.com",
      username: "learner",
    });
  });

  it("normalizes the email before asking for a login code", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(true);

    await controller.requestLoginCode({
      username: "learner",
      email: "  Learner@Example.COM ",
    });

    expect(auth.requestLoginCode).toHaveBeenCalledWith(
      "learner@example.com",
      "learner"
    );
  });

  it("stores a normalized email at registration", async () => {
    jest.spyOn(emailValidation, "validateEmail").mockReturnValue(true);
    auth.registerUser.mockResolvedValue(undefined);

    await controller.registerUser({
      username: "learner",
      email: " Learner@Example.com",
      organizationId: 1,
    });

    expect(auth.registerUser).toHaveBeenCalledWith(
      1,
      "learner",
      "learner@example.com"
    );
  });
});
