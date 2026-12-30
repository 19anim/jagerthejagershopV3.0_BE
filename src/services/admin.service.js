const bcrypt = require("bcrypt");
const roleModel = require("../model/role.model");
const userModel = require("../model/user.model");

const ADMIN_ROLE = "ADMIN";
const SALT_ROUNDS = 10;
const MIN_PASSWORD = 10;

const adminRole = async () => (await roleModel.findOne({ role: ADMIN_ROLE })) || roleModel.create({ role: ADMIN_ROLE });

const listAdmins = async () => {
  const role = await roleModel.findOne({ role: ADMIN_ROLE });
  return role ? (await userModel.find({ roles: role._id }).select("userName").lean()).map(({ userName }) => userName) : [];
};

const findUser = (userName) => userModel.findOne({ userName });

// An account that already exists keeps its password and other roles.
const promote = async (user) => {
  const role = await adminRole();
  await userModel.updateOne({ _id: user._id }, { $addToSet: { roles: role._id } });
  await roleModel.updateOne({ _id: role._id }, { $addToSet: { users: user._id } });
};

const passwordProblem = (password) => ((password || "").length < MIN_PASSWORD ? `Mật khẩu cần ít nhất ${MIN_PASSWORD} ký tự.` : "");

// Devices that are signed in have to sign in again once their short access token runs out.
const changePassword = async (user, password) => {
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  await userModel.updateOne({ _id: user._id }, { $set: { password: await bcrypt.hash(password, SALT_ROUNDS), refreshToken: "" } });
};

const createAdmin = async ({ userName, email, password }) => {
  if (!userName?.trim() || !email?.includes("@")) throw new Error("Cần tên đăng nhập và email hợp lệ.");
  const problem = passwordProblem(password);
  if (problem) throw new Error(problem);
  if (await findUser(userName)) throw new Error("Tên đăng nhập đã có.");
  const blank = { receipentName: "", address: "", ward: "", district: "", city: "", phoneNumber: "" };
  const user = await userModel.create({ ...blank, userName, email, password: await bcrypt.hash(password, SALT_ROUNDS), roles: [], refreshToken: "" });
  await promote(user);
  return user;
};

module.exports = { passwordProblem, listAdmins, findUser, promote, createAdmin, changePassword };
