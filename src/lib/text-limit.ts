export const MAX_TITLE_LENGTH = 80;
export const MAX_DESCRIPTION_LENGTH = 500;

// characters as the backend counts them, not UTF-16 units
export function describeLimit(text: string, limit: number): { isTooLong: boolean; hint: string } {
  const count = [...text].length;
  return count > limit
    ? { isTooLong: true, hint: `${count} of ${limit} characters. Shorten it.` }
    : { isTooLong: false, hint: `Up to ${limit} characters.` };
}
