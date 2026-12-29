import {
  AUDIT_DESCRIPTIONS,
  OWN_ACCOUNT_ACTIONS,
} from '#/modules/audit/audit-actions';

const OWN_ACCOUNT = [
  'UPDATE_PROFILE',
  'UPDATE_AVATAR',
  'DELETE_AVATAR',
  'CHANGE_PASSWORD',
  'CHANGE_EMAIL',
  'DELETE_ACCOUNT',
];

const COMPANY = [
  'CREATE_COMPANY',
  'UPDATE_COMPANY',
  'UPDATE_COMPANY_LOGO',
  'DELETE_COMPANY_LOGO',
  'DEACTIVATE_COMPANY',
  'REACTIVATE_COMPANY',
  'LEAVE_COMPANY',
  'INVITE_USER',
  'RESEND_INVITATION',
  'CANCEL_INVITATION',
  'ACCEPT_INVITATION',
  'UPDATE_USER_ROLES',
  'DEACTIVATE_USER',
  'REACTIVATE_USER',
  'RESET_USER_PASSWORD',
  'CREATE_ROLE',
  'UPDATE_ROLE',
  'DELETE_ROLE',
];

describe('audit action catalog', () => {
  it('lists exactly the company and own-account actions', () => {
    expect(Object.keys(AUDIT_DESCRIPTIONS).sort()).toEqual(
      [...COMPANY, ...OWN_ACCOUNT].sort(),
    );
  });

  it('gives every action its own description', () => {
    const descriptions = Object.values(AUDIT_DESCRIPTIONS);

    expect(descriptions.every((text) => text.trim().length > 0)).toBe(true);
    expect(new Set(descriptions).size).toBe(descriptions.length);
  });

  it('marks the own-account actions', () => {
    expect([...OWN_ACCOUNT_ACTIONS].sort()).toEqual([...OWN_ACCOUNT].sort());
  });
});
