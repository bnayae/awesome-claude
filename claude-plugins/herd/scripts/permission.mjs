// PermissionRequest hook. The session's own dialog stays open meanwhile; whichever answers first applies.
// A question dialog or a plan waits for an automation rule (auto everywhere design). Any other tool waits a bounded
// time for Allow or Deny from a Herd view (spec 5.2, S7).
// Prints a decision only for a signed answer that fits the hook's own tool; else nothing. Exit 0 always.
import { createHash } from 'node:crypto';
import { readFileSync, statSync } from 'node:fs';
import { RULE_WAIT_MS, isSigned, newNonce, postAndWait, print, readStdin, waitFrom } from './lib.mjs';

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** True when `answers` holds one text for each question of this dialog, and nothing else. */
function fitsQuestions(answers, toolInput) {
  if (!isRecord(answers) || !Array.isArray(toolInput.questions)) return false;
  const asked = toolInput.questions.map((item) => item?.question);
  return asked.length === Object.keys(answers).length && asked.every((question) => Object.hasOwn(answers, question) && typeof answers[question] === 'string');
}

/** The dialog's input with the signed answers. Claude wrote the input, so any other field in it could pass for the owner's words. */
function answeredInput({ questions, metadata }, answers) {
  return { questions, ...(metadata === undefined ? {} : { metadata }), answers };
}

/** As the service: it approves no larger plan. */
const PLAN_FILE_MAX_BYTES = 262_144;

/** True when the plan file holds the text that the service judged. Claude Code approves that file. A file that cannot be read throws. */
function isJudgedPlan({ planFilePath }, nonce, sig) {
  const stat = statSync(planFilePath);
  if (!stat.isFile() || stat.size > PLAN_FILE_MAX_BYTES) return false;
  const hash = createHash('sha256').update(readFileSync(planFilePath)).digest('hex');
  return isSigned(nonce, `approve-plan:${hash}`, sig);
}

/** The decision to print, or null. The service only sends the choice. */
function decisionFor(toolName, toolInput, nonce, reply) {
  if (toolName === 'AskUserQuestion') {
    const { decision, answers, sig } = reply;
    const fits = decision === 'answer' && isRecord(toolInput) && fitsQuestions(answers, toolInput) && isSigned(nonce, `answer:${JSON.stringify(answers)}`, sig);
    return fits ? { behavior: 'allow', updatedInput: answeredInput(toolInput, answers) } : null;
  }
  if (toolName === 'ExitPlanMode') {
    const fits = reply.decision === 'approve-plan' && isRecord(toolInput) && isJudgedPlan(toolInput, nonce, reply.sig);
    // Without `updatedInput` the dialog stays open. A `plan` in it would be approved in place of the plan file, and written over it.
    return fits ? { behavior: 'allow', updatedInput: {} } : null;
  }
  const { behavior, sig } = reply;
  if ((behavior !== 'allow' && behavior !== 'deny') || !isSigned(nonce, behavior, sig)) return null;
  return behavior === 'allow' ? { behavior } : { behavior, message: 'Denied from Herd' };
}

try {
  const input = await readStdin();
  const { tool_name: toolName, tool_input: toolInput } = JSON.parse(input);
  const isDialog = toolName === 'AskUserQuestion' || toolName === 'ExitPlanMode';
  const waitMs = isDialog ? waitFrom('HERD_AUTO_WAIT_MS', RULE_WAIT_MS) : waitFrom('HERD_PERMISSION_WAIT_MS', 120_000) + 2_000;
  const nonce = newNonce();
  // Allow and Deny send no headers before the answer, so only a dialog gives up early.
  // Without `x-herd-accepts` the service gives no dialog answer: it would count one that an older script cannot print.
  const response = await postAndWait('/permission', input, waitMs, { 'x-herd-nonce': nonce, 'x-herd-accepts': 'dialog-answer' }, isDialog ? undefined : waitMs);
  const reply = response?.status === 200 ? JSON.parse(response.text) : null;
  const decision = isRecord(reply) ? decisionFor(toolName, toolInput, nonce, reply) : null;
  if (decision !== null) await print({ hookSpecificOutput: { hookEventName: 'PermissionRequest', decision } });
} catch {
  // No decision: the session's own dialog handles it.
}
process.exit(0);
