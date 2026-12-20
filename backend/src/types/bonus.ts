export type BonusApprovalStatus =
  | 'not_required'
  | 'pending_approval'
  | 'approved'
  | 'rejected';

export const BONUS_APPROVAL_STATUSES: BonusApprovalStatus[] = [
  'not_required',
  'pending_approval',
  'approved',
  'rejected',
];
