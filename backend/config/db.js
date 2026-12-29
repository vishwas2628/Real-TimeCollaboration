import mongoose from 'mongoose';

export async function connectDB(mongoUri, dbName) {
  if (!mongoUri) {
    throw new Error('MONGO_URI is required. Copy backend/.env.example to backend/.env and configure MongoDB.');
  }

  mongoose.set('strictQuery', true);
  await mongoose.connect(mongoUri, dbName ? { dbName } : undefined);
  return mongoose.connection;
}

export async function disconnectDB() {
  if (mongoose.connection.readyState !== 0) {
    await mongoose.disconnect();
  }
}
