export const INVITATION_SORTS = ['createdAt', 'email'] as const;
export type InvitationSort = (typeof INVITATION_SORTS)[number];
