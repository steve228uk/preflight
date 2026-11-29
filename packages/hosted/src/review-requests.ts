import { collectReviewRequests } from '../../core/src/review-requests';
import type { Forge, ForgeUser } from './forge';

export function personalReviewRequests(forge: Forge, user: ForgeUser) {
  return collectReviewRequests(user.provider, user.ownerId, url => forge.request(user, url));
}
