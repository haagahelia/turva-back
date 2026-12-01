/**
 * Puts an email address in the form used for storage and comparison: no
 * surrounding spaces, all lowercase. Email providers treat addresses as case
 * insensitive in practice, so "Name@Myy.Haaga-Helia.fi " is the same user.
 */
export const normalizeEmail = (email: string): string =>
  email.trim().toLowerCase();

export const validateEmail = (email: string): boolean => {
  const allowedDomain: string | undefined = process.env.TEST_DOMAIN;
  const regexp: RegExp = new RegExp(
    /^(([^<>()[\]\\.,;:\s@"]+(\.[^<>()[\]\\.,;:\s@"]+)*)|(".+"))@((\[[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}\.[0-9]{1,3}])|(([a-zA-Z\-0-9]+\.)+[a-zA-Z]{2,}))$/
  );
  if (!regexp.test(email)) {
    return false;
  }

  if (allowedDomain) {
    const givenDomain: string = email.split("@")[1]?.toLowerCase();
    if (allowedDomain.trim().toLowerCase() !== givenDomain) return false;
  }
  return true;
};
