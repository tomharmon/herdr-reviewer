// Sends a question to the agent in the current space through the send
// dialog (dialog.js, opened as an overlay of this mod: the person adds a
// note and can pick the agent); should the overlay fail to open, the text
// goes straight to the space's agent with `hc send`.
import { agents, focused, hc, notify, openOverlay, setShared } from "herdr";

/** The agent a question goes to: the focused one, else an idle one, else the first in the space. */
export function pickAgent() {
  const space = focused()?.space, list = agents().filter((a) => a.space === space);
  return list.find((a) => a.focused) ?? list.find((a) => a.status === "idle") ?? list[0] ?? null;
}

/** `heading`: the dialog's heading (default "Ask the agent"). `title`: a short label beside it (the file and lines).
 *  `context`: the text the agent gets, already formatted. `optionalNote`: the note may be left empty
 *  (a review); otherwise Send asks for one.
 *  `sent`: a shared key the dialog sets to { id, at } once the text went out;
 *  `id` is unique per send, so the caller knows which send it was.
 *  Resolves "dialog" (opened), "sent" (sent directly) or "none" (nowhere to send). */
export async function ask({ heading, title, context, sent, id, optionalNote }) {
  try { openOverlay({ mod: "reviewer", kind: "dialog", width: context ? 680 : 560, height: context ? 560 : 250, props: { dialog: true, heading, title, context, sent, sentId: id, optionalNote } }); return "dialog"; }
  catch (e) { console.log(`the send dialog could not open, sending directly: ${e}`); }
  const agent = pickAgent();
  if (!agent) { notify({ title: "No agent in this space", body: "Start an agent in this space first.", level: "warning" }); return "none"; }
  const r = await hc(["send", agent.address, context]).catch((e) => ({ code: 1, stdout: "", stderr: String(e) }));
  if (r.code === 0) {
    notify({ title: `Sent to ${agent.program?.name ?? agent.address}`, body: title, level: "success" });
    if (sent) setShared(sent, { id, at: Date.now() });
    return "sent";
  }
  notify({ title: "Send failed", body: (r.stderr || r.stdout).trim().slice(0, 200), level: "error" });
  return "none";
}
