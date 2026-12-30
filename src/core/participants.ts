import type { Participant, Workspace } from '../domain/models';

export function participantName(value: string): string {
  const name = value.trim();
  if (!name || name.length > 60) throw new Error('队伍名称须为 1–60 个字符。');
  return name;
}

export function saveParticipant(state: Workspace, id: string, name: string): Workspace {
  const previous = state.participants.find(person => person.id === id);
  const participant: Participant = { ...previous, id, name: participantName(name), attributes: previous?.attributes ?? {}, extensions: previous?.extensions ?? {} };
  return { ...state, participants: previous
    ? state.participants.map(person => person.id === id ? participant : person)
    : [...state.participants, participant] };
}

export function deleteParticipant(state: Workspace, id: string): Workspace {
  // V0.9 membership lives on Participant.regionId, so removing the profile also
  // removes its region membership. Tournament entries keep their historical snapshots.
  return {
    ...state,
    participants: state.participants.filter(person => person.id !== id),
    registration: state.registration.map(value => value === id ? '' : value),
  };
}

export function assignSeed(state: Workspace, seed: number, participantId: string): Workspace {
  if (!Number.isInteger(seed) || seed < 1 || seed > state.registration.length) throw new Error(`种子须在 1–${state.registration.length} 之间。`);
  if (participantId && !state.participants.some(person => person.id === participantId)) throw new Error('该队伍档案不存在。');
  if (participantId && state.registration.some((id, index) => id === participantId && index !== seed - 1)) throw new Error('同一队伍不能占据两个种子席位，请先清空原席位。');
  return { ...state, registration: state.registration.map((id, index) => index === seed - 1 ? participantId : id) };
}

/** Only changes the next-event draft; existing entry snapshots are untouched. */
export function resizeRegistration(state: Workspace, count: 8 | 10): Workspace {
  if (count !== 8 && count !== 10) throw new Error('当前支持 8 或 10 个报名席位。');
  if (state.registration.slice(count).some(Boolean)) throw new Error('请先清空超出新人数的报名席位，避免丢失种子安排。');
  return { ...state, registration: Array.from({ length: count }, (_, index) => state.registration[index] ?? '') };
}

/** A creation-page selection is independent of the persisted, positional seed draft. */
export function assertSelectionFitsCapacity(selected: readonly string[], capacity: number): void {
  if (!Number.isSafeInteger(capacity) || capacity < 1) throw new Error('参赛容量无效。');
  if (selected.length > capacity) {
    throw new Error(`当前已选择 ${selected.length} 支队伍，目标赛制仅容纳 ${capacity} 支。请先手动取消超额队伍；现有选择和种子顺序已保留。`);
  }
}
