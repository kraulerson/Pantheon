/**
 * Identity slice 1, Task 1 — the one place that answers "who is the user and which machine account do they use"
 * (design §10, ruling G1). Fail closed in a fixed order: the name's shape, the registry's connectable rule (TM-020),
 * the profile, then the machine's AI_Users root.
 */

import { describe, it, expect } from "vitest";
import { consoleSettingsFrom, type ConsoleSettingsResult } from "../src/console/settings.js";
import { AI_SYSTEM_FOLDER, machineAccountFor, operatorUser } from "../src/console/profile.js";
import type { DevMachine } from "../src/registry/types.js";

const AI_ROOT = "/Users/karl/AI_Users/karl";

/** The machine's REGISTERED account is `kraul`; the profile's user is `karl` — the two are different things. */
const machine = (over: Partial<DevMachine> = {}): DevMachine => ({
  id: "m-1",
  logicalName: "Mac-Mini",
  host: "192.0.2.10",
  port: 2222,
  user: "kraul",
  sshKeyHandle: "handle-1",
  provisioned: true,
  enabled: true,
  createdAt: "2026-12-22T00:00:00.000Z",
  updatedAt: "2026-12-22T00:00:00.000Z",
  ...over
});

function registryOf(...machines: readonly DevMachine[]): { readonly asked: string[]; getDevMachineByLogicalName(n: string): DevMachine | undefined } {
  const asked: string[] = [];
  return {
    asked,
    getDevMachineByLogicalName: (n: string) => {
      asked.push(n);
      return machines.find((m) => m.logicalName === n);
    }
  };
}

const WITH_PROFILE: ConsoleSettingsResult = consoleSettingsFrom(
  `{"profiles":{"karl":{"machines":{"Mac-Mini":{"aiUsersRoot":"${AI_ROOT}"}}}}}`
);
const NO_PROFILE: ConsoleSettingsResult = consoleSettingsFrom('{"machines":{"Mac-Mini":{"projectsRoot":"/Users/kraul/Projects"}}}');
const REFUSED_FILE: ConsoleSettingsResult = consoleSettingsFrom('{"profiles":[]}');

describe("machineAccountFor — the profile's account on a machine", () => {
  it("answers the profile's user, the registered account to dial, the AI_Users root and the one projects base", () => {
    const r = machineAccountFor("Mac-Mini", { registry: registryOf(machine()), settings: WITH_PROFILE });
    expect(r).toEqual({
      ok: true,
      account: {
        user: "karl",
        conn: { target: { logicalName: "Mac-Mini", host: "192.0.2.10", port: 2222, user: "kraul" }, handle: "handle-1" },
        aiUsersRoot: AI_ROOT,
        projectsBase: "/Users/karl/AI_Users/karl/Claude"
      }
    });
  });

  it("the AI system folder is Claude", () => {
    const r = machineAccountFor("Mac-Mini", { registry: registryOf(machine()), settings: WITH_PROFILE });
    expect(r.ok && r.account.projectsBase).toBe(`${AI_ROOT}/${AI_SYSTEM_FOLDER}`);
    expect(AI_SYSTEM_FOLDER).toBe("Claude");
  });

  it.each([
    ["a disabled machine", machine({ enabled: false })],
    ["an unprovisioned machine", machine({ provisioned: false })],
    ["a machine without a key handle", machine({ sshKeyHandle: "" })]
  ])("%s is 409 not_connectable (the registry's fail-closed rule)", (_label, m) => {
    const r = machineAccountFor("Mac-Mini", { registry: registryOf(m), settings: WITH_PROFILE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("not_connectable");
    expect(typeof r.body.message).toBe("string");
  });

  it("an unknown machine is 409 not_connectable", () => {
    const r = machineAccountFor("Linux-Dev", { registry: registryOf(machine()), settings: WITH_PROFILE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.status).toBe(409);
    expect(r.body.error).toBe("not_connectable");
  });

  it("a settings file without a profile is 409 no_profile", () => {
    expect(machineAccountFor("Mac-Mini", { registry: registryOf(machine()), settings: NO_PROFILE })).toEqual({
      ok: false,
      status: 409,
      body: { error: "no_profile" }
    });
  });

  it("a refused settings file is 409 no_profile", () => {
    expect(REFUSED_FILE.ok).toBe(false);
    expect(machineAccountFor("Mac-Mini", { registry: registryOf(machine()), settings: REFUSED_FILE })).toEqual({
      ok: false,
      status: 409,
      body: { error: "no_profile" }
    });
  });

  it("a connectable machine the profile has no root for is 409 no_ai_users_root", () => {
    const registry = registryOf(machine(), machine({ id: "m-2", logicalName: "Linux-Dev" }));
    expect(machineAccountFor("Linux-Dev", { registry, settings: WITH_PROFILE })).toEqual({
      ok: false,
      status: 409,
      body: { error: "no_ai_users_root" }
    });
  });

  it.each([["../x"], [""], ["Mac Mini"], ["-lab"], ["a".repeat(65)], ["Mac-Mini\n"]])(
    "the name %j is 400 unexpected machine name, and the registry is never asked",
    (name) => {
      const registry = registryOf(machine());
      expect(machineAccountFor(name, { registry, settings: WITH_PROFILE })).toEqual({
        ok: false,
        status: 400,
        body: { error: "unexpected machine name" }
      });
      expect(registry.asked).toEqual([]);
    }
  );

  it("the connectable rule is checked before the profile: a disabled machine without a profile is not_connectable", () => {
    const r = machineAccountFor("Mac-Mini", { registry: registryOf(machine({ enabled: false })), settings: NO_PROFILE });
    expect(r.ok).toBe(false);
    if (r.ok) return;
    expect(r.body.error).toBe("not_connectable");
  });
});

describe("operatorUser — who the signed-in operator is", () => {
  it("is the profile's user", () => {
    expect(operatorUser(WITH_PROFILE)).toBe("karl");
  });

  it("is undefined without a profile and for a refused file", () => {
    expect(operatorUser(NO_PROFILE)).toBeUndefined();
    expect(operatorUser(REFUSED_FILE)).toBeUndefined();
  });
});
