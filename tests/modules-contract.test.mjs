import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const root = process.cwd();
const app = fs.readFileSync(path.join(root, "src/App.tsx"), "utf8");

const modules = [
  "AviationModule",
  "ChatWidget",
  "CommandPalette",
  "ComplianceVerifier",
  "DeliveryModule",
  "MarineModule",
  "MarketplaceModule",
  "NotificationCenter",
  "PaymentModule",
  "RideHailingMap",
  "TerminalModule",
  "TopologyMap",
];

test("all established HUMAN OS modules remain present and exported", () => {
  for (const name of modules) {
    const file = path.join(root, "src/components", name + ".tsx");
    assert.ok(fs.existsSync(file), name + " file must remain in the project");
    const source = fs.readFileSync(file, "utf8");
    assert.match(source, new RegExp("export\\s+(?:const|function)\\s+" + name + "\\b"), name + " must keep its named export");
  }
});

test("all established modules remain wired into the main application", () => {
  for (const name of modules) {
    assert.ok(app.includes(name), name + " must remain referenced by App.tsx");
  }
});

test("core operational modules retain their component invocation points", () => {
  for (const name of ["RideHailingMap", "DeliveryModule", "MarketplaceModule", "PaymentModule", "ComplianceVerifier", "AviationModule", "MarineModule", "ChatWidget", "TerminalModule", "TopologyMap", "CommandPalette"]) {
    assert.ok(app.includes("<" + name), name + " must remain renderable from the main application");
  }
});
