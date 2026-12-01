import { createApp } from "./create-app";
import request, { Response } from "supertest";
import { pool } from "../src/config/db";
import { INestApplication } from "@nestjs/common";
import { JwtService } from "@nestjs/jwt";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  jest,
} from "@jest/globals";
import {
  LOGIN_CODE_SENT_MESSAGE,
  LOGIN_REQUESTS_PER_MINUTE,
  MAX_LOGIN_CODE_ATTEMPTS,
  MAX_LOGIN_CODES_PER_WINDOW,
} from "../src/auth/login-code.constants";
import { MailService } from "../src/services/mail.service";

const EMAIL = "tester10@turva.back.fi";
const USERNAME = "testerAccount1";

let app: INestApplication;
let sendLoginCode: jest.SpiedFunction<MailService["sendLoginCode"]>;

const login = (body: Record<string, unknown>): Promise<Response> =>
  request(app.getHttpServer()).post("/api/auth/login").send(body);

const verify = (body: Record<string, unknown>): Promise<Response> =>
  request(app.getHttpServer()).post("/api/auth/verify").send(body);

/** Requests a login code and returns the code that would have been emailed. */
const requestCode = async (): Promise<string> => {
  const res = await login({ email: EMAIL, username: USERNAME });
  expect(res.status).toBe(200);
  const lastCall = sendLoginCode.mock.calls.at(-1);
  if (!lastCall) throw new Error("No login email was sent");
  return lastCall[1];
};

/** Any 6-digit code other than the given one. */
const otherCode = (code: string): string =>
  String(((Number(code) - 100000 + 1) % 900000) + 100000);

beforeAll(async () => {
  app = await createApp();
  await pool.query(
    `INSERT INTO TurvaUser (organization_id, profile_name, email_address)
     VALUES (1, $1, $2)
     ON CONFLICT DO NOTHING`,
    [USERNAME, EMAIL]
  );
});

beforeEach(async () => {
  // No real email is sent: the test reads the code from this spy instead
  sendLoginCode = jest
    .spyOn(app.get(MailService), "sendLoginCode")
    .mockResolvedValue(undefined);
  // Start every test with no codes, so the per-email limit does not carry over
  await pool.query("DELETE FROM email_otps WHERE email = $1", [EMAIL]);
});

afterEach(() => {
  jest.restoreAllMocks();
});

afterAll(async () => {
  await pool.query("DELETE FROM email_otps WHERE email = $1", [EMAIL]);
  await app.close();
});

describe("GET /api/ping", () => {
  it("should return pong", async () => {
    const res: Response = await request(app.getHttpServer()).get("/api/ping");
    expect(res.statusCode).toBe(200);
    expect(res.text).toBe("pong");
  });
});

describe("POST /api/auth/login", () => {
  it("should fail without email", async () => {
    const res = await login({ username: "tester" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("No email address received");
  });

  it("should fail without username", async () => {
    const res = await login({ email: "tester@turva.back.fi" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("No username received");
  });

  it("should fail with invalid email domain", async () => {
    const res = await login({ email: "tester@test.com", username: "tester" });

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("Email address is not valid");
  });

  it("emails a 6-digit code for a matching username and email", async () => {
    const res = await login({ email: EMAIL, username: USERNAME });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe(LOGIN_CODE_SENT_MESSAGE);
    expect(sendLoginCode).toHaveBeenCalledWith(
      EMAIL,
      expect.stringMatching(/^\d{6}$/)
    );
  });

  it("gives the same answer for an unknown account, without sending a code", async () => {
    const res = await login({
      email: "nobody@turva.back.fi",
      username: "nobody",
    });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe(LOGIN_CODE_SENT_MESSAGE);
    expect(sendLoginCode).not.toHaveBeenCalled();
  });

  it("gives the same answer when the username does not own the email", async () => {
    const res = await login({ email: EMAIL, username: "someone-else" });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe(LOGIN_CODE_SENT_MESSAGE);
    expect(sendLoginCode).not.toHaveBeenCalled();
  });

  it("stops sending codes to an email after the limit, with the same answer", async () => {
    for (let i = 0; i < MAX_LOGIN_CODES_PER_WINDOW; i++) {
      await requestCode();
    }
    expect(sendLoginCode).toHaveBeenCalledTimes(MAX_LOGIN_CODES_PER_WINDOW);

    const res = await login({ email: EMAIL, username: USERNAME });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe(LOGIN_CODE_SENT_MESSAGE);
    expect(sendLoginCode).toHaveBeenCalledTimes(MAX_LOGIN_CODES_PER_WINDOW);
  });

  it("does not store the code in clear text", async () => {
    const code = await requestCode();

    const { rows } = await pool.query(
      "SELECT otp_code FROM email_otps WHERE email = $1",
      [EMAIL]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].otp_code).not.toBe(code);
    expect(rows[0].otp_code).not.toContain(code);
  });

  it("keeps the per-email limit when requests arrive at the same time", async () => {
    const parallelRequests = MAX_LOGIN_CODES_PER_WINDOW + 3;

    const responses = await Promise.all(
      Array.from({ length: parallelRequests }, () =>
        login({ email: EMAIL, username: USERNAME })
      )
    );

    expect(responses.map((res) => res.status)).toEqual(
      Array(parallelRequests).fill(200)
    );
    expect(sendLoginCode).toHaveBeenCalledTimes(MAX_LOGIN_CODES_PER_WINDOW);
    const { rows } = await pool.query(
      "SELECT count(*)::int AS codes FROM email_otps WHERE email = $1",
      [EMAIL]
    );
    expect(rows[0].codes).toBe(MAX_LOGIN_CODES_PER_WINDOW);
  });

  it("does not count codes that could not be emailed", async () => {
    sendLoginCode.mockRejectedValue(new Error("SMTP down"));
    for (let i = 0; i < MAX_LOGIN_CODES_PER_WINDOW; i++) {
      expect((await login({ email: EMAIL, username: USERNAME })).status).toBe(
        200
      );
    }
    const { rows } = await pool.query(
      "SELECT count(*)::int AS codes FROM email_otps WHERE email = $1",
      [EMAIL]
    );
    expect(rows[0].codes).toBe(0);

    // Once the email service works again, the user can still get a code
    sendLoginCode.mockResolvedValue(undefined);
    const code = await requestCode();
    const res = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: code,
    });
    expect(res.status).toBe(200);
  });

  it("deletes the email's codes that expired before the limit window", async () => {
    await pool.query(
      `INSERT INTO email_otps (email, otp_code, valid_until, created_at)
       VALUES ($1, 'old-hash', now() - interval '1 day', now() - interval '1 day')`,
      [EMAIL]
    );

    await requestCode();

    const { rows } = await pool.query(
      "SELECT otp_code FROM email_otps WHERE email = $1",
      [EMAIL]
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].otp_code).not.toBe("old-hash");
  });

  it("accepts an email with other letter case or surrounding spaces", async () => {
    const res = await login({
      email: `  ${EMAIL.toUpperCase()} `,
      username: USERNAME,
    });

    expect(res.status).toBe(200);
    expect(sendLoginCode).toHaveBeenCalledWith(
      EMAIL,
      expect.stringMatching(/^\d{6}$/)
    );
  });
});

