/*
 * Makes an admin account, or gives the admin role to an account that already exists.
 * Nobody can sign up as an admin on the website, so this runs on the shop owner's computer:
 *
 *   npm run create-admin
 *
 * The password is typed here, is not shown, and only its hash is stored.
 */
const path = require("path");
const readline = require("readline");
const dotenv = require("dotenv");
const mongoose = require("mongoose");

dotenv.config({ path: path.join(__dirname, "../../.env") });
dotenv.config({ path: path.join(__dirname, "../.env") });

const { MIN_PASSWORD, listAdmins, findUser, promote, createAdmin } = require("../services/admin.service");

const screen = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
let hidden = false;
const write = screen._writeToOutput.bind(screen);
screen._writeToOutput = (text) => {
  if (!hidden) write(text);
};
const ask = (question) => new Promise((resolve) => { screen.question(question, (answer) => resolve(answer.trim())); });
const askHidden = async (question) => {
  process.stdout.write(question);
  hidden = true;
  const answer = await new Promise((resolve) => { screen.question("", resolve); });
  hidden = false;
  process.stdout.write("\n");
  return answer;
};
const yes = async (question) => /^(c|co|có|y|yes)$/i.test(await ask(`${question} (c/k) `));

const run = async () => {
  if (!process.env.MONGODB_URL) throw new Error("Chưa có MONGODB_URL trong src/.env.");
  await mongoose.connect(process.env.MONGODB_URL, { serverSelectionTimeoutMS: 15000 });
  const { host, name } = mongoose.connection;
  const admins = await listAdmins();
  console.log(`\nDatabase: ${name} (${host})`);
  console.log(`Tài khoản quản lý đang có: ${admins.join(", ") || "chưa có"}\n`);

  const userName = await ask("Tên đăng nhập: ");
  if (!userName) throw new Error("Chưa nhập tên đăng nhập.");
  if (admins.includes(userName)) return console.log("Tài khoản này đã là quản lý rồi.");
  const user = await findUser(userName);
  if (user) {
    if (!(await yes(`"${userName}" đã có sẵn. Cấp quyền quản lý cho tài khoản này?`))) return console.log("Không thay đổi gì.");
    await promote(user);
    return console.log(`Xong. "${userName}" giờ là quản lý, mật khẩu giữ nguyên.`);
  }
  const email = await ask("Email: ");
  const password = await askHidden(`Mật khẩu (ít nhất ${MIN_PASSWORD} ký tự, không hiện khi gõ): `);
  if (password !== (await askHidden("Gõ lại mật khẩu: "))) throw new Error("Hai lần gõ không giống nhau.");
  await createAdmin({ userName, email, password });
  return console.log(`Xong. Đăng nhập trên web bằng "${userName}".`);
};

run()
  .catch((error) => {
    console.error(`\nKhông làm được: ${error.message}`);
    process.exitCode = 1;
  })
  .finally(() => {
    screen.close();
    return mongoose.disconnect();
  });
