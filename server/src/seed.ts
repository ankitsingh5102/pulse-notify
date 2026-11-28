/** Creates demo users (password: password123) so you can try the app in two browser windows. */
import mongoose from "mongoose";
import { config } from "./lib/config.js";
import { connectMongo } from "./lib/db.js";
import { User } from "./models/User.js";
import { hashPassword } from "./services/auth.js";

await connectMongo(config.MONGO_URL);
const demo = [
  { username: "priya", displayName: "Priya Sharma" },
  { username: "daniel", displayName: "Daniel Okafor" },
  { username: "mei", displayName: "Mei Tanaka" },
  { username: "alex", displayName: "Alex Rivera" },
];
const passwordHash = await hashPassword("password123");
for (const u of demo) {
  await User.updateOne({ username: u.username }, { $setOnInsert: { ...u, passwordHash } }, { upsert: true });
}
console.log(`Seeded ${demo.length} demo users (password: password123)`);
await mongoose.disconnect();
