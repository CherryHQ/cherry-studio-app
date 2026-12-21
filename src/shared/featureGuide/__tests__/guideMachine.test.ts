import { guideMachineReducer, INITIAL_GUIDE_MACHINE_STATE } from '../guideMachine';
import type { ActiveGuideSession } from '../types';

const SESSION: ActiveGuideSession = {
  mode: 'spotlight',
  scope: 'chat',
  isReplay: false,
  guideIds: ['g1', 'g2'],
  supersededGuideIds: [],
  steps: [
    {
      guideId: 'g1',
      guideVersion: '0.8.0',
      step: { id: 's1', targetId: 'chat.model_selector', titleKey: 't1', bodyKey: 'b1' },
    },
    {
      guideId: 'g2',
      guideVersion: '0.9.0',
      step: { id: 's2', targetId: 'chat.composer_plus', titleKey: 't2', bodyKey: 'b2' },
    },
  ],
};

describe('guideMachineReducer', () => {
  it('progresses from idle through measuring, presenting, next step, and completion', () => {
    let state = guideMachineReducer(INITIAL_GUIDE_MACHINE_STATE, {
      type: 'START_SESSION',
      session: SESSION,
    });
    expect(state).toEqual({ status: 'measuring', session: SESSION, stepIndex: 0 });

    state = guideMachineReducer(state, { type: 'TARGET_READY' });
    expect(state).toEqual({ status: 'presenting', session: SESSION, stepIndex: 0 });

    state = guideMachineReducer(state, { type: 'NEXT_STEP' });
    expect(state).toEqual({ status: 'measuring', session: SESSION, stepIndex: 1 });

    state = guideMachineReducer(state, { type: 'NEXT_STEP' });
    expect(state).toEqual({ status: 'idle' });
  });

  it('skips missing targets and dismisses cleanly', () => {
    let state = guideMachineReducer(INITIAL_GUIDE_MACHINE_STATE, {
      type: 'START_SESSION',
      session: SESSION,
    });
    state = guideMachineReducer(state, { type: 'SKIP_STEP' });
    expect(state).toEqual({ status: 'measuring', session: SESSION, stepIndex: 1 });

    state = guideMachineReducer(state, { type: 'DISMISS' });
    expect(state).toEqual({ status: 'idle' });
  });
});