describe("POST /api/auth/verify", () => {
  it("accepts an email with other letter case and puts the stored email in the token", async () => {
    const code = await requestCode();

    const res = await verify({
      email: ` ${EMAIL.toUpperCase()}`,
      username: USERNAME,
      verificationCode: code,
    });

    expect(res.status).toBe(200);
    expect(app.get(JwtService).decode(res.body.token)).toMatchObject({
      email: EMAIL,
      username: USERNAME,
    });
  });

  it("should fail without a code", async () => {
    const res = await verify({});

    expect(res.status).toBe(400);
    expect(res.body.error).toBe("No verification code received.");
  });

  it("should fail with a wrong code", async () => {
    const code = await requestCode();

    const res = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: otherCode(code),
    });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Code is invalid.");
  });

  it("returns a token for the right code", async () => {
    const code = await requestCode();

    const res = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: code,
    });

    expect(res.status).toBe(200);
    expect(res.body.message).toBe("Login successful!");
    expect(typeof res.body.token).toBe("string");
  });

  it("accepts a code only once", async () => {
    const code = await requestCode();
    const body = { email: EMAIL, username: USERNAME, verificationCode: code };

    expect((await verify(body)).status).toBe(200);
    const second = await verify(body);

    expect(second.status).toBe(401);
    expect(second.body.error).toBe("Code is invalid.");
  });

  it("only accepts the latest code sent to the email", async () => {
    const firstCode = await requestCode();
    const latestCode = await requestCode();
    if (firstCode === latestCode) return; // 1 in 900,000 chance

    const res = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: firstCode,
    });

    expect(res.status).toBe(401);
  });

  it(`blocks a code after ${MAX_LOGIN_CODE_ATTEMPTS} wrong tries`, async () => {
    const code = await requestCode();
    const wrong = { email: EMAIL, username: USERNAME };

    for (let i = 0; i < MAX_LOGIN_CODE_ATTEMPTS; i++) {
      const res = await verify({ ...wrong, verificationCode: otherCode(code) });
      expect(res.status).toBe(401);
    }
    const res = await verify({ ...wrong, verificationCode: code });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Code is invalid.");
  });

  it("rejects an expired code", async () => {
    const code = await requestCode();
    await pool.query(
      "UPDATE email_otps SET valid_until = valid_until - interval '11 minutes' WHERE email = $1",
      [EMAIL]
    );

    const res = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: code,
    });

    expect(res.status).toBe(401);
  });

  it("rejects the right code with a username that does not own the email", async () => {
    const code = await requestCode();

    const res = await verify({
      email: EMAIL,
      username: "someone-else",
      verificationCode: code,
    });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Code is invalid.");

    // The code was not used up and still works for the real account
    const retry = await verify({
      email: EMAIL,
      username: USERNAME,
      verificationCode: code,
    });
    expect(retry.status).toBe(200);
  });

  it("rejects the right code with another email", async () => {
    const code = await requestCode();

    const res = await verify({
      email: "tester2@turva.back.fi",
      username: "testuser",
      verificationCode: code,
    });

    expect(res.status).toBe(401);
    expect(res.body.error).toBe("Code is invalid.");
  });
});

describe("Rate limit on the auth routes", () => {
  beforeAll(() => {
    process.env.THROTTLE_IN_TESTS = "true";
  });

  afterAll(() => {
    delete process.env.THROTTLE_IN_TESTS;
  });

  it(`answers 429 after ${LOGIN_REQUESTS_PER_MINUTE} login requests in a minute from one address`, async () => {
    const body = { email: "nobody@turva.back.fi", username: "nobody" };
    for (let i = 0; i < LOGIN_REQUESTS_PER_MINUTE; i++) {
      expect((await login(body)).status).toBe(200);
    }

    const res = await login(body);

    expect(res.status).toBe(429);
  });
});
