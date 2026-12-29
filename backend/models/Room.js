import { Schema, model } from 'mongoose';
import { DEFAULT_ROOM_TITLE, MAX_ROOM_TITLE_LENGTH, ROOM_ID_PATTERN } from '../lib/roomId.js';

const roomSchema = new Schema(
  {
    roomId: {
      type: String,
      required: true,
      unique: true,
      index: true,
      immutable: true,
      validate: {
        validator: (value) => ROOM_ID_PATTERN.test(value),
        message: 'Invalid room ID format',
      },
    },
    title: {
      type: String,
      required: true,
      default: DEFAULT_ROOM_TITLE,
      maxlength: MAX_ROOM_TITLE_LENGTH,
      trim: true,
    },
    yjsState: {
      type: Buffer,
      required: true,
    },
    byteSize: {
      type: Number,
      required: true,
      default: 0,
      min: 0,
    },
  },
  {
    collection: 'rooms',
    timestamps: true,
    versionKey: false,
  }
);

export default model('Room', roomSchema);
