import { spawn } from "node:child_process";
if (!process.env.MONGODB_URI) throw new Error("Set MONGODB_URI in .env first.");
if (!process.argv.includes("--reset-test-database"))
  throw new Error(
    "This command clears only kruxus_automated_test. Pass --reset-test-database to authorize that reset.",
  );
const child = spawn(
  process.execPath,
  ["--test", "--test-concurrency=1", "test/accounting.test.js"],
  {
    env: {
      ...process.env,
      KRUXUS_TEST_MONGODB_URI: process.env.MONGODB_URI,
      KRUXUS_MODEL_TEST: "0",
    },
    stdio: "inherit",
  },
);
child.on("exit", (code) => (process.exitCode = code || 0));
