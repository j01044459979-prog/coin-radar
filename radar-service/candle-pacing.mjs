// Shared request-start pacing; only the expanded signal scan opts into parallel workers.
// A single gate controls starts across all workers, and checks stop/deadline again after waiting.
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
export class CollectionPaused extends Error {}
export function candleGate({gapMs, budgetMs, shouldStop, stopped, started = Date.now(), concurrency = 1}) {
  const workers = Math.max(1, Math.min(3, Math.floor(concurrency) || 1));
  const gap = Math.max(workers > 1 ? 160 : 0, Number(gapMs) || 0);
  const remaining = () => budgetMs - (Date.now() - started);
  const check = () => { if (stopped() || shouldStop() || remaining() <= 0) throw new CollectionPaused(); };
  let tail = Promise.resolve(), next = 0;
  async function request(fn) {
    const turn = tail.then(async () => {
      check();
      const delay = Math.max(0, next - Date.now());
      if (delay >= remaining()) throw new CollectionPaused();
      if (delay) await pause(delay);
      check();
      if (workers > 1) next = Date.now() + gap;
      // Start the request here, before unlocking the next worker, without waiting for its response.
      return { response: fn(Math.max(1, Math.min(10000, remaining()))) };
    });
    tail = turn.then(()=>{},()=>{});
    const {response} = await turn;
    const result = await response;
    if (workers === 1 && gap) await pause(gap);
    return result;
  }
  async function run(ids, fn) {
    let i = 0;
    await Promise.all(Array.from({length:Math.min(workers,ids.length)},async()=>{
      while (i < ids.length) { const id = ids[i++]; await fn(id); }
    }));
  }
  return {request,run};
}
