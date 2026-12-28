import { presentEmployeeRecord } from '../../common/roles/employee-directory-privacy';
import type { CurrentUser } from '../../common/roles/types';
import { csvCell, isExportType, toCsv } from './export-csv';

const manager: CurrentUser = {
  employeeId: 'emp-03',
  roles: ['manager', 'employee'],
  teamIds: ['emp-10'],
};

describe('secure export helpers', () => {
  it('accepts only the existing exportable modules', () => {
    expect(isExportType('employees')).toBe(true);
    expect(isExportType('payroll')).toBe(true);
    expect(isExportType('finance')).toBe(false);
  });

  it('escapes CSV cells', () => {
    expect(csvCell('a"b')).toBe('"a""b"');
    expect(toCsv(['id', 'name'], [['1', 'Sok, Dara']])).toContain('"Sok, Dara"');
  });

  it('masks manager team salary and identity fields in employee export rows', () => {
    const presented = presentEmployeeRecord(
      manager,
      {
        id: 'emp-10',
        email: 'chenda@psc.local',
        phone: '012',
        idNumber: 'ID-1',
        baseSalary: 800,
        bankAccount: 'ACC-1',
      },
      'emp-10',
    );
    expect(presented.email).toBe('');
    expect(presented.phone).toBe('');
    expect(presented.idNumber).toBe('');
    expect(presented.baseSalary).toBeNull();
    expect(presented.bankAccount).toBeNull();
  });
});
