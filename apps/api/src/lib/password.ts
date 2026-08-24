import bcrypt from "bcryptjs";

const ROUNDS = 12;

export const hashPassword = (plain: string) => bcrypt.hash(plain, ROUNDS);

export const verifyPassword = (plain: string, hash: string | null | undefined) => {
  if (!hash) {
    return Promise.resolve(false);
  }
  return bcrypt.compare(plain, hash);
};
