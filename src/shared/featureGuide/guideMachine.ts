import type { ActiveGuideSession, GuideMachineState } from './types';

export type GuideMachineAction =
  | { type: 'START_SESSION'; session: ActiveGuideSession }
  | { type: 'TARGET_READY' }
  | { type: 'NEXT_STEP' }
  | { type: 'SKIP_STEP' }
  | { type: 'DISMISS' };

export const INITIAL_GUIDE_MACHINE_STATE: GuideMachineState = { status: 'idle' };

export function guideMachineReducer(
  state: GuideMachineState,
  action: GuideMachineAction,
): GuideMachineState {
  switch (action.type) {
    case 'START_SESSION':
      if (action.session.steps.length === 0) return { status: 'idle' };
      return { status: 'measuring', session: action.session, stepIndex: 0 };
    case 'TARGET_READY':
      if (state.status !== 'measuring') return state;
      return { ...state, status: 'presenting' };
    case 'NEXT_STEP':
    case 'SKIP_STEP': {
      if (state.status === 'idle') return state;
      const nextIndex = state.stepIndex + 1;
      if (nextIndex >= state.session.steps.length) {
        return { status: 'idle' };
      }
      return { status: 'measuring', session: state.session, stepIndex: nextIndex };
    }
    case 'DISMISS':
      return { status: 'idle' };
  }
}
