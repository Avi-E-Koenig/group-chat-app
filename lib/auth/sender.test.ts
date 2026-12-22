import { afterEach, describe, expect, it, vi } from "vitest";
import { alreadySignedUp, finishSignUp, newPassword } from "./emails.ts";
import { createSender, readSenderSettings } from "./sender.ts";
import { catchMail } from "./mail-catcher.ts";

const complete = {
  SMTP_HOST: "smtp.example",
  SMTP_USER: "usuals",
  SMTP_PASSWORD: "hunter2",
  EMAIL_FROM: "hello@usuals.example",
};

describe("readSenderSettings", () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  afterEach(() => log.mockClear());

  it("reads complete settings, on port 465 unless told otherwise", () => {
    expect(readSenderSettings(complete)).toEqual({
      host: "smtp.example",
      port: 465,
      login: { user: "usuals", pass: "hunter2" },
      from: "hello@usuals.example",
    });
    expect(readSenderSettings({ ...complete, SMTP_PORT: "2465" })?.port).toBe(2465);
    expect(log).not.toHaveBeenCalled();
  });

  it("is quiet about no settings at all, and names what a half-finished setup misses", () => {
    expect(readSenderSettings({ SMTP_HOST: "" })).toBeNull();
    expect(log).not.toHaveBeenCalled();
    expect(readSenderSettings({ ...complete, SMTP_USER: "", EMAIL_FROM: undefined })).toBeNull();
    expect(log).toHaveBeenCalledWith("Email isn't set up. Missing: SMTP_USER, EMAIL_FROM");
    expect(readSenderSettings({ ...complete, SMTP_PORT: "smtp" })).toBeNull();
    expect(JSON.stringify(log.mock.calls)).not.toContain("hunter2");
  });

  it("needs no login for a mail catcher on this machine", () => {
    expect(readSenderSettings({ SMTP_HOST: "localhost", EMAIL_FROM: "a@b.example" })?.login).toBeNull();
  });
});

describe("createSender", () => {
  const url = "https://usuals.example/choose-password?next=%2Fjoin%2F0&x=1#token=abc";

  it("delivers the text and the HTML, with the link whole in both", async () => {
    const catcher = await catchMail();
    try {
      const send = createSender({ host: "127.0.0.1", port: catcher.port, login: null, from: "hello@usuals.example" });
      await send(finishSignUp("ann@example.com", url));
      await send(newPassword("ben@example.com", url));
      await send(alreadySignedUp("cat@example.com", { signIn: url, forgot: url }));
      expect(catcher.mails.map(({ to }) => to)).toEqual(["ann@example.com", "ben@example.com", "cat@example.com"]);
      for (const { from, text, html } of catcher.mails) {
        expect(from).toBe('"Usuals" <hello@usuals.example>');
        expect(text).toContain(`\n${url}\n`);
        expect(html).toContain(`href="${url.replace("&", "&amp;")}"`);
      }
    } finally {
      await catcher.close();
    }
  });

  it("never sends the password over an open connection", async () => {
    // Not one of the names that count as this machine, though it is.
    const catcher = await catchMail(0, "127.0.0.2");
    try {
      const login = { user: "usuals", pass: "hunter2" };
      const send = createSender({ host: "127.0.0.2", port: catcher.port, login, from: "hello@usuals.example" });
      await expect(send(finishSignUp("ann@example.com", url))).rejects.toThrow(/STARTTLS|TLS/);
      expect(catcher.mails).toEqual([]);
    } finally {
      await catcher.close();
    }
  });
});
