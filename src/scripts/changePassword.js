/*
 * Gives an existing account a new password, for when the old one is lost or should no longer work:
 *
 *   npm run change-password
 *
 * Only the hash of the password is stored.
 */
const { findUser, changePassword } = require("../services/admin.service");
const { ask, askNewPassword, runScript } = require("./terminal");

runScript(async () => {
  const userName = await ask("Đổi mật khẩu cho tài khoản nào (tên đăng nhập): ");
  const user = userName && (await findUser(userName));
  if (!user) throw new Error("Không có tài khoản này. Tên đăng nhập phân biệt chữ hoa, chữ thường.");
  console.log(`Tìm thấy: ${user.userName} (${user.email})`);
  await changePassword(user, await askNewPassword());
  console.log(`Xong. Từ giờ "${userName}" đăng nhập bằng mật khẩu mới.`);
});
