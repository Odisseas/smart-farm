const ROLE_ORDER = ['owner', 'manager', 'operator', 'viewer'];

export const FARM_ROLES = ROLE_ORDER;

export function buildFarmMembersModel({ members = [], roles = [], profiles = [] }) {
  const profileByUserId = new Map(profiles.map(profile => [profile.user_id, profile]));
  const rolesByMembershipId = new Map();

  for (const assignment of roles) {
    if (assignment.revoked_at) continue;
    const current = rolesByMembershipId.get(assignment.farm_member_id) ?? [];
    current.push(assignment.role);
    rolesByMembershipId.set(assignment.farm_member_id, current);
  }

  return members
    .filter(member => !member.ended_at)
    .map(member => {
      const activeRoles = rolesByMembershipId.get(member.id) ?? [];
      return {
        ...member,
        profile: profileByUserId.get(member.user_id) ?? null,
        roles: ROLE_ORDER.filter(role => activeRoles.includes(role)),
      };
    })
    .sort((a, b) => {
      const aOwner = a.roles.includes('owner') ? 0 : 1;
      const bOwner = b.roles.includes('owner') ? 0 : 1;
      if (aOwner !== bOwner) return aOwner - bOwner;
      const aName = a.profile?.full_name?.trim().toLocaleLowerCase() || a.user_id;
      const bName = b.profile?.full_name?.trim().toLocaleLowerCase() || b.user_id;
      return aName.localeCompare(bName);
    });
}

export function getMemberDisplayName(member) {
  const name = member?.profile?.display_name?.trim() || member?.profile?.full_name?.trim();
  return name || `Member ${String(member?.user_id ?? '').slice(0, 8)}`;
}

export function getMemberInitials(member) {
  const name = member?.profile?.display_name?.trim() || member?.profile?.full_name?.trim();
  if (!name) return '?';
  return name.split(/\s+/).slice(0, 2).map(part => part[0]?.toUpperCase() ?? '').join('');
}

export function getRoleLabel(role) {
  return ({ owner: 'Owner', manager: 'Manager', operator: 'Operator', viewer: 'Viewer' })[role] ?? role;
}
