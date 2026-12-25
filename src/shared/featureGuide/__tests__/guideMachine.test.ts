import { guideMachineReducer, INITIAL_GUIDE_MACHINE_STATE } from '../guideMachine';
import type { ActiveGuideSession } from '../types';

const SESSION: ActiveGuideSession = {
  mode: 'spotlight',
  scope: 'chat',
  guideIds: ['g1', 'g2'],
  supersededGuideIds: [],
  steps: [
    {
      guideId: 'g1',
      guideVersion: '0.8.0',
      step: {
        id: 's1',
        targetId: 'chat.composer_plus',
        titleKey: 'featureGuide.t1.title',
        bodyKey: 'featureGuide.b1.body',
      },
    },
    {
      guideId: 'g2',
      guideVersion: '0.9.0',
      step: {
        id: 's2',
        targetId: 'chat.agent_header',
        titleKey: 'featureGuide.t2.title',
        bodyKey: 'featureGuide.b2.body',
      },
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
