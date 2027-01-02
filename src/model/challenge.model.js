const mongoose = require("mongoose");

// One climb of the lion game that was shared with a friend: what the player touched, so that it can be
// played again beside the friend's own. MongoDB throws it away by itself after `expiresAt`.
const challengeSchema = new mongoose.Schema(
  {
    key: { type: String, required: true, unique: true },
    digest: { type: String, required: true, unique: true }, // the same climb shared twice is one challenge
    rules: { type: Number, required: true },
    seed: { type: Number, required: true },
    presses: { type: [Number], required: true },
    name: { type: String, default: "" },
    skin: { type: String, required: true },
    score: { type: Number, required: true },
    jump: { type: Number, required: true },
    ending: { type: String, required: true },
    from: { type: String, default: "" }, // the challenge this one answers
    runId: { type: String, default: "" }, // the signed run it was climbed with, if there was one
    prints: { type: [String], default: [] }, // how to know the climb again when somebody else hands it in
    expiresAt: { type: Date, required: true },
  },
  { timestamps: true }
);
challengeSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
challengeSchema.index({ prints: 1 });

module.exports = mongoose.model("Challenges", challengeSchema);
