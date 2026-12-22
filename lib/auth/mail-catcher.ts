import type { AddressInfo } from "node:net";
import { simpleParser } from "mailparser";
import { SMTPServer } from "smtp-server";

export type Caught = { to: string; from: string; subject: string; text: string; html: string };

/** A mail server on this machine that keeps what it gets and delivers nothing. */
export async function catchMail(port = 0, host = "127.0.0.1") {
  const mails: Caught[] = [];
  const server = new SMTPServer({
    authOptional: true,
    disabledCommands: ["STARTTLS"],
    logger: false,
    onData(stream, session, done) {
      simpleParser(stream).then(({ subject, text, html, from }) => {
        const to = session.envelope.rcptTo.map(({ address }) => address).join();
        mails.push({ to, from: from?.text ?? "", subject: subject ?? "", text: text ?? "", html: html || "" });
        done();
      }, done);
    },
  });
  await new Promise<void>((resolve) => server.listen(port, host, resolve));
  return {
    port: (server.server.address() as AddressInfo).port,
    mails,
    close: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };
}
