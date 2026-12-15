export const HOUSEHOLD_INVITE_KEY = "ims.householdInvite"

export function postAuthDestination() {
  return sessionStorage.getItem(HOUSEHOLD_INVITE_KEY) ? "/join" : "/dashboard"
}
