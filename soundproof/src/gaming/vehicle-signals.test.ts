import assert from "node:assert/strict";
import { test } from "node:test";
import { VehicleSignals } from "./vehicle-signals";

const scope = "guild/channel/match";

test("vehicle instructions require crew opt-in and driver acknowledgement", () => {
  let now = 1000;
  const signals = new VehicleSignals(() => now);
  assert.throws(() => signals.signal(scope, "infantry", "one", "vehicle-a", "go"), /joined infantry/);
  signals.join(scope, "driver", "driver", "vehicle-a");
  signals.join(scope, "infantry", "infantry");
  assert.equal(signals.signal(scope, "infantry", "one", "vehicle-a", "rally", { x: 10, y: 8 }).state, "pending");
  assert.throws(() => signals.signal(scope, "infantry", "two", "vehicle-a", "left"), /current vehicle instruction/);
  assert.equal(signals.acknowledge(scope, "driver", "vehicle-a").state, "acknowledged");
});

test("multiple vehicles have isolated pending instructions and disambiguated actions", () => {
  const signals = new VehicleSignals(() => 2000);
  signals.join(scope, "driver-a", "driver", "vehicle-a");
  signals.join(scope, "driver-b", "driver", "vehicle-b");
  signals.join(scope, "infantry", "infantry");
  signals.signal(scope, "infantry", "one", "vehicle-a", "left");
  signals.signal(scope, "infantry", "two", "vehicle-b", "right");
  assert.equal(signals.status(scope).vehicles.length, 2);
  assert.throws(() => signals.cancel(scope, "infantry"), /specific vehicle/);
  assert.equal(signals.cancel(scope, "infantry", "vehicle-a").signal, "left");
  assert.equal(signals.status(scope).vehicles.find(vehicle => vehicle.vehicle === "vehicle-b")?.instruction?.state, "pending");
});

test("ordinary signals do not queue and emergency stop supersedes only ordinary work", () => {
  const signals = new VehicleSignals(() => 3000);
  signals.join(scope, "driver", "driver", "vehicle-a");
  signals.join(scope, "infantry", "infantry");
  signals.signal(scope, "infantry", "one", "vehicle-a", "left");
  const emergency = signals.signal(scope, "infantry", "two", "vehicle-a", "emergency-stop");
  assert.equal(emergency.emergency, true);
  assert.equal(signals.status(scope).vehicles[0].instruction?.signal, "emergency-stop");
  assert.throws(() => signals.signal(scope, "infantry", "three", "vehicle-a", "emergency-stop"), /current vehicle instruction/);
});

test("cancel rights, expiry, role isolation, and bounded vehicles fail safely", () => {
  let now = 4000;
  const signals = new VehicleSignals(() => now);
  signals.join(scope, "driver", "driver", "vehicle-a");
  assert.throws(() => signals.join(scope, "driver", "driver", "vehicle-b"), /current vehicle/);
  signals.join(scope, "infantry", "infantry");
  signals.signal(scope, "infantry", "one", "vehicle-a", "hold");
  assert.throws(() => signals.cancel(scope, "outsider", "vehicle-a"), /sender or its driver/);
  now += 120001;
  assert.equal(signals.status(scope).vehicles[0].instruction?.state, "cancelled");
  assert.throws(() => signals.cancel(scope, "infantry", "vehicle-a"), /cancel a pending instruction/);
  for (let index = 1; index < 8; index++) signals.join(scope, `driver-${index}`, "driver", `vehicle-${index}`);
  assert.throws(() => signals.join(scope, "ninth", "driver", "vehicle-nine"), /eight vehicles/);
  assert.equal(signals.leave(scope, "driver"), "Vehicle signaling role removed.");
  assert.equal(signals.status(scope).vehicles.find(vehicle => vehicle.vehicle === "vehicle-a")?.driverAssigned, false);
});
