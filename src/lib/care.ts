/** Calls CARE's API as the signed-in clinician. */
export function callCare(path: string, options: RequestInit) {
  const care = (window as { CARE_API_URL?: string }).CARE_API_URL ?? "";
  return fetch(`${care}${path}`, {
    ...options,
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${localStorage.getItem("care_access_token")}`,
    },
  });
}
