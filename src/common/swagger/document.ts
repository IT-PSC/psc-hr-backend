import { DocumentBuilder, type OpenAPIObject } from '@nestjs/swagger';
import { roleDocsIndexMarkdown } from './role-docs';
import { SWAGGER_TAGS } from './tags';

const DESCRIPTION = `
REST API for the PSC HRM application. Interactive docs: \`/api/docs\`. Machine-readable spec: [\`/api/docs-json\`](/api/docs-json).

${roleDocsIndexMarkdown()}

## Base path

Every route is served under **\`/api\`**. Example: \`POST /api/auth/login\`.

## Authentication

Protected routes expect **JWT Bearer** auth.

1. Call \`POST /api/auth/login\` with a demo user.
2. Click **Authorize** and paste the \`accessToken\` only (no \`Bearer \` prefix; Swagger adds the scheme).
3. \`POST /api/auth/refresh\` rotates the refresh token. \`POST /api/auth/logout\` revokes a refresh token or, if the body is omitted, every refresh token for the current user.

Every role receives tokens directly from login.

Authorization is stored in the browser when **persist authorization** is on.

## Demo users

Local seed only. The same password is in \`prisma/seed.ts\`.

| Email | Roles | 2FA |
| --- | --- | --- |
| \`admin@psc.local\` | \`system_admin\`, \`employee\` | yes |
| \`hr@psc.local\` | \`hr\`, \`employee\` | yes |
| \`finance@psc.local\` | \`finance_manager\`, \`employee\` | yes |
| \`manager@psc.local\` | \`manager\`, \`employee\` | no |
| \`employee@psc.local\` | \`employee\` | no |

Password: \`Password123!\`

## Roles

Only these **AppRole** values exist. There is no Super Admin, HR Staff, or Accountant role.

- **system_admin** — System governance, assigned MD payroll/recruitment decisions, users, roles, settings, and audit. Personal modules stay own. Does not inherit HR, Manager, or Finance grants.
- **hr** — Company-wide people operations: employees, organization, time, leave, payroll preparation/review, workplace, and compliance. No Finance, AP, users, roles, or audit trail.
- **finance_manager** — Employee self-service plus payroll disbursement: ready-to-pay, bank batch, tax/statutory, payroll post, and finance reports. Not a company HR administrator and not a ledger/AP operator.
- **manager** — Team lead on top of self-service: approve team attendance, leave, overtime, and timesheets; edit team roster and probation; view team reports. No finance or accounts-payable modules.
- **employee** — Self-service at \`own\` scope: profile, attendance, leave, overtime, payslip, documents, training, helpdesk, workplace participation, and resignation. Also company calendar (public holidays).

Scopes on each grant are \`own\`, \`team\`, \`department\`, or \`company\`. A wider scope includes the narrower ones.

## Permissions

\`JwtAuthGuard\` requires a valid access token unless the handler is marked \`@Public()\`. \`PermissionsGuard\` reads \`@RequirePermission(module, action)\` and checks the active role matrix: database grants when present, capped to the approved ceiling, otherwise \`ROLE_PERMISSIONS\`. Swagger documents that contract with \`x-required-permission\` and 401/403 responses. **The UI does not enforce permissions**; the guards do.

Public operations are marked \`x-public: true\` (health and the login, 2FA verify, and refresh routes).
`.trim();

/** OpenAPI info, bearer scheme, and tag catalog. Paths are added by SwaggerModule. */
export function buildSwaggerConfig(): Omit<OpenAPIObject, 'paths'> {
  const builder = new DocumentBuilder()
    .setTitle('PSC HRM API')
    .setDescription(DESCRIPTION)
    .setVersion('1.0.0')
    .addBearerAuth({
      type: 'http',
      scheme: 'bearer',
      bearerFormat: 'JWT',
      description:
        'Paste accessToken from POST /api/auth/login (or 2FA verify)',
    });

  for (const tag of SWAGGER_TAGS) {
    builder.addTag(tag.name, tag.description);
  }

  return builder.build();
}
