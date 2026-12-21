import { DataApiErrorFactory } from '@/shared/data/api/errors';
import type { Agent } from '@/shared/data/types/agent';

import { createAgentAvatars } from '../createAgentAvatars';

const current = {
  id: 'agent',
  avatar: 'agent-avatar-file:previous.webp',
  updatedAt: '2026-01-01T00:00:00.000Z',
} as Agent;

function fixture() {
  const images = {
    create: jest.fn(async () => 'next.webp'),
    remove: jest.fn(async () => true),
    resolve: jest.fn(async () => 'file:///avatar.webp'),
  };
  const motion = {
    create: jest.fn(
      async () =>
        '123e4567-e89b-12d3-a456-426614174000.987fcdeb-51a2-43d7-b890-123456789abc.cavatar',
    ),
    remove: jest.fn(async () => true),
    resolve: jest.fn(async () => 'file:///agent-avatars/motion.cavatar'),
    resolvePoster: jest.fn(async () => ({
      posterUri: 'file:///cache/poster.webp',
      frameStyle: 'bare' as const,
    })),
  };
  const agents = { getById: jest.fn(async () => current), setAvatar: jest.fn(async () => current) };
  return { images, motion, agents, avatars: createAgentAvatars({ agents, images, motion }) };
}

it('rejects a known stale version before creating an avatar image', async () => {
  const f = fixture();
  await expect(
    f.avatars.setAvatar(
      'agent',
      { sourceUri: 'file:///source.png' },
      { expectedUpdatedAt: '2025-01-01T00:00:00.000Z' },
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(f.images.create).not.toHaveBeenCalled();
  expect(f.agents.setAvatar).not.toHaveBeenCalled();
});

it('compensates a new image if another edit wins while it is being normalized', async () => {
  const f = fixture();
  f.agents.setAvatar.mockRejectedValue(DataApiErrorFactory.conflict('changed'));
  await expect(
    f.avatars.setAvatar(
      'agent',
      { sourceUri: 'file:///source.png' },
      { expectedUpdatedAt: current.updatedAt },
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });
  expect(f.agents.setAvatar).toHaveBeenCalledWith('agent', 'agent-avatar-file:next.webp', {
    expectedUpdatedAt: current.updatedAt,
  });
  expect(f.images.remove).toHaveBeenCalledTimes(1);
  expect(f.images.remove).toHaveBeenCalledWith('next.webp');
});

it('persists a Cherry IP preset tag and deletes the previous managed image file', async () => {
  const f = fixture();
  const updated = { ...current, avatar: 'cherry-ip:whale:cobalt', avatarUri: null };
  f.agents.setAvatar.mockResolvedValue(updated);

  const result = await f.avatars.setAvatar('agent', { preset: 'whale', color: 'cobalt' });

  expect(f.images.create).not.toHaveBeenCalled();
  expect(f.agents.setAvatar).toHaveBeenCalledWith('agent', 'cherry-ip:whale:cobalt', {});
  expect(f.images.remove).toHaveBeenCalledWith('previous.webp');
  expect(result.avatar).toBe('cherry-ip:whale:cobalt');
  expect(result.avatarUri).toBeNull();
  expect(result.avatarMotionUri).toBeNull();
});

it('persists a motion avatar archive, removes the previous static photo, and projects both poster and motion URIs', async () => {
  const f = fixture();
  const storedName =
    '123e4567-e89b-12d3-a456-426614174000.987fcdeb-51a2-43d7-b890-123456789abc.cavatar';
  const updated = {
    ...current,
    avatar: `agent-avatar-motion:${storedName}`,
    avatarUri: null,
  };
  f.agents.setAvatar.mockResolvedValue(updated);

  const result = await f.avatars.setAvatar('agent', {
    motionSourceUri: 'file:///tmp/fox.cavatar',
  });

  expect(f.motion.create).toHaveBeenCalledWith('file:///tmp/fox.cavatar', 'agent');
  expect(f.agents.setAvatar).toHaveBeenCalledWith('agent', `agent-avatar-motion:${storedName}`, {});
  expect(f.images.remove).toHaveBeenCalledWith('previous.webp');
  expect(result.avatarUri).toBe('file:///cache/poster.webp');
  expect(result.avatarMotionUri).toBe('file:///agent-avatars/motion.cavatar');
  expect(result.avatarMotionFrameStyle).toBe('bare');
});

it('compensates a newly stored motion archive when the column write fails', async () => {
  const f = fixture();
  const storedName =
    '123e4567-e89b-12d3-a456-426614174000.987fcdeb-51a2-43d7-b890-123456789abc.cavatar';
  f.agents.setAvatar.mockRejectedValue(DataApiErrorFactory.conflict('changed'));

  await expect(
    f.avatars.setAvatar(
      'agent',
      { motionSourceUri: 'file:///tmp/fox.cavatar' },
      { expectedUpdatedAt: current.updatedAt },
    ),
  ).rejects.toMatchObject({ code: 'CONFLICT' });

  expect(f.motion.remove).toHaveBeenCalledWith(storedName);
});

it('persists an emoji avatar and deletes the previous managed image file', async () => {
  const f = fixture();
  const updated = { ...current, avatar: '🚀', avatarUri: null };
  f.agents.setAvatar.mockResolvedValue(updated);

  const result = await f.avatars.setAvatar('agent', { emoji: '🚀' });

  expect(f.images.create).not.toHaveBeenCalled();
  expect(f.agents.setAvatar).toHaveBeenCalledWith('agent', '🚀', {});
  expect(f.images.remove).toHaveBeenCalledWith('previous.webp');
  expect(result.avatar).toBe('🚀');
  expect(result.avatarUri).toBeNull();
});
