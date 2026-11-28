const on = !process.env.NO_COLOR && process.stdout.isTTY !== false;
const c = (code: number) => (s: string) => (on ? `\x1b[${code}m${s}\x1b[0m` : s);
export const dim = c(2), bold = c(1), red = c(31), green = c(32), yellow = c(33), cyan = c(36);

export interface Logger {
  tool(name: string, args: unknown, reply: Record<string, any>): void;
  info(msg: string): void;
}

export const consoleLogger: Logger = {
  info: (m) => console.log(dim(m)),
  tool(name, args, reply) {
    console.log(`${cyan("  tool")} ${bold(name)} ${dim(JSON.stringify(args))}`);
    if (reply.ok === true) {
      const r = reply.result ?? {};
      const what = r.order_id ? `order ${r.order_id}, ${r.total_inr}`
        : r.count !== undefined ? `${r.count} product(s)`
        : r.remaining_inr ? `${r.remaining_inr} left today` : "ok";
      console.log(`       ${green("ALLOWED")} ${dim(what)}`);
    } else if (reply.reason === "pending_approval") {
      console.log(`       ${yellow("PENDING")} ${reply.detail ?? ""}`);
    } else {
      console.log(`       ${red("BLOCKED")} ${bold(String(reply.reason))} ${dim(reply.detail ?? "")}`);
    }
  },
};
