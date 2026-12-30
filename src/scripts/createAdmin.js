/*
 * Makes an admin account, or gives the admin role to an account that already exists.
 * Nobody can sign up as an admin on the website, so this runs on the shop owner's computer:
 *
 *   npm run create-admin
 *
 * Only the hash of the password is stored.
 */
const { findUser, promote, createAdmin } = require("../services/admin.service");
const { ask, yes, askNewPassword, runScript } = require("./terminal");

runScript(async (admins) => {
  const userName = await ask("Tên đăng nhập: ");
  if (!userName) throw new Error("Chưa nhập tên đăng nhập.");
  if (admins.includes(userName)) return console.log("Tài khoản này đã là quản lý rồi. Muốn đổi mật khẩu thì chạy: npm run change-password");
  const user = await findUser(userName);
  if (user) {
    if (!(await yes(`"${userName}" đã có sẵn. Cấp quyền quản lý cho tài khoản này?`))) return console.log("Không thay đổi gì.");
    await promote(user);
    return console.log(`Xong. "${userName}" giờ là quản lý, mật khẩu giữ nguyên.`);
  }
  let email = await ask("Email: ");
  while (!email.includes("@")) email = await ask("Email chưa đúng, gõ lại: ");
  await createAdmin({ userName, email, password: await askNewPassword() });
  return console.log(`Xong. Đăng nhập trên web bằng "${userName}".`);
});
