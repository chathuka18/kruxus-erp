// dev helper: run suites against a server already listening on KRUXUS_URL
import { Api } from "./kit.js";
const api = new Api(process.env.KRUXUS_URL || "http://127.0.0.1:8090");
const host = await api.login(process.env.KRUXUS_EMAIL, process.env.KRUXUS_PASSWORD);
let bad = 0;
for (const s of process.argv.slice(2)) {
  const m = await import(`./${s}.js`);
  const fn = Object.values(m).find((f) => typeof f === "function" && /^run/.test(f.name));
  const b = await fn(api, host, { log: process.env.QUIET ? (l) => l.startsWith(" FAIL") && console.log(l) : console.log });
  console.log(`== ${b.suite}: ${b.rows.length - b.failed.length}/${b.rows.length} passed; ${api.calls} calls, slowest ${api.slowest.ms} ms ${api.slowest.what}`); bad += b.failed.length;
}
