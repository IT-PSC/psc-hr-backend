function denySameActor(
  actorId: string | undefined,
  otherId: string | null | undefined,
) {
  return Boolean(actorId && otherId && actorId === otherId);
}

describe('PSC payroll maker/checker', () => {
  it('blocks the submitter from MD approval', () => {
    expect(denySameActor('emp-04', 'emp-04')).toBe(true);
    expect(denySameActor('emp-01', 'emp-04')).toBe(false);
  });

  it('blocks the MD approver and submitter from confirming payment', () => {
    expect(denySameActor('emp-01', 'emp-01')).toBe(true);
    expect(denySameActor('emp-06', 'emp-01')).toBe(false);
    expect(denySameActor('emp-04', 'emp-04')).toBe(true);
  });
});
