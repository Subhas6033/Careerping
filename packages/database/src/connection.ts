import mongoose from "mongoose";

export async function connectDB(uri: string) {
  if (!uri?.trim()) {
    throw new Error("MONGODB_URI is required");
  }

  if (mongoose.connection.readyState === 1) {
    return mongoose.connection;
  }

  const connection = await mongoose.connect(uri);

  return connection.connection;
}

export async function disconnectDB(): Promise<void> {
  await mongoose.disconnect();
}

export function isDatabaseConnected(): boolean {
  return mongoose.connection.readyState === 1;
}
