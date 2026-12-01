import { Test } from "@nestjs/testing";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { ForbiddenException } from "@nestjs/common";
import bcrypt from "bcryptjs";
import { MAX_LOGIN_CODE_ATTEMPTS } from "../auth/login-code.constants";
import { EmailOtpRepository } from "../database/repositories/email-otp.repository";
import { UserRepository } from "../database/repositories/user.repository";
import { VerificationService } from "./verification.service";

describe("VerificationService", () => {
  const users = {
    findAdmin: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    findByUsername: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
  const emailOtps = {
    findLatestByEmail: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    reserveAttempt: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
    markUsed: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
  };
  let service: VerificationService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        VerificationService,
        { provide: UserRepository, useValue: users },
        { provide: EmailOtpRepository, useValue: emailOtps },
      ],
    }).compile();

    service = module.get(VerificationService);
  });

  afterEach(() => {
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it("verifies the matching user through UserRepository", async () => {
    users.findByUsername.mockResolvedValue({
      profile_name: "learner",
      email_address: "learner@example.com",
    });

    await expect(
      service.verifyUser("learner@example.com", "learner")
    ).resolves.toBe(true);
    expect(users.findByUsername).toHaveBeenCalledWith("learner");
  });

  it("matches the email without case or surrounding spaces and returns the stored values", async () => {
    users.findByUsername.mockResolvedValue({
      profile_name: "learner",
      email_address: "Learner@Example.com",
    });

    await expect(
      service.findLoginUser(" learner@example.COM ", "learner")
    ).resolves.toEqual({
      profile_name: "learner",
      email_address: "Learner@Example.com",
    });
  });

  it("rejects a user whose email does not match", async () => {
    users.findByUsername.mockResolvedValue({
      profile_name: "learner",
      email_address: "other@example.com",
    });

    await expect(
      service.verifyUser("learner@example.com", "learner")
    ).resolves.toBe(false);
  });

  describe("verifyPin", () => {
    it("rejects a code that is not 6 digits without using an attempt", async () => {
      await expect(
        service.verifyPin("learner@example.com", "12ab")
      ).resolves.toBe(false);
      expect(emailOtps.findLatestByEmail).not.toHaveBeenCalled();
    });

    it("returns false when no code was sent to the email", async () => {
      emailOtps.findLatestByEmail.mockResolvedValue(undefined);

      await expect(
        service.verifyPin("learner@example.com", "123456")
      ).resolves.toBe(false);
      expect(emailOtps.findLatestByEmail).toHaveBeenCalledWith(
        "learner@example.com"
      );
    });

    it("does not compare a code that is used, expired or out of attempts", async () => {
      emailOtps.findLatestByEmail.mockResolvedValue({ otp_id: 7 });
      emailOtps.reserveAttempt.mockResolvedValue(undefined);
      const compare = jest.spyOn(bcrypt, "compare");

      await expect(
        service.verifyPin("learner@example.com", "123456")
      ).resolves.toBe(false);
      expect(emailOtps.reserveAttempt).toHaveBeenCalledWith(
        7,
        MAX_LOGIN_CODE_ATTEMPTS,
        expect.any(Date)
      );
      expect(compare).not.toHaveBeenCalled();
    });

    it("keeps a wrong code unused", async () => {
      emailOtps.findLatestByEmail.mockResolvedValue({ otp_id: 7 });
      emailOtps.reserveAttempt.mockResolvedValue("hashed-pin");
      jest.spyOn(bcrypt, "compare").mockResolvedValue(false as never);

      await expect(
        service.verifyPin("learner@example.com", "654321")
      ).resolves.toBe(false);
      expect(emailOtps.markUsed).not.toHaveBeenCalled();
    });

    it("accepts the right code and marks it as used", async () => {
      emailOtps.findLatestByEmail.mockResolvedValue({ otp_id: 7 });
      emailOtps.reserveAttempt.mockResolvedValue("hashed-pin");
      jest.spyOn(bcrypt, "compare").mockResolvedValue(true as never);
      emailOtps.markUsed.mockResolvedValue(true);

      await expect(
        service.verifyPin("learner@example.com", "123456")
      ).resolves.toBe(true);
      expect(bcrypt.compare).toHaveBeenCalledWith("123456", "hashed-pin");
      expect(emailOtps.markUsed).toHaveBeenCalledWith(7, expect.any(Date));
    });

    it("rejects the right code when a parallel request already used it", async () => {
      emailOtps.findLatestByEmail.mockResolvedValue({ otp_id: 7 });
      emailOtps.reserveAttempt.mockResolvedValue("hashed-pin");
      jest.spyOn(bcrypt, "compare").mockResolvedValue(true as never);
      emailOtps.markUsed.mockResolvedValue(false);

      await expect(
        service.verifyPin("learner@example.com", "123456")
      ).resolves.toBe(false);
    });
  });

  it("requires an admin record for admin users", async () => {
    const user = { email: "admin@example.com", username: "admin" };
    users.findAdmin.mockResolvedValue({ user_id: 1 });

    await expect(service.verifyAdminUser(user)).resolves.toEqual(user);
    expect(users.findAdmin).toHaveBeenCalledWith("admin@example.com", "admin");

    users.findAdmin.mockResolvedValue(undefined);
    await expect(service.verifyAdminUser(user)).rejects.toBeInstanceOf(
      ForbiddenException
    );
  });
});
