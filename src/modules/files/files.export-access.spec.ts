import { can } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';

/** Mirrors FilesService export download policy without constructing storage. */
function canDownloadExport(
  user: CurrentUser,
  payload: JwtPayload,
  row: { docType: string; uploadedById: string },
) {
  if (row.docType !== 'export') return false;
  return row.uploadedById === payload.sub && can(user, 'reports', 'export');
}

const hrUser: CurrentUser = {
  employeeId: 'emp-04',
  roles: ['hr', 'employee'],
};
const adminUser: CurrentUser = {
  employeeId: 'emp-01',
  roles: ['system_admin', 'employee'],
};
const financeUser: CurrentUser = {
  employeeId: 'emp-06',
  roles: ['finance_manager', 'employee'],
};

describe('export download authorization', () => {
  const exportRow = { docType: 'export', uploadedById: 'user-hr' };

  it('lets the requester download their export', () => {
    expect(
      canDownloadExport(hrUser, { sub: 'user-hr' } as JwtPayload, exportRow),
    ).toBe(true);
  });

  it('denies HR download of another user export even with documents:edit', () => {
    expect(
      canDownloadExport(hrUser, { sub: 'user-other' } as JwtPayload, exportRow),
    ).toBe(false);
    expect(can(hrUser, 'documents', 'edit')).toBe(true);
  });

  it('denies System Admin and Finance download of another user export', () => {
    expect(
      canDownloadExport(adminUser, { sub: 'user-admin' } as JwtPayload, exportRow),
    ).toBe(false);
    expect(
      canDownloadExport(
        financeUser,
        { sub: 'user-finance' } as JwtPayload,
        exportRow,
      ),
    ).toBe(false);
  });
});
