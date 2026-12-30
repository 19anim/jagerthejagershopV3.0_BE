const mongoose = require("mongoose");

// The best score of one account in one mini game in one week, for the weekly board.
const gameScoreSchema = new mongoose.Schema(
  {
    user: { type: mongoose.Schema.Types.ObjectId, ref: "Users", required: true },
    game: { type: String, required: true },
    week: { type: String, required: true },
    score: { type: Number, required: true },
    runId: { type: String, required: true }, // one shift stands on the board for one account only
  },
  { timestamps: true }
);
gameScoreSchema.index({ user: 1, game: 1, week: 1 }, { unique: true });
gameScoreSchema.index({ runId: 1 }, { unique: true });
gameScoreSchema.index({ game: 1, week: 1, score: -1 });

module.exports = mongoose.model("GameScores", gameScoreSchema);
