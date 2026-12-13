import { describe, expect, it } from "vitest";
import {
  type ChallengeId,
  type Connection,
  type ConnectionId,
  failSync,
  newChallenge,
  newConnection,
  type Notification,
  notificationFor,
  passChallenge,
  raiseChallenge,
  startDeletion,
  succeedSync,
  type SyncFailure,
  type UserId,
  updateCredentials,
} from "./index";

const connection = newConnection(
  "c1" as ConnectionId,
  "u1" as UserId,
  "demo",
  "給与口座",
);
const at = new Date("2026-12-10T06:00:00Z");

/** A step that changes the Connection's status, as a sync, the User or a deletion does. */
type Step = (connection: Connection) => Connection;
const fail =
  (reason: SyncFailure): Step =>
  (c) =>
    failSync(c, reason);
const succeed: Step = (c) => succeedSync(c, at);
const raise =
  (id: string): Step =>
  (c) =>
    raiseChallenge(
      c,
      newChallenge(
        id as ChallengeId,
        { kind: "oneTimePassword", hint: undefined },
        at,
        new Date("2026-12-10T07:00:00Z"),
      ),
    );
const deletionFails: Step = (c) => ({
  ...c,
  status: { kind: "deletionFailed" },
});

/** What the User hears of each step's change, each status saved as the steps go. */
function heard(steps: Step[]): string[] {
  let current = connection;
  const told: string[] = [];
  for (const step of steps) {
    const { connection: next, notification } = notificationFor(
      current.status,
      step(current),
    );
    current = next;
    if (notification) told.push(describeAbout(notification.about));
  }
  return told;
}

function describeAbout(about: Notification["about"]): string {
  switch (about.kind) {
    case "challenge":
      return `challenge ${about.challenge.id}`;
    case "syncFailed":
      return about.reason;
    case "deletionFailed":
      return "deletionFailed";
  }
}

describe("notificationFor", () => {
  // [the steps, what the User hears of them]
  it.each<[string, Step[], string[]]>([
    ["a Challenge raised", [raise("ch1")], ["challenge ch1"]],
    [
      "a second Challenge in the same sync",
      [raise("ch1"), raise("ch2")],
      ["challenge ch1", "challenge ch2"],
    ],
    [
      "the same Challenge saved again",
      [raise("ch1"), raise("ch1")],
      ["challenge ch1"],
    ],
    [
      "a Challenge answered",
      [raise("ch1"), passChallenge, succeed],
      ["challenge ch1"],
    ],
    [
      "rejected Credentials",
      [fail("credentialsRejected")],
      ["credentialsRejected"],
    ],
    [
      "consent the Institution asks for",
      [fail("consentRequired")],
      ["consentRequired"],
    ],
    ["a site that changed", [fail("siteChanged")], ["siteChanged"]],
    ["an Institution that is down", [fail("institutionUnavailable")], []],
    ["a Challenge left unanswered", [fail("challengeUnanswered")], []],
    [
      "an Unsupported Challenge",
      [fail("challengeUnsupported")],
      ["challengeUnsupported"],
    ],
    ["an error of its own", [fail("internalError")], []],
    [
      "the same failure every night",
      [fail("siteChanged"), fail("siteChanged"), fail("siteChanged")],
      ["siteChanged"],
    ],
    [
      "a failure back after others that do not notify",
      [
        fail("siteChanged"),
        fail("institutionUnavailable"),
        fail("siteChanged"),
        fail("internalError"),
        fail("siteChanged"),
      ],
      ["siteChanged"],
    ],
    [
      "a failure that notifies, after another",
      [fail("siteChanged"), fail("credentialsRejected")],
      ["siteChanged", "credentialsRejected"],
    ],
    [
      "a failure back after one that notified",
      [
        fail("credentialsRejected"),
        fail("consentRequired"),
        fail("credentialsRejected"),
      ],
      ["credentialsRejected", "consentRequired", "credentialsRejected"],
    ],
    [
      "a failure back after a success",
      [fail("siteChanged"), succeed, fail("siteChanged")],
      ["siteChanged", "siteChanged"],
    ],
    [
      "a rejection back after new Credentials",
      [
        fail("credentialsRejected"),
        updateCredentials,
        fail("credentialsRejected"),
      ],
      ["credentialsRejected", "credentialsRejected"],
    ],
    [
      "a failure back after an answered Challenge",
      [
        fail("credentialsRejected"),
        raise("ch1"),
        passChallenge,
        fail("credentialsRejected"),
      ],
      ["credentialsRejected", "challenge ch1"],
    ],
    ["a recovery", [fail("siteChanged"), succeed], ["siteChanged"]],
    ["a deletion started", [(c) => startDeletion(c, at)], []],
    [
      "a deletion that failed",
      [(c) => startDeletion(c, at), deletionFails],
      ["deletionFailed"],
    ],
    [
      "a failed deletion saved again",
      [(c) => startDeletion(c, at), deletionFails, deletionFails],
      ["deletionFailed"],
    ],
  ])("%s", (_, steps, told) => {
    expect(heard(steps)).toEqual(told);
  });

  it("names the Connection, and nothing else of it", () => {
    expect(
      notificationFor(connection.status, failSync(connection, "siteChanged"))
        .notification?.connection,
    ).toEqual({
      id: "c1",
      userId: "u1",
      name: "給与口座",
      institution: "demo",
    });
  });
});
