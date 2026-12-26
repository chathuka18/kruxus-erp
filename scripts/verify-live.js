// Checks a running KRUXUS system, for example the live site, by entering the test
// transactions through its own API and comparing every result with the expected one.
//
//   KRUXUS_URL=https://your-site  KRUXUS_EMAIL=...  KRUXUS_PASSWORD=...  npm run verify:live
//
// Your companies are not touched: each pack works in a new tenant of its own (names
// start with va, vb, vl, vm, vp and vr), which is removed with its data as soon as it is done
// (KEEP=1 keeps it, to look at in the browser). Needs a system administrator of the main
// tenant and KRUXUS 2.7 on the site. Add pack names to run only some of them:
//   npm run verify:live -- bytefix lakrasa
import { writeFileSync } from "node:fs";
import { Api } from "./verify/kit.js";
import { runByteFix } from "./verify/bytefix.js";
import { runLakrasa } from "./verify/lakrasa.js";
import { runModules } from "./verify/modules.js";
import { runBankAuto } from "./verify/bankauto.js";
import { runAudit } from "./verify/audit.js";
import { runPlatform } from "./verify/platform.js";
const PACKS = { bytefix: ["vb", runByteFix], lakrasa: ["vl", runLakrasa], modules: ["vm", runModules], platform: ["vp", runPlatform], bank: ["vr", runBankAuto], audit: ["va", runAudit] };
const { KRUXUS_URL, KRUXUS_EMAIL, KRUXUS_PASSWORD, KEEP } = process.env;
if (!KRUXUS_URL || !KRUXUS_EMAIL || !KRUXUS_PASSWORD) { console.error("Set KRUXUS_URL, KRUXUS_EMAIL and KRUXUS_PASSWORD first."); process.exit(2); }
const pick = process.argv.slice(2).length ? process.argv.slice(2) : Object.keys(PACKS);
const api = new Api(KRUXUS_URL.replace(/\/+$/, "")), stamp = Date.now().toString(36).slice(-6), report = [];
let host, bad = 0;
try { host = await api.login(KRUXUS_EMAIL, KRUXUS_PASSWORD); } catch (e) { console.error(`Cannot sign in to ${KRUXUS_URL}: ${e.message}`); process.exit(2); }
for (const name of pick) {
  if (!PACKS[name]) { console.error(`Unknown pack ${name}. Choose from ${Object.keys(PACKS).join(", ")}.`); process.exit(2); }
  const [prefix, run] = PACKS[name], code = prefix + stamp;
  console.log(`\n${name} (tenant ${code})`);
  const b = await run(api, host, { code, log: (l) => /FAIL/.test(l) && console.log(l) });
  console.log(`${b.suite}: ${b.rows.length - b.failed.length} of ${b.rows.length} passed`);
  bad += b.failed.length; report.push(...b.rows.map((r) => ({ pack: b.suite, ...r })));
  if (KEEP) console.log(`  kept: sign in with tenant code ${code}`);
  else await api.call(host, "delete", `/tenants/${code}`).catch((e) => console.log(`  tenant ${code} was not removed: ${e.message}`));
}
const cell = (v) => `"${String(v ?? "").replace(/"/g, '""').replace(/^([=+@])/, "'$1")}"`, keys = [...new Set(report.flatMap((r) => Object.keys(r)))];
writeFileSync("verification-result.csv", "\ufeff" + [keys.join(","), ...report.map((r) => keys.map((k) => cell(typeof r[k] === "object" ? JSON.stringify(r[k]) : r[k])).join(","))].join("\r\n"));
console.log(`\n${bad ? bad + " check(s) failed" : "All " + report.length + " checks passed"}. Details: verification-result.csv`);
process.exit(bad ? 1 : 0);
