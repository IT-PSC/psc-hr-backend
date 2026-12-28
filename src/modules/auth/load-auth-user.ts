import { UnauthorizedException } from '@nestjs/common';
import { PrismaService } from '../../common/prisma/prisma.service';
import { reportingTeamIds } from '../../common/roles/reporting-team';
import type { AppRole, JwtPayload } from '../../common/roles/types';

/** Reload the live account so role, team, and deactivation changes apply before JWT expiry. */
export async function loadAuthUser(
  prisma: PrismaService,
  userId: string,
): Promise<JwtPayload> {
  const user = await prisma.user.findUnique({
    where: { id: userId },
    include: { roles: true, employee: true },
  });
  if (!user || !user.active) {
    throw new UnauthorizedException('User not found');
  }

  const teamIds = user.employeeId
    ? reportingTeamIds(
        await prisma.employee.findMany({
          select: { id: true, managerId: true },
        }),
        user.employeeId,
      )
    : [];

  return {
    sub: user.id,
    email: user.email,
    employeeId: user.employeeId,
    roles: user.roles.map((r) => r.role as AppRole),
    firstName: user.employee?.firstName,
    lastName: user.employee?.lastName,
    departmentId: user.employee?.departmentId,
    teamIds,
  };
}
