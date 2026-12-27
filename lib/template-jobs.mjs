// A design is a bounded one-shot chat. Its conversation is already durable and
// account scoped. Keep only a pointer to the answer until the library accepts it.
import { createTurnCancel } from './turn-stop.mjs';
import { slugOk } from './webutil.mjs';

export const TEMPLATE_JOBS = '/api/template-jobs';
const LIMIT = 5 * 60_000;
const key = (app, id) => 'template:' + app + ':' + id;
const validId = id => typeof id === 'string' && /^[a-f0-9]{24}$/.test(id);
export function startTemplate(body, user, stops) {
  const job = body.templateJob;
  if (!job || body.oneShot !== true || body.edit || body.convoId || typeof body.app !== 'string' || !slugOk(body.app) ||
      !validId(job.id)) return null;
  const cancel = createTurnCancel();
  const unregister = stops.register(user.id, key(body.app, job.id), cancel);
  const timer = setTimeout(cancel.stop, LIMIT);
  return { cancel, info: { id: job.id, name: String(job.name || '').slice(0, 60), started: Date.now() },
    end() { clearTimeout(timer); unregister(); } };
}

export function templateInfo(c) {
  const j = c.templateJob;
  if (!j) return null;
  const state = j.answer != null ? 'ready' : j.failed || Date.now() - j.started > LIMIT ? 'failed' : 'running';
  return { ...j, state, convoId: c.id };
}

// A late acknowledgement can never erase a newer job, or another app's design.
export async function finishTemplate(b, user, stops, locked, load, save) {
  if (typeof b.app !== 'string' || !slugOk(b.app) || !validId(b.id)) return { ok: false };
  // A suspended phone may deliver its five-minute timeout after a successful run.
  // Never discard that finished answer on a late cancellation.
  if (b.cancel === true) return { ok: true, stopped: stops.stop(user.id, key(b.app, b.id)) };
  if (typeof b.convoId !== 'string' || !/^[a-z0-9]{6,32}$/.test(b.convoId)) return { ok: false };
  return locked(b.convoId, () => {
    const c = load(user, b.convoId);
    if (c?.app !== b.app || c.templateJob?.id !== b.id) return { ok: false };
    if (templateInfo(c).state === 'running') return { ok: false };
    delete c.templateJob;
    save(user, c);
    return { ok: true };
  });
}
