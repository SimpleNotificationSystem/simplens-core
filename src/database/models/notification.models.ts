/**
 * Notification Model
 * 
 * Stores notification records in MongoDB.
 * Channel-agnostic - supports any channel via flexible schema.
 */

import { NOTIFICATION_STATUS, type notification } from '@src/types/types.js';
import mongoose from 'mongoose';
import { validate, version } from 'uuid';

const notification_schema = new mongoose.Schema<notification>(
  {
    request_id: {
      type: String,
      required: true,
      validate: {
        validator: (v: string) => validate(v) && version(v) == 4,
        message: (props: { value: string }) => `${props.value} is not a valid UUIDV4 ID`
      }
    },
    client_id: {
      type: String,
      required: true,
      index: true,
      validate: {
        validator: (v: string) => validate(v) && version(v) === 4,
        message: (props: { value: string }) => `${props.value} is not a valid UUID v4`,
      }
    },
    client_name: {
      type: String,
    },
    channel: {
      type: String,
      required: true,
      index: true,
    },
    provider: {
      type: String,
      index: true,
    },
    provider_history: [
      {
        provider: { type: String, required: true },
        status: { type: String, enum: ['delivered', 'failed', 'rate_limited'], required: true },
        error_code: { type: String },
        error_message: { type: String },
        retryable: { type: Boolean },
        attempted_at: { type: Date, default: Date.now },
        duration_ms: { type: Number },
        response: { type: mongoose.Schema.Types.Mixed },
      }
    ],
    // Dynamic recipient schema - structure depends on channel
    recipient: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    // Dynamic content schema - structure depends on channel
    content: {
      type: mongoose.Schema.Types.Mixed,
      required: true,
    },
    variables: {
      type: Map,
      of: String,
    },
    webhook_url: {
      type: String,
      required: true,
    },
    status: {
      type: String,
      enum: Object.values(NOTIFICATION_STATUS),
      default: NOTIFICATION_STATUS.pending,
      index: true,
    },
    scheduled_at: {
      type: Date,
    },
    error_message: {
      type: String,
    },
    retry_count: {
      type: Number,
      default: 0,
    },
    api_key_id: {
      type: String,
      default: null,
      index: true,
    },
    // Recovery claiming fields for horizontal scalability
    recovery_claimed_by: {
      type: String,
      default: null,
      index: true,
    },
    recovery_claimed_at: {
      type: Date,
      default: null,
    },
  },
  {
    timestamps: {
      createdAt: 'created_at',
      updatedAt: 'updated_at',
    },
  }
);

// Unique constraint: one notification per request_id + channel
notification_schema.index(
  { request_id: 1, channel: 1 },
  {
    unique: true,
    partialFilterExpression: {
      status: {
        $in: [
          NOTIFICATION_STATUS.pending,
          NOTIFICATION_STATUS.processing,
          NOTIFICATION_STATUS.delivered
        ]
      }
    }
  }
);

// Compound index for fast duplicate checking and status queries
notification_schema.index({ request_id: 1, channel: 1, status: 1 });

// Compound index for scheduled notification queries
notification_schema.index({ status: 1, scheduled_at: 1 });
notification_schema.index({ scheduled_at: 1 });

const notification_model = mongoose.model<notification>('Notification', notification_schema);

export default notification_model;