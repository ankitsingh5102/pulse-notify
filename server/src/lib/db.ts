import mongoose from "mongoose";

export async function connectMongo(url: string) {
  mongoose.set("strictQuery", true);
  await mongoose.connect(url);
  return mongoose.connection;
}
