import { Injectable, Logger } from "@nestjs/common";
import nodemailer, { Transporter } from "nodemailer";
import { LOGIN_CODE_TTL_MINUTES } from "../auth/login-code.constants";

const DEV_SENDER = "Turva <no-reply@turva.local>";

/**
 * Sends emails through the SMTP server configured with the SMTP_* variables.
 * Without SMTP_HOST, outside production, it falls back to an Ethereal test
 * inbox: emails are not delivered, but a preview link is logged.
 */
@Injectable()
export class MailService {
  private readonly logger = new Logger(MailService.name);
  private transporter?: Promise<Transporter>;

  async sendLoginCode(email: string, code: string): Promise<void> {
    const transporter = await this.getTransporter();
    const info = await transporter.sendMail({
      from: process.env.MAIL_FROM || DEV_SENDER,
      to: email,
      subject: "Your Turva login code",
      text:
        `Your Turva login code is ${code}.\n\n` +
        `It expires in ${LOGIN_CODE_TTL_MINUTES} minutes and can be used once. ` +
        "If you did not ask for this code, you can ignore this email.",
      html:
        `<p>Your Turva login code is <strong>${code}</strong>.</p>` +
        `<p>It expires in ${LOGIN_CODE_TTL_MINUTES} minutes and can be used once. ` +
        "If you did not ask for this code, you can ignore this email.</p>",
    });

    const previewUrl = nodemailer.getTestMessageUrl(info);
    if (previewUrl) {
      this.logger.log(`Ethereal preview of the login email: ${previewUrl}`);
    }
  }

  private getTransporter(): Promise<Transporter> {
    this.transporter ??= this.createTransporter().catch((err: unknown) => {
      // Try again on the next email instead of keeping a failed setup
      this.transporter = undefined;
      throw err;
    });
    return this.transporter;
  }

  private async createTransporter(): Promise<Transporter> {
    const host = process.env.SMTP_HOST;
    if (host) {
      const port = Number(process.env.SMTP_PORT) || 587;
      return nodemailer.createTransport({
        host,
        port,
        // Port 465 uses TLS from the start, 587 upgrades with STARTTLS
        secure: port === 465,
        auth: {
          user: process.env.SMTP_USER,
          pass: process.env.SMTP_PASS,
        },
      });
    }

    if (process.env.NODE_ENV === "production") {
      throw new Error("SMTP_HOST is not configured");
    }

    const account = await nodemailer.createTestAccount();
    this.logger.warn("SMTP_HOST is not set: using an Ethereal test inbox");
    return nodemailer.createTransport({
      host: account.smtp.host,
      port: account.smtp.port,
      secure: account.smtp.secure,
      auth: { user: account.user, pass: account.pass },
    });
  }
}
