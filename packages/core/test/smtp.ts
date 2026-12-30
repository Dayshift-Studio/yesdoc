import { createServer, type Server } from "node:net";

/** A tiny SMTP server: no TLS, takes one message per connection and keeps it. */
export async function smtpServer(options: { host?: string; auth?: boolean; refuse?: boolean } = {}) {
  const got: { from: string; to: string[]; auth?: string; data: string }[] = [];
  const server: Server = createServer((socket) => {
    const current = { from: "", to: [] as string[], auth: undefined as string | undefined, data: "" };
    let inData = false;
    let buffer = "";
    socket.setEncoding("utf8");
    socket.write("220 test ESMTP\r\n");
    socket.on("error", () => {});
    socket.on("data", (chunk: string) => {
      buffer += chunk;
      for (;;) {
        if (inData) {
          const end = buffer.indexOf("\r\n.\r\n");
          if (end < 0) return;
          current.data = buffer.slice(0, end);
          buffer = buffer.slice(end + 5);
          inData = false;
          got.push({ ...current });
          socket.write("250 queued\r\n");
          continue;
        }
        const eol = buffer.indexOf("\r\n");
        if (eol < 0) return;
        const line = buffer.slice(0, eol);
        buffer = buffer.slice(eol + 2);
        const verb = line.split(" ")[0]!.toUpperCase();
        if (verb === "EHLO") socket.write(options.auth ? "250-test\r\n250 AUTH PLAIN\r\n" : "250 test\r\n");
        else if (verb === "AUTH") {
          current.auth = Buffer.from(line.split(" ")[2] ?? "", "base64").toString();
          socket.write("235 ok\r\n");
        } else if (verb === "MAIL") {
          current.from = line;
          socket.write("250 ok\r\n");
        } else if (verb === "RCPT") {
          if (options.refuse) socket.write("550 no such user\r\n");
          else {
            current.to.push(line);
            socket.write("250 ok\r\n");
          }
        } else if (verb === "DATA") {
          inData = true;
          socket.write("354 go\r\n");
        } else if (verb === "QUIT") socket.end("221 bye\r\n");
        else if (verb === "RSET" || verb === "NOOP") socket.write("250 ok\r\n");
        else socket.write("502 not implemented\r\n");
      }
    });
  });
  const host = options.host ?? "127.0.0.1";
  await new Promise<void>((resolve) => server.listen(0, host, resolve));
  const { port } = server.address() as { port: number };
  return { got, port, host, close: () => new Promise((resolve) => server.close(resolve)) };
}
