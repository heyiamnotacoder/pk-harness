// A stand-in for `Rscript -e "pkharness::serve()"` that speaks the same JSON
// protocol, so the bridge's process handling can be tested without R.
//   echo   → returns its params
//   fail   → returns an error response
//   hang   → never answers
//   crash  → exits without answering
//   noisy  → prints a stray line on stdout before answering
//   pid    → returns its process id
//   worker → starts a process of its own, as R's forked workers are, writes
//            its id to the file FAKE_ENGINE_WORKERS names, and never answers
// FAKE_ENGINE_START=fail makes it exit before sending "ready"; =slow makes it
// wait 10 s before sending it.
// FAKE_ENGINE_STARTS=<file> makes it append its process id to that file as it starts.
import { spawn } from "node:child_process";
import { appendFileSync } from "node:fs";
import { createInterface } from "node:readline";

if (process.env.FAKE_ENGINE_STARTS !== undefined) {
  appendFileSync(process.env.FAKE_ENGINE_STARTS, `${String(process.pid)}\n`);
}

if (process.env.FAKE_ENGINE_START === "fail") {
  process.stderr.write("Error: there is no package called 'pkharness'\n");
  process.exit(1);
}

const send = (message: unknown) => process.stdout.write(`${JSON.stringify(message)}\n`);
const ready = () => send({ ready: { r: "4.9.9", packages: { pkharness: "0.0.1" } } });
if (process.env.FAKE_ENGINE_START === "slow") setTimeout(ready, 10_000);
else ready();

createInterface({ input: process.stdin }).on("line", (line) => {
  const { id, method, params } = JSON.parse(line) as {
    id: number;
    method: string;
    params: unknown;
  };
  switch (method) {
    case "echo":
      send({ id, result: params });
      break;
    case "fail":
      send({ id, error: { message: "PKNCA said no" } });
      break;
    case "hang":
      break;
    case "crash":
      process.stderr.write("Segmentation fault\n");
      process.exit(139);
      break;
    case "noisy":
      process.stdout.write("[1] something printed\n");
      send({ id, result: "ok" });
      break;
    case "pid":
      send({ id, result: process.pid });
      break;
    case "worker": {
      const worker = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"], {
        stdio: "ignore",
      });
      appendFileSync(process.env.FAKE_ENGINE_WORKERS ?? "", `${String(worker.pid)}\n`);
      break;
    }
  }
});
