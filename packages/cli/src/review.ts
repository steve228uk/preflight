import { api } from './daemon';
import { gitIdentity } from './hooks';
export type ReviewRegistration={id:string;repoPath:string;branch:string;status:string};
type ReviewLookup={cwd?:string;listReviews?:()=>Promise<ReviewRegistration[]>};
export async function currentReview(id?:string,{cwd=process.cwd(),listReviews=()=>api('/reviews')}:ReviewLookup={}) {
 if(id)return id;
 const identity=await gitIdentity(cwd,AbortSignal.timeout(1500));
 if(!identity||identity.branch==='HEAD')throw Error('No registered review for the current named Git branch. Run preflight add first, or supply a review ID.');
 const reviews=await listReviews();const review=reviews.find(r=>r.status==='open'&&r.repoPath===identity.path&&r.branch===identity.branch);
 if(!review)throw Error('No registered review for the current worktree and branch. Run preflight add first, or supply a review ID.');return review.id;
}
