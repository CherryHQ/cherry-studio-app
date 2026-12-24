import { LOCAL_PROFILE } from '@/shared/data/activeProfile';

// The same subject on two deployments still owns two distinct data profiles.
const enterpriseA = {
  id: '8a1f4e9c-2b7d-4c1a-9e3f-1d2c3b4a5f60',
  identity: { deployment: 'company-a', subject: 'member', authentication: 'password' },
  address: 'https://a.example.com',
} as const;
const enterpriseB = {
  id: 'fab59f9c-d5b1-4ebc-be2a-395060b21f8b',
  identity: { ...enterpriseA.identity, deployment: 'company-b' },
  address: 'https://b.example.com',
};

export const profileSwitches = [
  { previous: enterpriseA, active: LOCAL_PROFILE },
  { previous: enterpriseA, active: enterpriseB },
  { previous: enterpriseB, active: enterpriseA },
];
