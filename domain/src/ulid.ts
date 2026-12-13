/** A ULID as the server mints it: 26 upper-case Crockford base32 characters, never another spelling. */
const ULID = /^[0-9A-HJKMNP-TV-Z]{26}$/;

export const isUlid = (value: string): boolean => ULID.test(value);
