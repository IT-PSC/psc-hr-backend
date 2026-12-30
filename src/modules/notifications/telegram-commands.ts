import { can } from '../../common/roles/can';
import type { CurrentUser, JwtPayload } from '../../common/roles/types';

export type TelegramRoleHint = {
  canApprove: boolean;
  isAdmin: boolean;
};

export function telegramRoleHint(user: CurrentUser): TelegramRoleHint {
  return {
    canApprove: can(user, 'approvals', 'approve'),
    isAdmin: can(user, 'settings', 'manage_settings'),
  };
}

export function telegramHelpText(payload: JwtPayload, hint: TelegramRoleHint) {
  const roles = payload.roles.join(', ');
  const lines = [
    'PSC HR Bot',
    `Role: ${roles}`,
    '',
    '/status — today attendance',
    '/alerts — punch reminder times',
    '/help — this list',
  ];
  if (hint.canApprove) {
    lines.splice(4, 0, '/pending — requests you can decide');
  }
  if (hint.isAdmin) {
    lines.splice(hint.canApprove ? 5 : 4, 0, '/telegram — company Telegram status');
  }
  return lines.join('\n');
}

export function parseTelegramCommand(text: string | undefined) {
  const raw = (text ?? '').trim();
  if (!raw.startsWith('/')) return { command: '', arg: '' };
  const [head, ...rest] = raw.split(/\s+/);
  const command = head.replace(/@\w+$/, '').toLowerCase();
  return { command, arg: rest.join(' ').trim() };
}
