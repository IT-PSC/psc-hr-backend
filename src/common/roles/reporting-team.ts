/** All direct and indirect reports of a manager, excluding the manager. Safe on cycles. */
export function reportingTeamIds(
  employees: readonly { id: string; managerId: string | null }[],
  managerId: string,
): string[] {
  const reports = new Map<string, string[]>();
  for (const employee of employees) {
    if (!employee.managerId) continue;
    const team = reports.get(employee.managerId) ?? [];
    team.push(employee.id);
    reports.set(employee.managerId, team);
  }

  const visited = new Set([managerId]);
  const pending = [managerId];
  for (const id of pending) {
    for (const report of reports.get(id) ?? []) {
      if (visited.has(report)) continue;
      visited.add(report);
      pending.push(report);
    }
  }
  return pending.slice(1);
}
