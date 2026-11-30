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

  it("saves an OTP using Drizzle", async () => {
    mock.enqueueResults([]);
    await expect(
      repository.save(
        "learner@example.com",
        "hash",
        new Date("2030-01-01"),
        new Date("2029-12-01")
      )
    ).resolves.toBeUndefined();
    expect(mock.db.insert).toHaveBeenCalled();
  });

  it("retrieves the latest OTP for an email", async () => {
    const otp = { otp_id: 7 };
    mock.enqueueResults([otp]);
    await expect(
      repository.findLatestByEmail("learner@example.com")
    ).resolves.toEqual(otp);
    expect(mock.db.select).toHaveBeenCalled();
  });

  it("counts the codes sent to an email since a date", async () => {
    mock.enqueueResults([{ value: 2 }]);
    await expect(
      repository.countCreatedSince("learner@example.com", new Date())
    ).resolves.toBe(2);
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
