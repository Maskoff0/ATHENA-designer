import { db } from "./src/db/index";
import { garments } from "./src/db/schema";

async function main() {
  const rows = db.select().from(garments).all();
  for (const r of rows) {
    console.log(r.id);
    console.log("  name:", r.name);
    console.log("  imageKey:", r.imageKey);
    console.log("  originalKey:", r.originalKey);
    console.log("  thumbKey:", r.thumbKey);
    console.log("  status:", r.status);
  }
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
