export enum AuditAction {
  CREATE_COMPANY = 'CREATE_COMPANY',
  UPDATE_COMPANY = 'UPDATE_COMPANY',
  UPDATE_COMPANY_LOGO = 'UPDATE_COMPANY_LOGO',
  DELETE_COMPANY_LOGO = 'DELETE_COMPANY_LOGO',
  DEACTIVATE_COMPANY = 'DEACTIVATE_COMPANY',
  REACTIVATE_COMPANY = 'REACTIVATE_COMPANY',
  LEAVE_COMPANY = 'LEAVE_COMPANY',
  INVITE_USER = 'INVITE_USER',
  RESEND_INVITATION = 'RESEND_INVITATION',
  CANCEL_INVITATION = 'CANCEL_INVITATION',
  ACCEPT_INVITATION = 'ACCEPT_INVITATION',
  UPDATE_USER_ROLES = 'UPDATE_USER_ROLES',
  DEACTIVATE_USER = 'DEACTIVATE_USER',
  REACTIVATE_USER = 'REACTIVATE_USER',
  RESET_USER_PASSWORD = 'RESET_USER_PASSWORD',
  CREATE_ROLE = 'CREATE_ROLE',
  UPDATE_ROLE = 'UPDATE_ROLE',
  DELETE_ROLE = 'DELETE_ROLE',
  UPDATE_PROFILE = 'UPDATE_PROFILE',
  UPDATE_AVATAR = 'UPDATE_AVATAR',
  DELETE_AVATAR = 'DELETE_AVATAR',
  CHANGE_PASSWORD = 'CHANGE_PASSWORD',
  CHANGE_EMAIL = 'CHANGE_EMAIL',
  DELETE_ACCOUNT = 'DELETE_ACCOUNT',
}

// What users read, stored with each record.
export const AUDIT_DESCRIPTIONS: Record<AuditAction, string> = {
  [AuditAction.CREATE_COMPANY]: 'Created the company',
  [AuditAction.UPDATE_COMPANY]: 'Updated the company',
  [AuditAction.UPDATE_COMPANY_LOGO]: 'Changed the company logo',
  [AuditAction.DELETE_COMPANY_LOGO]: 'Removed the company logo',
  [AuditAction.DEACTIVATE_COMPANY]: 'Deactivated the company',
  [AuditAction.REACTIVATE_COMPANY]: 'Reactivated the company',
  [AuditAction.LEAVE_COMPANY]: 'Left the company',
  [AuditAction.INVITE_USER]: 'Invited a user',
  [AuditAction.RESEND_INVITATION]: 'Resent an invitation',
  [AuditAction.CANCEL_INVITATION]: 'Cancelled an invitation',
  [AuditAction.ACCEPT_INVITATION]: 'Accepted an invitation',
  [AuditAction.UPDATE_USER_ROLES]: "Changed a user's roles",
  [AuditAction.DEACTIVATE_USER]: 'Deactivated a user',
  [AuditAction.REACTIVATE_USER]: 'Reactivated a user',
  [AuditAction.RESET_USER_PASSWORD]: "Reset a user's password",
  [AuditAction.CREATE_ROLE]: 'Created a role',
  [AuditAction.UPDATE_ROLE]: 'Updated a role',
  [AuditAction.DELETE_ROLE]: 'Deleted a role',
  [AuditAction.UPDATE_PROFILE]: 'Updated their profile',
  [AuditAction.UPDATE_AVATAR]: 'Changed their avatar',
  [AuditAction.DELETE_AVATAR]: 'Removed their avatar',
  [AuditAction.CHANGE_PASSWORD]: 'Changed their password',
  [AuditAction.CHANGE_EMAIL]: 'Changed their email',
  [AuditAction.DELETE_ACCOUNT]: 'Deleted their account',
};

// Recorded without a company, so no company sees them.
export const OWN_ACCOUNT_ACTIONS = [
  AuditAction.UPDATE_PROFILE,
  AuditAction.UPDATE_AVATAR,
  AuditAction.DELETE_AVATAR,
  AuditAction.CHANGE_PASSWORD,
  AuditAction.CHANGE_EMAIL,
  AuditAction.DELETE_ACCOUNT,
] as const satisfies readonly AuditAction[];

export type CompanyAuditAction = Exclude<
  AuditAction,
  (typeof OWN_ACCOUNT_ACTIONS)[number]
>;

const ownAccount = new Set<AuditAction>(OWN_ACCOUNT_ACTIONS);

export const COMPANY_AUDIT_ACTIONS = Object.values(AuditAction).filter(
  (action): action is CompanyAuditAction => !ownAccount.has(action),
);
