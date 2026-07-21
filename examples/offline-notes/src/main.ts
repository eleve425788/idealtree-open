/**
 * Offline notes demo
 *
 * Two IdealTree edge nodes write notes independently (including while offline),
 * then synchronize when connectivity returns.
 */

import { createIdealTree, syncClients } from "@idealtree/sdk";

async function main(): Promise<void> {
  console.log("IdealTree Open — offline notes demo\n");

  const phone = createIdealTree({ nodeId: "phone" });
  const laptop = createIdealTree({ nodeId: "laptop" });

  // Phone works offline.
  phone.setOffline(true);
  await phone.put("notes", "grocery", {
    title: "Groceries",
    body: "milk, oats, coffee",
  });
  console.log("[phone] wrote note while offline");

  // Laptop stays online and writes another note.
  await laptop.put("notes", "ideas", {
    title: "Ideas",
    body: "edge-first sync with vector clocks",
  });
  console.log("[laptop] wrote note online");

  // Connectivity returns.
  phone.setOffline(false);
  console.log("\n[network] connectivity restored — syncing…");

  const [phoneResult, laptopResult] = await syncClients(phone, laptop);

  console.log("[phone] sync:", phoneResult);
  console.log("[laptop] sync:", laptopResult);

  const phoneIdeas = await phone.get("notes", "ideas");
  const laptopGrocery = await laptop.get("notes", "grocery");

  console.log("\n[phone] has laptop note:", phoneIdeas?.data);
  console.log("[laptop] has phone note:", laptopGrocery?.data);

  phone.dispose();
  laptop.dispose();
  console.log("\nDone.");
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
