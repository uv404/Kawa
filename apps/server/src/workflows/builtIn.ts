// Workflows every server has, beside the ones in its workflows folder.
import { WorkflowReferenceKind } from "@t3tools/contracts";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

import { RunContext, sleep, stop, subject, title, wait, workflow } from "./workflow.ts";
import { agent, ask } from "./workflowAgent.ts";

/** How many wake-ups in a row `continue` makes before it asks whether to keep going. */
export const CONTINUE_ASK_EVERY = 5;

const Delay = Schema.String.check(
  Schema.makeFilter(
    (input) =>
      Option.isSome(Duration.fromInput(input as Duration.Input)) ||
      'Write `delay` as a duration such as "20 minutes".',
  ),
);

export const ContinuePayload = Schema.Struct({
  prompt: Schema.NonEmptyString,
  delay: Schema.optional(Delay),
  /** A channel of this workflow: `t3 workflow signal '{}' --workflow continue --channel <it>`. */
  signal: Schema.optional(Schema.NonEmptyString),
  /** Wake again after each turn, until stopped. */
  repeat: Schema.optional(Schema.Boolean),
  /** The thread to continue. The thread that started the run when absent. */
  thread: Schema.optional(Schema.NonEmptyString),
}).check(
  Schema.makeFilter(
    (payload) =>
      payload.delay !== undefined ||
      payload.signal !== undefined ||
      "Give a `delay`, a `signal`, or both: it wakes on whichever comes first.",
  ),
);

/** Wait for a time or a signal, then give a thread a new turn with `prompt`. */
export const continueThread = workflow(
  "continue",
  { version: 1, payload: ContinuePayload },
  Effect.fn(function* (payload) {
    const run = yield* RunContext;
    // The thread `start` was called from never changes, so reading it on every replay is safe.
    const thread =
      payload.thread ??
      (yield* run.store.references(run.runId)).find(
        (reference) =>
          reference.kind === WorkflowReferenceKind.thread && reference.origin === "trigger",
      )?.key;
    if (thread === undefined) {
      return yield* stop("It has no thread to continue. Start it from a thread, or give `thread`.");
    }
    yield* title(`Continue: ${payload.prompt}`);
    // Lists the run on the thread it wakes, which is not always the one that started it.
    yield* subject({ threadId: thread });
    // `Delay` already checked that it parses as a duration.
    const delay = payload.delay as Duration.Input | undefined;
    for (let wake = 1; ; wake++) {
      if (payload.signal === undefined) yield* sleep(`wake-${wake}`, delay!);
      else {
        yield* wait(`wake-${wake}`, {
          returns: Schema.Json,
          channel: payload.signal,
          ...(delay === undefined ? {} : { timeout: delay }),
        });
      }
      const turn = yield* agent.try(`turn-${wake}`, {
        brief: payload.prompt,
        thread: { threadId: thread },
      });
      if (turn.outcome === "failed") return yield* stop(`The thread's turn ended: ${turn.reason}`);
      if (payload.repeat !== true) return;
      if (wake % CONTINUE_ASK_EVERY === 0) {
        const answer = yield* ask(`keep-going-${wake}`, {
          title: `Keep waking this thread? It has woken ${wake} times.`,
          choices: ["Keep going", "Stop"],
        });
        if (Option.isNone(answer) || answer.value.choice !== "Keep going") {
          return yield* stop("You chose to stop it.");
        }
      }
    }
  }),
);

export const builtInDefinitions = [continueThread];
