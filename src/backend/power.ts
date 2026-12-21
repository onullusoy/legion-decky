import { call } from '@decky/api';

type PowerAction = 'sync' | 'status' | 'apply' | 'save' | 'remove';
export type PowerStatus = {
  game?: string; min?: number; max?: number; watts?: number; saved?: number | null; error?: string | null;
};

export const powerLimit = (action: PowerAction, game: string, watts?: number) =>
  call<[PowerAction, string, number | null], PowerStatus>('power_limit', action, game, watts ?? null);
