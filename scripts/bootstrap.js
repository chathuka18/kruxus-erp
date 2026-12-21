import { bootstrap } from "../server/setup.js";
import { close } from "../server/db.js";
try {
  await bootstrap();
  console.log(
    "Test database initialized. Sign in using BOOTSTRAP_EMAIL and BOOTSTRAP_PASSWORD.",
  );
} catch (e) {
  console.error(e.message);
  process.exitCode = 1;
} finally {
  await close();
}
