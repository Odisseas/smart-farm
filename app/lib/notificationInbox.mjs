const SEVERITY_ORDER = { critical: 0, warning: 1, info: 2 };

export function getNotificationIncidentStatus(notification) {
  const status = notification?.alert?.status;
  return status === 'open' || status === 'resolved' ? status : 'unknown';
}

export function filterAndSortNotifications(notifications, filter = 'all') {
  const rows = Array.isArray(notifications) ? notifications : [];
  const filtered = rows.filter(notification => {
    if (filter === 'unread') return !notification.read_at;
    if (filter === 'open') return getNotificationIncidentStatus(notification) === 'open';
    return true;
  });

  return [...filtered].sort((a, b) => {
    const activeDifference =
      Number(getNotificationIncidentStatus(a) !== 'open') -
      Number(getNotificationIncidentStatus(b) !== 'open');
    if (activeDifference) return activeDifference;

    const severityDifference =
      (SEVERITY_ORDER[a.severity] ?? 3) - (SEVERITY_ORDER[b.severity] ?? 3);
    if (severityDifference) return severityDifference;

    const unreadDifference = Number(Boolean(a.read_at)) - Number(Boolean(b.read_at));
    if (unreadDifference) return unreadDifference;

    return new Date(b.created_at).getTime() - new Date(a.created_at).getTime();
  });
}

export function countOpenIncidents(notifications) {
  return new Set(
    (notifications ?? [])
      .filter(notification => getNotificationIncidentStatus(notification) === 'open')
      .map(notification => notification.alert_id)
      .filter(Boolean),
  ).size;
}
