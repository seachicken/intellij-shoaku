// Coalesce updates per goal and wait for the user's conversation to finish.
export class ConversationUpdates {
  constructor(refresh, onError = () => {}, onSettled = () => {}) {
    this.refresh = refresh;
    this.onError = onError;
    this.onSettled = onSettled;
    this.goals = new Map();
  }
  state(id) {
    if (!this.goals.has(id)) this.goals.set(id, { turns: new Set(), pending: [], running: false });
    return this.goals.get(id);
  }
  started(id, turn) { this.state(id).turns.add(turn); }
  enqueue(id, input, turn, goalChange) {
    const state = this.state(id);
    if (turn) state.turns.add(turn);
    state.pending.push({ input, turn, goalChange });
    this.flush(id);
  }
  completed(id, turn, status = 'completed') {
    const state = this.state(id);
    state.turns.delete(turn);
    if (status !== 'completed') state.pending = state.pending.filter(item => item.turn !== turn);
    this.flush(id);
  }
  hasActiveTurn(id) { return this.state(id).turns.size > 0; }
  busy(id) {
    const state = this.state(id);
    return state.running || state.turns.size > 0 || state.pending.length > 0;
  }
  async flush(id) {
    const state = this.state(id);
    if (state.running || state.retryTimer || state.turns.size || !state.pending.length) return;
    state.running = true;
    const batch = state.pending.splice(0);
    const input = batch.map(item => item.input).join('\n\n');
    const goalChange = batch.every(item => item.goalChange)
      ? { before: batch[0].goalChange.before, after: batch.at(-1).goalChange.after }
      : undefined;
    try {
      const result = await this.refresh(id, input, goalChange);
      if (result?.retryAt) {
        state.pending.unshift(...batch);
        state.retryTimer = setTimeout(() => {
          state.retryTimer = undefined;
          this.flush(id);
        }, Math.max(0, result.retryAt - Date.now())).unref();
      }
    }
    catch (error) {
      if (error.code === 'CONVERSATION_BUSY' && state.turns.size) state.pending.unshift(...batch);
      else this.onError(id, error);
    }
    finally {
      state.running = false;
      this.flush(id);
      this.onSettled(id);
    }
  }
}
