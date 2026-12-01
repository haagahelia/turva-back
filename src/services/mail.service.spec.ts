import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import { Logger } from "@nestjs/common";
import nodemailer from "nodemailer";
import { MailService } from "./mail.service";

const MAIL_VARIABLES = [
  "SMTP_HOST",
  "SMTP_PORT",
  "SMTP_USER",
  "SMTP_PASS",
  "MAIL_FROM",
  "NODE_ENV",
] as const;

describe("MailService", () => {
  const savedEnv = { ...process.env };
  const sendMail = jest.fn<(...args: unknown[]) => Promise<unknown>>();

  beforeEach(() => {
    for (const name of MAIL_VARIABLES) delete process.env[name];
    sendMail.mockResolvedValue({ messageId: "message-1" });
    jest
      .spyOn(nodemailer, "createTransport")
      .mockReturnValue({ sendMail } as never);
    jest.spyOn(nodemailer, "getTestMessageUrl").mockReturnValue(false);
    jest.spyOn(Logger.prototype, "log").mockImplementation(() => {});
    jest.spyOn(Logger.prototype, "warn").mockImplementation(() => {});
  });

  afterEach(() => {
    process.env = { ...savedEnv };
    jest.clearAllMocks();
    jest.restoreAllMocks();
  });

  it("sends the code through the configured SMTP server", async () => {
    process.env.SMTP_HOST = "smtp-relay.example.com";
    process.env.SMTP_PORT = "587";
    process.env.SMTP_USER = "smtp-user";
    process.env.SMTP_PASS = "smtp-pass";
    process.env.MAIL_FROM = "Turva <turva@example.com>";

    await new MailService().sendLoginCode("learner@example.com", "123456");

    expect(nodemailer.createTransport).toHaveBeenCalledWith({
      host: "smtp-relay.example.com",
      port: 587,
      secure: false,
      auth: { user: "smtp-user", pass: "smtp-pass" },
    });
    expect(sendMail).toHaveBeenCalledWith(
      expect.objectContaining({
        from: "Turva <turva@example.com>",
        to: "learner@example.com",
        subject: "Your Turva login code",
        text: expect.stringContaining("123456"),
      })
    );
  });

  it("uses TLS from the start on port 465", async () => {
    process.env.SMTP_HOST = "smtp-relay.example.com";
    process.env.SMTP_PORT = "465";

    await new MailService().sendLoginCode("learner@example.com", "123456");

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ port: 465, secure: true })
    );
  });

  it("creates the SMTP connection settings once", async () => {
    process.env.SMTP_HOST = "smtp-relay.example.com";
    const service = new MailService();

    await service.sendLoginCode("a@example.com", "111111");
    await service.sendLoginCode("b@example.com", "222222");

    expect(nodemailer.createTransport).toHaveBeenCalledTimes(1);
    expect(sendMail).toHaveBeenCalledTimes(2);
  });

  it("falls back to an Ethereal test inbox outside production", async () => {
    jest.spyOn(nodemailer, "createTestAccount").mockResolvedValue({
      user: "test-user",
      pass: "test-pass",
      smtp: { host: "smtp.ethereal.email", port: 587, secure: false },
    } as never);
    jest
      .spyOn(nodemailer, "getTestMessageUrl")
      .mockReturnValue("https://ethereal.example/message-1");
    const infoLog = jest
      .spyOn(Logger.prototype, "log")
      .mockImplementation(() => {});

    await new MailService().sendLoginCode("learner@example.com", "123456");

    expect(nodemailer.createTransport).toHaveBeenCalledWith(
      expect.objectContaining({ host: "smtp.ethereal.email" })
    );
    expect(infoLog).toHaveBeenCalledWith(
      expect.stringContaining("https://ethereal.example/message-1")
    );
  });

  it("refuses to send in production without an SMTP server", async () => {
    process.env.NODE_ENV = "production";
    const createTestAccount = jest.spyOn(nodemailer, "createTestAccount");

    await expect(
      new MailService().sendLoginCode("learner@example.com", "123456")
    ).rejects.toThrow("SMTP_HOST is not configured");
    expect(createTestAccount).not.toHaveBeenCalled();
    expect(sendMail).not.toHaveBeenCalled();
  });
});
