export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_POLICY_HINT =
  'Tối thiểu 8 ký tự, gồm cả chữ và số, không chứa khoảng trắng và không trùng tên đăng nhập.';

export function validatePasswordPolicy(
  password: string,
  username?: string
): { ok: true } | { ok: false; error: string } {
  if (typeof password !== 'string' || password.length < PASSWORD_MIN_LENGTH) {
    return {
      ok: false,
      error: `Mật khẩu phải có ít nhất ${PASSWORD_MIN_LENGTH} ký tự.`,
    };
  }
  if (password.length > PASSWORD_MAX_LENGTH) {
    return {
      ok: false,
      error: `Mật khẩu tối đa ${PASSWORD_MAX_LENGTH} ký tự.`,
    };
  }
  if (/\s/.test(password)) {
    return {
      ok: false,
      error: 'Mật khẩu không được chứa khoảng trắng.',
    };
  }
  if (!/[A-Za-z]/.test(password) || !/[0-9]/.test(password)) {
    return {
      ok: false,
      error: 'Mật khẩu phải chứa ít nhất 1 chữ cái và 1 chữ số.',
    };
  }
  if (username) {
    const cleanUser = username.trim().toLowerCase();
    if (cleanUser && password.toLowerCase() === cleanUser) {
      return {
        ok: false,
        error: 'Mật khẩu không được trùng với tên đăng nhập.',
      };
    }
  }
  return { ok: true };
}
