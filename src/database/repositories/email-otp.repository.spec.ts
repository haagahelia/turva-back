import { Test } from "@nestjs/testing";
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { DatabaseService } from "../database.service";
import { EmailOtpRepository } from "./email-otp.repository";
import { createDrizzleMock } from "../../../tests/support/drizzle-mock";

describe("EmailOtpRepository", () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  const mock = createDrizzleMock();
  let repository: EmailOtpRepository;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        EmailOtpRepository,
        { provide: DatabaseService, useValue: mock.database },
      ],
    }).compile();
    repository = module.get(EmailOtpRepository);
  });

  const newCode = {
    email: "learner@example.com",
    hashedPin: "hash",
    validUntil: new Date("2030-01-01T00:10:00Z"),
    createdAt: new Date("2030-01-01T00:00:00Z"),
    windowStart: new Date("2029-12-31T23:45:00Z"),
    maxPerWindow: 3,
  };

  it("locks the email, removes old codes and saves a code under the limit", async () => {
    // Results in order: lock, cleanup, count, insert
    mock.enqueueResults([], [], [{ value: 2 }], [{ otp_id: 9 }]);

    await expect(repository.createIfUnderLimit(newCode)).resolves.toBe(9);
    expect(mock.db.transaction).toHaveBeenCalledTimes(1);
    expect(mock.db.execute).toHaveBeenCalledTimes(1);
    expect(mock.db.delete).toHaveBeenCalledTimes(1);
    expect(mock.db.insert).toHaveBeenCalledTimes(1);
  });

  it("saves nothing once the email reached the limit", async () => {
    mock.enqueueResults([], [], [{ value: 3 }]);

    await expect(
      repository.createIfUnderLimit(newCode)
    ).resolves.toBeUndefined();
    expect(mock.db.insert).not.toHaveBeenCalled();
  });

  it("deletes a code by id", async () => {
    mock.enqueueResults([]);
    await expect(repository.deleteById(9)).resolves.toBeUndefined();
    expect(mock.db.delete).toHaveBeenCalled();
  });

  it("retrieves the latest OTP for an email", async () => {
    const otp = { otp_id: 7 };
    mock.enqueueResults([otp]);
    await expect(
      repository.findLatestByEmail("learner@example.com")
    ).resolves.toEqual(otp);
    expect(mock.db.select).toHaveBeenCalled();
  });

  it("returns the hash when an attempt can be used", async () => {
    mock.enqueueResults([{ otp_code: "hash" }]);
    await expect(repository.reserveAttempt(7, 5, new Date())).resolves.toBe(
      "hash"
    );
    expect(mock.db.update).toHaveBeenCalled();
  });

  it("returns undefined when the code cannot be tried", async () => {
    mock.enqueueResults([]);
    await expect(
      repository.reserveAttempt(7, 5, new Date())
    ).resolves.toBeUndefined();
  });

  it("marks a code as used only once", async () => {
    mock.enqueueResults([{ otp_id: 7 }], []);
    await expect(repository.markUsed(7, new Date())).resolves.toBe(true);
    await expect(repository.markUsed(7, new Date())).resolves.toBe(false);
  });
});
