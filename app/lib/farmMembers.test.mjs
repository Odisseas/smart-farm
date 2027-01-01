import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildFarmMembersModel,
  getMemberDisplayName,
  getMemberInitials,
  getRoleLabel,
} from './farmMembers.mjs';

test('builds active member rows with independent, ordered role assignments', () => {
  const result = buildFarmMembersModel({
    members: [
      { id: 'm1', user_id: 'user-b' },
      { id: 'm2', user_id: 'user-a' },
      { id: 'm3', user_id: 'user-c', ended_at: '2026-01-01' },
    ],
    roles: [
      { farm_member_id: 'm1', role: 'operator' },
      { farm_member_id: 'm1', role: 'manager' },
      { farm_member_id: 'm1', role: 'viewer', revoked_at: '2026-01-01' },
      { farm_member_id: 'm2', role: 'owner' },
      { farm_member_id: 'm2', role: 'manager' },
      { farm_member_id: 'm3', role: 'owner' },
    ],
    profiles: [
      { user_id: 'user-a', display_name: 'Alex A.', full_name: 'Alex' },
      { user_id: 'user-b', full_name: 'Sam' },
    ],
  });

  assert.equal(result.length, 2);
  assert.deepEqual(result.map(member => member.user_id), ['user-a', 'user-b']);
  assert.deepEqual(result[0].roles, ['owner', 'manager']);
  assert.equal(getMemberDisplayName(result[0]), 'Alex A.');
  assert.deepEqual(result[1].roles, ['manager', 'operator']);
});

test('uses a stable abbreviated fallback when a profile is unavailable', () => {
  const member = buildFarmMembersModel({
    members: [{ id: 'm1', user_id: '12345678-aaaa' }],
  })[0];

  assert.equal(getMemberDisplayName(member), 'Member 12345678');
  assert.equal(getMemberInitials(member), '?');
});

test('formats names, initials and role labels', () => {
  const member = { user_id: 'id', profile: { full_name: 'Alex Morgan' } };
  assert.equal(getMemberDisplayName(member), 'Alex Morgan');
  assert.equal(getMemberInitials(member), 'AM');
  const displayNameMember = { user_id: 'id-2', profile: { display_name: 'Alex A.', full_name: 'Alex Morgan' } };
  assert.equal(getMemberDisplayName(displayNameMember), 'Alex A.');
  assert.equal(getMemberInitials(displayNameMember), 'AA');
  assert.equal(getRoleLabel('manager'), 'Manager');
});
