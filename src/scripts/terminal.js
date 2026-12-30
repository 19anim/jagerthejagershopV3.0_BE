// What the account scripts share: the shop's database and questions in the terminal.
const path = require("path");
const readline = require("readline");
const dotenv = require("dotenv");
const mongoose = require("mongoose");
const { listAdmins, passwordProblem } = require("../services/admin.service");

dotenv.config({ path: path.join(__dirname, "../../.env") });
dotenv.config({ path: path.join(__dirname, "../.env") });

const screen = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true, historySize: 0 });
let secret = ""; // the question being answered, when the answer must not be readable
const write = screen._writeToOutput.bind(screen);
// readline draws the question and the answer again and again, so stars go in place of the answer only.
screen._writeToOutput = (text) => {
  if (!secret || text === "\r\n") write(text);
  else if (text.startsWith(secret)) write(secret + "*".repeat(text.length - secret.length));
  else write("*".repeat(text.length));
};

const askRaw = (question) => new Promise((resolve) => { screen.question(question, resolve); });
const ask = async (question) => (await askRaw(question)).trim();
const askSecret = async (question) => {
  secret = question;
  const answer = await askRaw(question);
  secret = "";
  return answer;
};
const yes = async (question) => /^(c|co|có|y|yes)$/i.test(await ask(`${question} (c/k) `));

// Asks until the same good password has been typed twice.
const askNewPassword = async () => {
  for (;;) {
    const password = await askSecret("Mật khẩu mới: ");
    const problem = passwordProblem(password) || (password !== (await askSecret("Gõ lại mật khẩu: ")) && "Hai lần gõ không giống nhau.");
    if (!problem) return password;
    console.log(`${problem} Mời gõ lại từ đầu.`);
  }
};

// Connects, shows which database it is, runs `work(admins)` and closes everything.
const runScript = async (work) => {
  try {
    if (!process.env.MONGODB_URL) throw new Error("Chưa có MONGODB_URL trong src/.env.");
    await mongoose.connect(process.env.MONGODB_URL, { serverSelectionTimeoutMS: 15000 });
    const { host, name } = mongoose.connection;
    const admins = await listAdmins();
    console.log(`\nDatabase: ${name} (${host})`);
    console.log(`Tài khoản quản lý đang có: ${admins.join(", ") || "chưa có"}\n`);
    await work(admins);
  } catch (error) {
    console.error(`\nKhông làm được: ${error.message}`);
    process.exitCode = 1;
  } finally {
    screen.close();
    await mongoose.disconnect();
  }
};

module.exports = { ask, yes, askNewPassword, runScript };
