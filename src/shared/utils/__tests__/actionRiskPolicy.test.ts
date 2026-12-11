import {
  type ActionRisk,
  type ActionRunProvenance,
  decideActionApproval,
} from '../actionRiskPolicy';

const local = { origin: 'ui', attendance: 'interactive' } as const;
const outsideLocalReview: ActionRunProvenance[] = [
  { origin: 'ui', attendance: 'unattended' },
  { origin: 'remote', attendance: 'interactive' },
  { origin: 'scheduled', attendance: 'unattended' },
  { origin: 'mcp', attendance: 'interactive' },
];

test.each(outsideLocalReview)(
  'denies financial, irreversible and mandatory-review actions for $origin/$attendance',
  (provenance) => {
    for (const risk of [
      { level: 'change', payment: true },
      { level: 'irreversible' },
      { level: 'read', requiresAsk: true },
    ] satisfies ActionRisk[]) {
      expect(decideActionApproval(risk, provenance, { autonomous: true })).toEqual({
        decision: 'deny',
        allowTaskWide: false,
      });
    }
    expect(decideActionApproval({ level: 'external' }, provenance, { autonomous: true })).toEqual({
      decision: 'ask',
      allowTaskWide: true,
    });
  },
);

test.each([
  [{ level: 'read' }, 'allow', false],
  [{ level: 'change' }, 'allow', false],
  [{ level: 'external' }, 'ask', true],
  [{ level: 'irreversible' }, 'ask', true],
  [{ level: 'irreversible', payment: true }, 'ask', false],
  [{ level: 'unknown' }, 'ask', false],
  [{ level: 'change', requiresAsk: true }, 'ask', false],
] as const)('applies the default on-device policy to %j', (risk, decision, allowTaskWide) => {
  expect(decideActionApproval(risk, local)).toEqual({ decision, allowTaskWide });
});

test('autonomous mode only relaxes ordinary external actions', () => {
  const settings = { autonomous: true };
  expect(decideActionApproval({ level: 'external' }, local, settings).decision).toBe('allow');
  for (const risk of [
    { level: 'external', requiresAsk: true },
    { level: 'external', payment: true },
    { level: 'irreversible' },
    { level: 'unknown' },
  ] satisfies ActionRisk[]) {
    expect(decideActionApproval(risk, local, settings).decision).toBe('ask');
  }
});
