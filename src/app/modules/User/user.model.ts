import { model, Schema } from "mongoose";

import bcrypt from "bcrypt";

import { IUserMethods, TUser, User } from "./user.interface";
import { UserStatus } from "../Auth/auth.constant";
import config from "../../config";

// Fields that must never appear in an API response.
export const SENSITIVE_USER_FIELDS = [
  "password",
  "verification",
  "fcmToken",
  "zoomAccessToken",
  "zoomRefreshToken",
  "zoomTokenExpiresAt",
  "passwordResetAllowedUntil",
  "passwordResetTokenHash",
] as const;

// Space-separated exclusion for .select() / populate select on lean queries.
/** Emails are stored lower-case; anything that is not a string never matches a user. */
export const normalizeEmail = (email: unknown): string =>
  typeof email === 'string' ? email.trim().toLowerCase() : '';

export const SAFE_USER_SELECT = SENSITIVE_USER_FIELDS.map((f) => `-${f}`).join(" ");

export const removeSensitiveUserFields = <T extends Record<string, unknown>>(user: T): T => {
  if (user && typeof user === "object") {
    for (const field of SENSITIVE_USER_FIELDS) delete (user as Record<string, unknown>)[field];
  }
  return user;
};

const userSchema = new Schema<TUser, User, IUserMethods>(
  {
    firstName: { type: String, required: true },
    lastName: { type: String, required: true },
    fullName: { type: String },
    image: { type: String },
    gender: { type: String },
    about: { type: String },
    // Always stored lower-case/trimmed so login, OTP and reset lookups (which lower-case) match.
    email: { type: String, required: true, unique: true, lowercase: true, trim: true },
    contact: { type: String },
 
    dob: { type: Date },
    password: { type: String, required: true, select: false },
    verification: {
      code: {
        type: String,
        default: null,
      },
      expireDate: {
        type: Date,
        default: null,
      },
      // Wrong guesses for the current OTP; the OTP is discarded after too many.
      attempts: {
        type: Number,
        default: 0,
      },
    },

    status: {
      type: String,
      required: true,
      enum: UserStatus,
      default: "in-progress",
    },

 role: { 
  type: String, 
  required: true, 
  enum: ["student", "teacher", "assistant","parent","superAdmin"], 
 
},

    parentIds: [{ 
      type: Schema.Types.ObjectId, 
      ref: 'User',
    }],
    // Optional: cleared ('') when the device logs into another account or the token dies.
    fcmToken: { type: String, default: '' },
 

    isOtpVerified: { type: Boolean, default: false },
    // Status the user had when an admin blocked them; unblocking restores it.
    statusBeforeBlock: { type: String, default: null },
    
    passwordChangedAt: { type: Date },
    // Set when a forgot-password OTP is verified; /resetPass is only allowed until then (single use).
    passwordResetAllowedUntil: { type: Date, default: null },
    // SHA-256 of the reset token /verifyOtp returns; /resetPass checks it. Cleared with the window above.
    passwordResetTokenHash: { type: String, default: null },
    zoomAccessToken: { type: String, default: null },
zoomRefreshToken: { type: String, default: null },
zoomTokenExpiresAt: { type: Date, default: null },
isZoomConnected: { type: Boolean, default: false }
 
  },
  {
    timestamps: true,
    // Never send secrets to any client. Applies to every hydrated user document that is
    // serialised in a response (direct results and populated references).
    toJSON: {
      transform: (_doc, ret: Record<string, unknown>) => removeSensitiveUserFields(ret),
    },
  }
);

userSchema.pre("save", async function () {
  if (this.isModified("password")) {
    this.password = await bcrypt.hash(
      this.password,
      Number(config.bcrypt_salt_rounds)
    );
  }

  // Always hash if verification.code exists and is not already hashed
  if (this.verification?.code && !this.verification.code.startsWith("$2b$")) {
    this.verification.code = bcrypt.hashSync(
      this.verification.code,
      Number(config.bcrypt_salt_rounds)
    );
  }
});

userSchema.methods.compareVerificationCode = function (userPlaneCode: string) {
  if (!this.verification?.code) return false;
  return bcrypt.compareSync(userPlaneCode, this.verification.code);
};

userSchema.post("save", function (doc, next) {
  doc.password = "";
  next();
});

userSchema.statics.isUserExistsByEmail = async function (email: string) {
  return await UserModel.findOne({ email: normalizeEmail(email) }).select("+password");
};

userSchema.statics.isUserExistsById = async function (id: string) {
  return await UserModel.findById(id).select("+password");
};

userSchema.statics.isPasswordMatched = async function (
  plainTextPassword,
  hashedPassword
) {
  return await bcrypt.compare(plainTextPassword, hashedPassword);
};

userSchema.statics.isJWTIssuedBeforePasswordChanged = function (
  passwordChangedTimestamp: Date,
  jwtIssuedTimestamp: number
) {
  // JWT `iat` is in whole seconds, so compare whole seconds; otherwise a token issued in the
  // same second as the change (e.g. right after login) would be rejected.
  const passwordChangedTime = Math.floor(
    new Date(passwordChangedTimestamp).getTime() / 1000
  );
  return passwordChangedTime > jwtIssuedTimestamp;
};

export const UserModel = model<TUser, User>("User", userSchema);
