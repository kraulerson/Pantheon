/**
 * Identity slice 1 — the profile's side of a dev machine (design §7.1 and §10; ruling G1). This is the ONE place
 * that answers "who is the signed-in user" and "which machine account do they use, and where is their AI_Users
 * folder on that machine". There is one profile today and it uses the machine's registered account; a later version
 * with a machine account per person changes this module and nothing that calls it.
 *
 * Fail closed, in a fixed order: the name's shape (the settings module's machine-key rule, which is the registry's
 * logical-name shape — so `src/console/` imports nothing from `src/http/`), then the registry's connectable rule
 * (`resolveConnectableMachine`, TM-020: unknown / disabled / unprovisioned), then the profile, then the machine's
 * root. A refusal carries a fixed error code; the only message is the registry rule's own first-party text about a
 * name that already passed the shape rule.
 */

import { posix } from "node:path";
import { resolveConnectableMachine, TerminalError, type ConnectableMachine, type MachineLookup } from "../devmachine/terminal-gateway.js";
import { AI_SYSTEM_FOLDER, aiUsersRootFor, MACHINE_KEY_RE, type ConsoleSettingsResult } from "./settings.js";

export { AI_SYSTEM_FOLDER };

export interface MachineAccount {
  /** The profile's user: the owner written on every record. */
  readonly user: string;
  /** The machine account and key to dial with — today the machine's registered account. */
  readonly conn: ConnectableMachine;
  /** The user's AI_Users folder on the machine (resolved form). */
  readonly aiUsersRoot: string;
  /** `<aiUsersRoot>/Claude`: the one folder that holds the user's new-layout projects on this machine. */
  readonly projectsBase: string;
}

export type MachineAccountResult =
  | { readonly ok: true; readonly account: MachineAccount }
  | {
      readonly ok: false;
      readonly status: 400 | 409;
      readonly body: {
        readonly error: "unexpected machine name" | "not_connectable" | "no_profile" | "no_ai_users_root";
        readonly message?: string;
      };
    };

/** The signed-in operator's user name: the one profile's key. Undefined without a profile or with a refused settings file. */
export function operatorUser(settings: ConsoleSettingsResult): string | undefined {
  return settings.ok ? settings.settings.profile?.user : undefined;
}

/** The account the profile's user works under on the named machine, or the refusal the routes answer with. */
export function machineAccountFor(
  name: string,
  deps: { readonly registry: MachineLookup; readonly settings: ConsoleSettingsResult }
): MachineAccountResult {
  if (!MACHINE_KEY_RE.test(name)) return { ok: false, status: 400, body: { error: "unexpected machine name" } };
  let conn: ConnectableMachine;
  try {
    conn = resolveConnectableMachine(name, deps.registry);
  } catch (err) {
    return { ok: false, status: 409, body: { error: "not_connectable", message: err instanceof TerminalError ? err.message : "machine is not connectable" } };
  }
  const profile = deps.settings.ok ? deps.settings.settings.profile : undefined;
  if (!deps.settings.ok || profile === undefined) return { ok: false, status: 409, body: { error: "no_profile" } };
  const aiUsersRoot = aiUsersRootFor(deps.settings.settings, conn.target.logicalName);
  if (aiUsersRoot === undefined) return { ok: false, status: 409, body: { error: "no_ai_users_root" } };
  return { ok: true, account: { user: profile.user, conn, aiUsersRoot, projectsBase: posix.join(aiUsersRoot, AI_SYSTEM_FOLDER) } };
}
