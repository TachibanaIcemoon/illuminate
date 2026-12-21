import assert from "node:assert/strict";
import { setTimeout as delay } from "node:timers/promises";

// Open the same disclosure as a pointer user, without navigating via hidden buttons.
export async function revealToolbox(window, pages) {
  const run = (fn, arg) => window.webContents.executeJavaScript(
    "(" + fn + ")(" + JSON.stringify(arg ?? null) + ")", true,
  );
  const open = async selector => {
    const found = await run(q => {
      const button = document.querySelector(q);
      if (!button || button.closest("[inert]") || !button.checkVisibility()) return false;
      if (button.getAttribute("aria-expanded") !== "true") {
        button.scrollIntoView({ block: "nearest" });
        button.click();
      }
      return true;
    }, selector);
    assert(found, "Unavailable toolbox control " + selector);
    for (let i = 0; i < 60; i++) {
      if (await run(q => document.querySelector(q)?.getAttribute("aria-expanded") === "true", selector)) return;
      await delay(40);
    }
    throw Error("Could not expand " + selector);
  };
  if(await run(()=>!!document.querySelector('[data-edge-trigger="navigation"]'))) {
    await open('[data-edge-trigger="navigation"]');
    await delay(320);
  }
  await open(".toolbox-trigger");
  assert(await run(() => !document.querySelector(".quick-find") && !document.querySelector("#sidebar-tools").inert));
  if (pages) await open('[data-skill-toggle="' + pages + '"]');
}
