import { Test } from "@nestjs/testing";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ConflictException, Logger } from "@nestjs/common";
import bcrypt from "bcryptjs";
import {
  LOGIN_CODE_TTL_MINUTES,
  MAX_LOGIN_CODES_PER_WINDOW,
} from "../auth/login-code.constants";
import { UserRepository } from "../database/repositories/user.repository";
import { EmailOtpRepository } from "../database/repositories/email-otp.repository";
import * as pinGenerator from "../utils/pinGenerator";
import { AuthService } from "./auth.service";
import { MailService } from "./mail.service";
import { VerificationService } from "./verification.service";

const asyncMock = () => jest.fn<(...args: unknown[]) => Promise<unknown>>();

describe("AuthService", () => {
  const users = { exists: asyncMock(), create: asyncMock() };
  const emailOtps = { save: asyncMock(), countCreatedSince: asyncMock() };
  const verification = { verifyUser: asyncMock() };
  const mail = { sendLoginCode: asyncMock() };
  let service: AuthService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        AuthService,
        { provide: UserRepository, useValue: users },
        { provide: EmailOtpRepository, useValue: emailOtps },
        { provide: VerificationService, useValue: verification },
        { provide: MailService, useValue: mail },
      ],
    }).compile();
    service = module.get(AuthService);
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
    jest.spyOn(Logger.prototype, "error").mockImplementation(() => {});
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it("creates a user if the username and email are available", async () => {
    users.exists.mockResolvedValue(false);
    users.create.mockResolvedValue(undefined);

    await expect(
      service.registerUser(1, "learner", "learner@example.com")
    ).resolves.toBeUndefined();
    expect(users.create).toHaveBeenCalledWith(
      1,
      "learner",
      "learner@example.com"
    );
  });

  it("rejects duplicate usernames or emails", async () => {
    users.exists.mockResolvedValue(true);

    await expect(
      service.registerUser(1, "learner", "learner@example.com")
    ).rejects.toBeInstanceOf(ConflictException);
    expect(users.create).not.toHaveBeenCalled();
  });

  describe("requestLoginCode", () => {
    beforeEach(() => {
      verification.verifyUser.mockResolvedValue(true);
      emailOtps.countCreatedSince.mockResolvedValue(0);
      jest.spyOn(pinGenerator, "generatePin").mockReturnValue("123456");
      jest.spyOn(bcrypt, "hash").mockResolvedValue("hashed-pin" as never);
    });

    it("saves a hashed code valid for 10 minutes and emails the code", async () => {
      await service.requestLoginCode("learner@example.com", "learner");

      expect(verification.verifyUser).toHaveBeenCalledWith(
        "learner@example.com",
        "learner"
      );
      expect(emailOtps.save).toHaveBeenCalledWith(
        "learner@example.com",
        "hashed-pin",
        expect.any(Date),
        expect.any(Date)
      );
      const [, , validUntil, createdAt] = emailOtps.save.mock.calls[0] as [
        string,
        string,
        Date,
        Date,
      ];
      expect(validUntil.getTime() - createdAt.getTime()).toBe(
        LOGIN_CODE_TTL_MINUTES * 60 * 1000
      );
      expect(mail.sendLoginCode).toHaveBeenCalledWith(
        "learner@example.com",
        "123456"
      );
    });

    it("does nothing when the username and email do not match", async () => {
      verification.verifyUser.mockResolvedValue(false);

      await expect(
        service.requestLoginCode("learner@example.com", "someone-else")
      ).resolves.toBeUndefined();
      expect(emailOtps.save).not.toHaveBeenCalled();
      expect(mail.sendLoginCode).not.toHaveBeenCalled();
    });

    it("sends no new code once the email reached its limit", async () => {
      emailOtps.countCreatedSince.mockResolvedValue(MAX_LOGIN_CODES_PER_WINDOW);

      await expect(
        service.requestLoginCode("learner@example.com", "learner")
      ).resolves.toBeUndefined();
      expect(emailOtps.save).not.toHaveBeenCalled();
      expect(mail.sendLoginCode).not.toHaveBeenCalled();
    });

    it("does not fail or log the code when the email cannot be sent", async () => {
      mail.sendLoginCode.mockRejectedValue(new Error("SMTP down"));

      const errorLog = jest
        .spyOn(Logger.prototype, "error")
        .mockImplementation(() => {});

      await expect(
        service.requestLoginCode("learner@example.com", "learner")
      ).resolves.toBeUndefined();

      const errorLogs = errorLog.mock.calls;
      expect(errorLogs).toEqual([
        ["Could not send the login email: SMTP down"],
      ]);
      expect(JSON.stringify(errorLogs)).not.toContain("123456");
    });
  });
});
